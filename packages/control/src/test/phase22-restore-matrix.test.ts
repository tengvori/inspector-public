// Phase 2.2 §1: the restore matrix. Each case the directive names is tested on its own: a new installation, the first
// upgrade of an existing database, old databases restored with a missing, empty or stale ledger, a missing or temporarily
// unavailable mirror, an interrupted migration, a full disk, and a restore after revocations. An old restored database is
// never trusted as a new installation. Disposable synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import '../app.js';
import { openDb, now, setting, MIGRATIONS } from '../db.js';
import { deleteProject, reconcileDeletions, revoke } from '../retention.js';
import { MIRROR_SENTINEL, initLedger, ledgerFaults, ledgerPath, parseLedger } from '../ledger.js';
import { ledgerMirrorAlert } from '../recovery.js';
import { memoryMailer } from '../mail.js';
import { activeApiCredential } from '../apiaccess.js';
import { backup, count, project, restore, tenant, vault, withDir } from './p21-helpers.js';

const volume = (mirror: string) => { mkdirSync(dirname(mirror), { recursive: true }); writeFileSync(join(dirname(mirror), MIRROR_SENTINEL), ''); };
const head = (db: ReturnType<typeof openDb>) => (db.prepare(`SELECT seq FROM ledger_state WHERE k = 'head'`).get() as { seq: number | null }).seq;
/** what migration 30 leaves on an existing (schema 28/29) database: a head of unknown history */
const existingDatabase = (db: ReturnType<typeof openDb>) => db.prepare(`UPDATE ledger_state SET seq = NULL, h = NULL`).run();

test('1. a genuine new installation starts its ledger by itself', withDir('fresh', (dir, path) => {
  const db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    assert.equal(head(db), 0, 'migration 30 on an empty database: known, empty history');
    const r = reconcileDeletions(db, cfg);
    assert.equal(r.state, 'repaired'); assert.match(r.repairs.join(), /new installation/);
    assert.deepEqual(parseLedger(ledgerPath(cfg)).recs.map((x) => [x.kind, x.target]), [['init', 'new-installation']]);
    assert.equal(reconcileDeletions(db, cfg).state, 'ok');
  } finally { db.close(); }
}));

test('2. the first upgrade of an existing database waits for the operator, then nobody is locked out', withDir('upgrade', (dir, path) => {
  const db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1');
    db.prepare(`INSERT INTO sessions (id_hash, user_id, csrf, created_at, last_seen_at, expires_at) VALUES ('s1', 'u1', 'c', ?, ?, ?)`).run(now(), now(), new Date(Date.now() + 864e5).toISOString());
    db.prepare(`INSERT INTO deletions (id, kind, target_id, requested_by, requested_at) VALUES ('marker-from-r28', 'project', 'gone-28', 'u1', ?)`).run(now());   // a release-28 marker
    existingDatabase(db);
    const r = reconcileDeletions(db, cfg);
    assert.equal(r.state, 'restricted', 'not trusted as new: it holds accounts'); assert.match(r.problems.join(), /ledger-cli init/);
    initLedger(db, cfg, 'existing-database');                              // the checklist step, run once by the operator
    const s = reconcileDeletions(db, cfg);
    assert.equal(s.state, 'repaired'); assert.equal(s.historyUnknown, false); assert.equal(s.freshAuthorization, undefined);
    assert.equal(count(db, `SELECT COUNT(*) n FROM sessions`), 1, 'existing sessions are kept: an ordinary upgrade signs nobody out');
    assert.deepEqual(parseLedger(ledgerPath(cfg)).recs.map((x) => x.kind), ['init', 'project'], 'the release-28 marker joins the ledger');
    assert.throws(() => initLedger(db, cfg, 'existing-database'), /already holds records/, 'init can never run twice');
  } finally { db.close(); }
}));

test('3. an old database restored without the primary ledger: the mirror supplies it', withDir('noprimary', (dir, path) => {
  let db = openDb(path); const mirror = join(dir, 'vol', 'deletions.log'); volume(mirror); const cfg = { dataDir: dir, ledgerMirror: mirror, vault };
  try {
    reconcileDeletions(db, cfg); tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); project(db, dir, 'o1', 'p2');
    deleteProject(db, cfg, 'p1', 'u1'); backup(db, path, join(dir, 'old.db')); deleteProject(db, cfg, 'p2', 'u1'); db.close();
    db = restore(join(dir, 'old.db'), path); rmSync(ledgerPath(cfg));
    const r = reconcileDeletions(db, cfg);
    assert.equal(r.state, 'repaired'); assert.equal(count(db, `SELECT COUNT(*) n FROM projects`), 0, 'the later deletion re-applied');
    assert.equal(readFileSync(ledgerPath(cfg), 'utf8'), readFileSync(mirror, 'utf8'), 'the primary is recreated');
  } finally { db.close(); }
}));

test('4. an old database restored without either ledger copy is never treated as new', withDir('nocopy', (dir, path) => {
  let db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    reconcileDeletions(db, cfg); tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1');
    backup(db, path, join(dir, 'post21.db'));
    existingDatabase(db); backup(db, path, join(dir, 'pre21.db')); db.close();
    rmSync(ledgerPath(cfg));
    db = restore(join(dir, 'post21.db'), path);
    assert.match(reconcileDeletions(db, cfg).problems.join(), /no ledger file exists/, 'a backup made with the ledger knows it had one'); db.close();
    db = restore(join(dir, 'pre21.db'), path);
    const r = reconcileDeletions(db, cfg);
    assert.equal(r.state, 'restricted', 'a backup from before the ledger, with no ledger anywhere'); assert.match(r.problems.join(), /already holds 1 account/);
    assert.equal(count(db, `SELECT COUNT(*) n FROM projects`), 1, 'nothing applied, nothing served (recovery mode)');
  } finally { db.close(); }
}));

test('5. an old database restored with an empty ledger is restricted', withDir('empty', (dir, path) => {
  let db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    reconcileDeletions(db, cfg); tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); deleteProject(db, cfg, 'p1', 'u1');
    backup(db, path, join(dir, 'b.db')); db.close();
    writeFileSync(ledgerPath(cfg), '');
    db = restore(join(dir, 'b.db'), path);
    const r = reconcileDeletions(db, cfg); assert.equal(r.state, 'restricted'); assert.match(r.problems.join(), /ledger is empty/);
    existingDatabase(db);
    assert.match(reconcileDeletions(db, cfg).problems.join(), /no deletion ledger exists/, 'also when the database predates the ledger');
  } finally { db.close(); }
}));

test('6. stale ledger copies: older than the database are restricted; all three restored from the same moment is the documented limit', withDir('stale', (dir, path) => {
  let db = openDb(path); const mirror = join(dir, 'vol', 'deletions.log'); volume(mirror); const cfg = { dataDir: dir, ledgerMirror: mirror, vault };
  try {
    reconcileDeletions(db, cfg); tenant(db, 'o1', 'u1', 'a@example.test'); for (const p of ['p1', 'p2']) project(db, dir, 'o1', p);
    deleteProject(db, cfg, 'p1', 'u1');
    backup(db, path, join(dir, 'b.db')); copyFileSync(ledgerPath(cfg), join(dir, 'l.bak')); copyFileSync(mirror, join(dir, 'm.bak'));
    deleteProject(db, cfg, 'p2', 'u1');
    // both copies stale, database current: restricted
    copyFileSync(join(dir, 'l.bak'), ledgerPath(cfg)); copyFileSync(join(dir, 'm.bak'), mirror);
    const r = reconcileDeletions(db, cfg); assert.equal(r.state, 'restricted'); assert.match(r.problems.join(), /copies are older than the database/);
    db.close();
    // database AND both copies from the same earlier moment: consistent, so undetectable here (limit; see the report)
    db = restore(join(dir, 'b.db'), path);
    assert.equal(reconcileDeletions(db, cfg).state, 'ok');
    assert.equal(count(db, `SELECT COUNT(*) n FROM projects WHERE id = 'p2'`), 1, 'LIMIT: p2 was deleted after all three copies were taken');
  } finally { db.close(); }
}));

test('7. a configured mirror whose volume is missing is never written into the wrong disk; the service runs and reports it', withDir('novol', async (dir, path) => {
  const db = openDb(path); const mirror = join(dir, 'vol', 'deletions.log'); mkdirSync(dirname(mirror), { recursive: true });   // an unmounted mount point
  const cfg = { dataDir: dir, ledgerMirror: mirror, vault };
  try {
    const r = reconcileDeletions(db, cfg); assert.equal(r.state, 'repaired'); assert.match(r.repairs.join(), /mirror .* is unavailable/);
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); deleteProject(db, cfg, 'p1', 'u1');
    assert.equal(parseLedger(mirror).exists, false, 'nothing written where the volume should be');
    assert.ok(setting(db, 'ledger_mirror_degraded_at'), 'the degraded state is recorded');
    db.prepare(`INSERT INTO platform_admins (user_id, granted_at) VALUES ('u1', ?)`).run(now());
    const mail = memoryMailer();
    assert.equal(await ledgerMirrorAlert(db, cfg, mail), true); assert.equal(await ledgerMirrorAlert(db, cfg, mail), false, 'at most once a day');
    assert.match(mail.sent[0]!.subject, /mirror is unavailable/);
  } finally { db.close(); }
}));

test('8. a temporarily unavailable mirror catches up when it returns', withDir('flap', (dir, path) => {
  const db = openDb(path); const mirror = join(dir, 'vol', 'deletions.log'); volume(mirror); const cfg = { dataDir: dir, ledgerMirror: mirror, vault };
  try {
    reconcileDeletions(db, cfg); tenant(db, 'o1', 'u1', 'a@example.test'); for (const p of ['p1', 'p2', 'p3']) project(db, dir, 'o1', p);
    deleteProject(db, cfg, 'p1', 'u1');
    rmSync(join(dirname(mirror), MIRROR_SENTINEL));                         // the volume goes away
    deleteProject(db, cfg, 'p2', 'u1');
    assert.equal(parseLedger(mirror).recs.length, 2, 'the mirror missed one record'); assert.ok(setting(db, 'ledger_mirror_degraded_at'));
    volume(mirror);                                                         // and comes back
    deleteProject(db, cfg, 'p3', 'u1');
    assert.equal(readFileSync(mirror, 'utf8'), readFileSync(ledgerPath(cfg), 'utf8'), 'caught up and identical');
    assert.equal(setting(db, 'ledger_mirror_degraded_at'), '', 'degraded state cleared');
  } finally { db.close(); }
}));

test('9. an interrupted migration leaves schema 29 and its data untouched; the next start completes it', withDir('migr', (dir, path) => {
  const raw = new DatabaseSync(path);
  raw.exec('CREATE TABLE schema_version (v INTEGER NOT NULL); INSERT INTO schema_version (v) VALUES (0)');
  for (let v = 0; v < 29; v++) { raw.exec(MIGRATIONS[v]!); raw.prepare('UPDATE schema_version SET v = ?').run(v + 1); }
  raw.prepare(`INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u1', 'a@example.test', 'A', 'x', ?)`).run(now());
  raw.prepare(`INSERT INTO deletions (id, kind, target_id, requested_by, requested_at) VALUES ('d1', 'project', 'p0', 'u1', ?)`).run(now());
  raw.exec('CREATE TABLE ledger_state (blocking INTEGER)');                 // makes migration 30 fail half-way
  raw.close();
  assert.throws(() => openDb(path), /ledger_state/);
  const check = new DatabaseSync(path);
  assert.equal((check.prepare('SELECT v FROM schema_version').get() as { v: number }).v, 29, 'rolled back as a whole');
  assert.equal((check.prepare('SELECT COUNT(*) n FROM deletions').get() as { n: number }).n, 1, 'the deletion markers are intact');
  assert.equal(check.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'deletions_v3'`).get(), undefined, 'no half-built table');
  check.exec('DROP TABLE ledger_state'); check.close();
  const db = openDb(path);
  try { assert.equal((db.prepare('SELECT v FROM schema_version').get() as { v: number }).v, MIGRATIONS.length); assert.equal(head(db), null, 'an existing database: unknown history, operator init'); }
  finally { db.close(); }
}));

test('10. a restore after credential revocation does not bring the credentials back', withDir('creds', (dir, path) => {
  let db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    reconcileDeletions(db, cfg); tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1');
    db.prepare(`INSERT INTO api_credentials (project_id, org_id, secret_enc, added_by_kind, added_at, expires_at) VALUES ('p1', 'o1', ?, 'buyer', ?, ?)`).run(vault.sealJson({ header: 'A', value: 'k' }), new Date(Date.now() - 1000).toISOString(), new Date(Date.now() + 864e5).toISOString());
    db.prepare(`INSERT INTO test_identities (id, org_id, project_id, role, login_path, secret_enc, allowed_json, denied_json, added_by_kind, added_at, expires_at) VALUES ('t1', 'o1', 'p1', 'R', '/login', ?, '[]', '[]', 'buyer', ?, ?)`).run(vault.sealJson({ username: 'u', password: 'p' }), now(), new Date(Date.now() + 864e5).toISOString());
    backup(db, path, join(dir, 'b.db'));
    revoke(db, cfg, 'api_key', 'p1', 'u1'); revoke(db, cfg, 'credential', 't1', 'u1'); db.close();
    db = restore(join(dir, 'b.db'), path);
    assert.ok(activeApiCredential(db, 'p1'), 'the restored copy holds the key');
    reconcileDeletions(db, cfg);
    assert.equal(activeApiCredential(db, 'p1'), undefined);
    assert.equal(count(db, `SELECT COUNT(*) n FROM test_identities WHERE secret_enc IS NOT NULL`), 0);
  } finally { db.close(); }
}));

test('a full disk while recording stops the action and leaves no partial record', withDir('enospc', (dir, path) => {
  const db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    reconcileDeletions(db, cfg); tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1');
    const before = readFileSync(ledgerPath(cfg), 'utf8');
    ledgerFaults.afterWrite = () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
    try { assert.throws(() => deleteProject(db, cfg, 'p1', 'u1'), /ENOSPC/); } finally { ledgerFaults.afterWrite = null; }
    assert.equal(readFileSync(ledgerPath(cfg), 'utf8'), before, 'the written bytes were cut back');
    assert.equal(count(db, `SELECT COUNT(*) n FROM projects WHERE id = 'p1'`), 1, 'nothing deleted unrecorded');
    assert.equal(count(db, `SELECT COUNT(*) n FROM deletions`), 0);
    deleteProject(db, cfg, 'p1', 'u1'); assert.equal(reconcileDeletions(db, cfg).state, 'ok', 'space back: recording and start-up normal');
  } finally { db.close(); }
}));

test('a mirror that fails while writing (read-only mount, I/O error) degrades with an alert; the action still completes', withDir('mirrorio', (dir, path) => {
  const db = openDb(path); const mirror = join(dir, 'vol', 'deletions.log'); volume(mirror); const cfg = { dataDir: dir, ledgerMirror: mirror, vault };
  try {
    reconcileDeletions(db, cfg); tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); project(db, dir, 'o1', 'p2');
    ledgerFaults.afterWrite = (p) => { if (p === mirror) throw Object.assign(new Error('EROFS: read-only file system, write'), { code: 'EROFS' }); };
    try { deleteProject(db, cfg, 'p1', 'u1'); } finally { ledgerFaults.afterWrite = null; }
    assert.equal(count(db, `SELECT COUNT(*) n FROM projects WHERE id = 'p1'`), 0, 'the deletion ran: the primary copy was flushed');
    assert.ok(setting(db, 'ledger_mirror_degraded_at'), 'degraded, so the hourly check alerts');
    assert.equal(parseLedger(mirror).recs.length, 1, 'the failed mirror write was cut back');
    deleteProject(db, cfg, 'p2', 'u1');
    assert.equal(readFileSync(mirror, 'utf8'), readFileSync(ledgerPath(cfg), 'utf8'), 'caught up on the next record');
  } finally { db.close(); }
}));

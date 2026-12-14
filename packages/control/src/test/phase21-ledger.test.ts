// Phase 2.1 §1: deletion-ledger integrity. Corrupt, torn, truncated, missing, stale and divergent ledgers; a stale database
// backup; repeated start-up; the recovery mode that serves nobody. Disposable synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import '../app.js';   // app first, as server.js loads it (retention.js and app.js import each other)
import { openDb, now } from '../db.js';
import { deleteProject, deleteWorkspace, reconcileDeletions, revoke } from '../retention.js';
import { MIRROR_SENTINEL, invalidRecord, ledgerPath, parseLedger, recordLedger, recoveryFile } from '../ledger.js';
import { recoveryHandler, startupGate } from '../recovery.js';
import { memoryMailer } from '../mail.js';
import { backup, count, project, restore, tenant, vault, withDir } from './p21-helpers.js';

const lines = (f: string) => readFileSync(f, 'utf8').split('\n').filter(Boolean);
/** a prepared mirror volume: the directory with its marker file */
const volume = (mirror: string) => { mkdirSync(dirname(mirror), { recursive: true }); writeFileSync(join(dirname(mirror), MIRROR_SENTINEL), ''); };

test('each record is chained, checksummed and flushed before the deletion; repeated start-up changes nothing', withDir('chain', (dir, path) => {
  const db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); project(db, dir, 'o1', 'p2');
    deleteProject(db, cfg, 'p1', 'u1'); deleteProject(db, cfg, 'p2', 'u1');
    const recs = parseLedger(ledgerPath(cfg)).recs;
    assert.deepEqual(recs.map((r) => [r.seq, r.kind, r.target]), [[1, 'project', 'p1'], [2, 'project', 'p2']]);
    assert.equal(recs[1]!.prev, recs[0]!.h, 'chained');
    assert.equal(invalidRecord({ ...recs[0]!, target: 'p9' }, 1, '0'.repeat(64)), 'checksum mismatch', 'an edited record is detected');
    assert.equal(invalidRecord({ ...recs[0]!, kind: 'everything' }, 1, '0'.repeat(64)), 'unsupported kind "everything"');
    assert.deepEqual({ ...db.prepare(`SELECT seq, h FROM ledger_state WHERE k = 'head'`).get() }, { seq: 2, h: recs[1]!.h });
    for (let i = 0; i < 3; i++) { const r = reconcileDeletions(db, cfg); assert.equal(r.state, 'ok'); assert.equal(r.applied, 0); assert.deepEqual(r.repairs, []); }
    assert.equal(lines(ledgerPath(cfg)).length, 2, 'start-up never appends');
  } finally { db.close(); }
}));

test('a stale database backup (two deletions behind) is brought forward before use', withDir('stale', (dir, path) => {
  let db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); tenant(db, 'o2', 'u2', 'b@example.test'); project(db, dir, 'o2', 'p2');
    backup(db, path, join(dir, 'old.db'));
    deleteProject(db, cfg, 'p1', 'u1'); deleteWorkspace(db, cfg, 'o2', 'u2'); db.close();
    db = restore(join(dir, 'old.db'), path);
    assert.ok(db.prepare(`SELECT 1 FROM projects WHERE id = 'p1'`).get(), 'the restored copy holds the deleted project');
    const r = reconcileDeletions(db, cfg);
    assert.equal(r.state, 'repaired'); assert.equal(r.restored, true); assert.equal(r.historyUnknown, false); assert.equal(r.applied, 2);
    assert.equal(count(db, `SELECT COUNT(*) n FROM projects WHERE id IN ('p1','p2')`), 0);
    assert.equal(reconcileDeletions(db, cfg).state, 'ok', 'the next start finds nothing to do');
  } finally { db.close(); }
}));

test('an interrupted write (torn last line) is dropped and reported; that action never ran', withDir('torn', (dir, path) => {
  const db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); project(db, dir, 'o1', 'p2');
    deleteProject(db, cfg, 'p1', 'u1');
    appendFileSync(ledgerPath(cfg), '{"v":2,"seq":2,"id":"half-writ');   // the process died while writing
    assert.throws(() => deleteProject(db, cfg, 'p2', 'u1'), /damaged/, 'nothing is deleted unrecorded while the ledger is damaged');
    assert.ok(db.prepare(`SELECT 1 FROM projects WHERE id = 'p2'`).get());
    const r = reconcileDeletions(db, cfg);
    assert.equal(r.state, 'repaired'); assert.match(r.repairs.join(), /interrupted write/);
    assert.equal(lines(ledgerPath(cfg)).length, 1); assert.ok(lines(ledgerPath(cfg)).every((l) => JSON.parse(l)));
    deleteProject(db, cfg, 'p2', 'u1'); assert.equal(parseLedger(ledgerPath(cfg)).recs.length, 2, 'recording works again');
  } finally { db.close(); }
}));

test('a corrupt record with no intact copy holds the service in recovery mode; with a mirror it is rebuilt', withDir('corrupt', async (dir, path) => {
  const db = openDb(path); const mirror = join(dir, 'mirror', 'deletions.log'); volume(mirror);
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); for (const p of ['p1', 'p2', 'p3']) project(db, dir, 'o1', p);
    for (const p of ['p1', 'p2', 'p3']) deleteProject(db, { dataDir: dir, ledgerMirror: mirror, vault }, p, 'u1');
    assert.equal(readFileSync(mirror, 'utf8'), readFileSync(ledgerPath({ dataDir: dir }), 'utf8'), 'the mirror holds the same records');
    const good = readFileSync(ledgerPath({ dataDir: dir }), 'utf8');
    writeFileSync(ledgerPath({ dataDir: dir }), good.replace('"seq":2', '"seq":7'));   // corrupt the middle record
    // without the mirror: restricted, nothing applied, operator told
    const mail = memoryMailer(); db.prepare(`INSERT INTO platform_admins (user_id, granted_at) VALUES ('u1', ?)`).run(now());
    const logs: string[] = [];
    const r = await startupGate(db, { dataDir: dir, vault }, mail, (s) => logs.push(s));
    assert.equal(r.state, 'restricted'); assert.match(r.problems.join(), /corrupt at line 2/);
    assert.ok(existsSync(recoveryFile({ dataDir: dir })), 'the operator file is written');
    assert.match(mail.sent[0]!.subject, /recovery mode/); assert.ok(logs.some((l) => /problem/.test(l)));
    // the service answers nobody but 503
    const srv = createServer(recoveryHandler); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
    const port = (srv.address() as { port: number }).port;
    for (const p of ['/', '/projects', '/healthz', '/internal/worker/lease']) assert.equal((await fetch(`http://127.0.0.1:${port}${p}`)).status, 503, p);
    srv.close();
    // with the intact mirror: rebuilt, the damaged copy kept for inspection
    const r2 = await startupGate(db, { dataDir: dir, ledgerMirror: mirror, vault }, mail, () => {});
    assert.equal(r2.state, 'repaired'); assert.equal(readFileSync(ledgerPath({ dataDir: dir }), 'utf8'), good);
    assert.equal(existsSync(recoveryFile({ dataDir: dir })), false, 'the operator file goes once resolved');
  } finally { db.close(); }
}));

test('a truncated or stale ledger (older than the database) is never trusted automatically; a lost ledger is restricted', withDir('trunc', (dir, path) => {
  const db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); for (const p of ['p1', 'p2', 'p3']) project(db, dir, 'o1', p);
    for (const p of ['p1', 'p2', 'p3']) deleteProject(db, cfg, p, 'u1');
    writeFileSync(ledgerPath(cfg), lines(ledgerPath(cfg)).slice(0, 1).join('\n') + '\n');   // an older copy of the file
    const r = reconcileDeletions(db, cfg);
    assert.equal(r.state, 'restricted', 'phase 2.2: deletions after the stale copy may exist only in a ledger we do not have');
    assert.match(r.problems.join(), /older than the database/);
    writeFileSync(ledgerPath(cfg), '');
    assert.match(reconcileDeletions(db, cfg).problems.join(), /ledger is empty/, 'an emptied file is not a fresh start');
    rmSync(ledgerPath(cfg));
    const lost = reconcileDeletions(db, cfg);
    assert.equal(lost.state, 'restricted'); assert.match(lost.problems.join(), /no ledger file exists/);
  } finally { db.close(); }
}));

test('a ledger and database from different histories are never merged silently', withDir('diverge', (dir, path) => {
  const a = openDb(path); const other = join(dir, 'other'); const b = openDb(join(dir, 'b.db'));
  try {
    for (const db of [a, b]) { tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); project(db, dir, 'o1', 'p2'); }
    deleteProject(a, { dataDir: dir, vault }, 'p1', 'u1');
    deleteProject(b, { dataDir: other, vault }, 'p2', 'u1');                     // another server's history
    copyFileSync(ledgerPath({ dataDir: other }), ledgerPath({ dataDir: dir }));
    const r = reconcileDeletions(a, { dataDir: dir, vault });
    assert.equal(r.state, 'restricted'); assert.match(r.problems.join(), /different histories/);
    assert.ok(a.prepare(`SELECT 1 FROM projects WHERE id = 'p2'`).get(), 'nothing applied from a foreign ledger');
  } finally { a.close(); b.close(); }
}));

test('a database older than the ledger itself: deletions re-applied, and every grant of access held for fresh confirmation', withDir('preledger', (dir, path) => {
  let db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); project(db, dir, 'o1', 'p2');
    db.prepare(`INSERT INTO sessions (id_hash, user_id, csrf, created_at, last_seen_at, expires_at) VALUES ('s1', 'u1', 'c', ?, ?, ?)`).run(now(), now(), new Date(Date.now() + 864e5).toISOString());
    db.prepare(`INSERT INTO org_settings (org_id, ai_consent_at) VALUES ('o1', ?)`).run(now());
    db.prepare(`INSERT INTO api_credentials (project_id, org_id, secret_enc, added_by_kind, added_at, expires_at) VALUES ('p2', 'o1', ?, 'buyer', ?, ?)`).run(vault.sealJson({ header: 'A', value: 'k' }), now(), new Date(Date.now() + 864e5).toISOString());
    db.prepare(`UPDATE ledger_state SET seq = NULL, h = NULL`).run();   // what a database from before phase 2.1 looks like
    backup(db, path, join(dir, 'pre.db'));
    db.prepare(`UPDATE ledger_state SET seq = 0`).run();
    deleteProject(db, cfg, 'p1', 'u1'); db.close();
    db = restore(join(dir, 'pre.db'), path);
    const r = reconcileDeletions(db, cfg);
    assert.equal(r.state, 'repaired'); assert.equal(r.historyUnknown, true);
    assert.equal(count(db, `SELECT COUNT(*) n FROM projects WHERE id = 'p1'`), 0);
    assert.deepEqual(r.freshAuthorization && { s: r.freshAuthorization.sessions, k: r.freshAuthorization.apiKeys, ai: r.freshAuthorization.aiConsents }, { s: 1, k: 1, ai: 1 });
    assert.ok((db.prepare(`SELECT reconfirm_required_at FROM api_credentials WHERE project_id = 'p2'`).get() as { reconfirm_required_at: string | null }).reconfirm_required_at, 'held, not deleted');
    assert.equal(reconcileDeletions(db, cfg).historyUnknown, false, 'once reconciled, the history is known again');
  } finally { db.close(); }
}));

test('repeated start-ups across restores stay idempotent; revocations ride in the same ledger', withDir('repeat', (dir, path) => {
  let db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1');
    db.prepare(`INSERT INTO org_settings (org_id, ai_consent_at) VALUES ('o1', ?)`).run(new Date(Date.now() - 1000).toISOString());
    backup(db, path, join(dir, 'b1.db'));
    revoke(db, cfg, 'ai_consent', 'o1', 'u1'); deleteProject(db, cfg, 'p1', 'u1'); db.close();
    for (let i = 0; i < 3; i++) {
      db = restore(join(dir, 'b1.db'), path);
      const r = reconcileDeletions(db, cfg); assert.notEqual(r.state, 'restricted');
      assert.equal((db.prepare(`SELECT ai_consent_at FROM org_settings WHERE org_id = 'o1'`).get() as { ai_consent_at: string | null }).ai_consent_at, null);
      assert.equal(count(db, `SELECT COUNT(*) n FROM projects`), 0);
      assert.equal(reconcileDeletions(db, cfg).applied, 0); db.close();
    }
    assert.equal(parseLedger(ledgerPath(cfg)).recs.length, 2, 'restores never duplicate records');
    db = openDb(path);
  } finally { db.close(); }
}));

test('a diverged mirror stops recording until reconciled; recording never runs an action unrecorded', withDir('mirror', (dir, path) => {
  const db = openDb(path); const mirror = join(dir, 'vol', 'm.log'); volume(mirror); const cfg = { dataDir: dir, ledgerMirror: mirror, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); project(db, dir, 'o1', 'p2');
    deleteProject(db, cfg, 'p1', 'u1');
    const other = openDb(join(dir, 'other.db')); recordLedger(other, { dataDir: join(dir, 'other') }, 'project', 'x1', null); other.close();
    copyFileSync(ledgerPath({ dataDir: join(dir, 'other') }), mirror);   // a mirror from another history
    assert.throws(() => recordLedger(db, cfg, 'project', 'p2', 'u1'), /mirror differs/);
    writeFileSync(mirror, '');
    const r = reconcileDeletions(db, cfg); assert.equal(r.state, 'repaired');
    assert.equal(readFileSync(mirror, 'utf8'), readFileSync(ledgerPath(cfg), 'utf8'));
  } finally { db.close(); }
}));

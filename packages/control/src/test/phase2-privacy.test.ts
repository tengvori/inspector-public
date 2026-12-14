// Phase 2 privacy controls: deletion beyond the primary row, deletion markers that survive a backup restore, shared
// workspaces, revoked credentials, plan-based expiry with simulated time. Synthetic tenants only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, newId, now, type Db } from '../db.js';
import '../app.js';
import { deleteAccount, deleteWorkspace, deletionLog, eraseDocument, purgeRetention, reapplyDeletions } from '../retention.js';
import { initLedger } from '../ledger.js';
import { jobCredentials } from '../handover.js';
import { jobApiAuth, saveApiCredential } from '../apiaccess.js';
import { Vault } from '../vault.js';

const vault = Vault.random();
function tenant(db: Db, org: string, user: string, email: string) {
  db.prepare('INSERT INTO orgs (id, name, created_at) VALUES (?, ?, ?)').run(org, 'W', now());
  db.prepare('INSERT INTO users (id, email, name, pw_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(user, email, 'U', 'x', now());
  db.prepare("INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)").run(org, user, now());
}
function project(db: Db, dir: string, org: string, pid: string) {
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES (?, ?, 'P', 'https://a.example/', 'https://a.example', 'accept', ?)").run(pid, org, now());
  const jid = newId();
  db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES (?, ?, ?, 1, '{}', 'd', ?)`).run(`pl${pid}`, org, pid, now());
  db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, finished_at, report_json) VALUES (?, ?, ?, ?, 'g', 1, 'completed', ?, ?, '{"requirements":[]}')`).run(jid, org, pid, `pl${pid}`, now(), now());
  mkdirSync(join(dir, 'evidence', jid), { recursive: true }); writeFileSync(join(dir, 'evidence', jid, 'shot.jpg'), 'x');
  return jid;
}
function documentWithRequirements(db: Db, dir: string, org: string, pid: string) {
  const did = newId();
  db.prepare(`INSERT INTO documents (id, org_id, project_id, filename, size, state, ai_consent, created_at, updated_at, purpose, parsed_enc, extracted_enc) VALUES (?, ?, ?, 'sow.md', 10, 'ready', 0, ?, ?, 'requirements', ?, ?)`)
    .run(did, org, pid, now(), now(), vault.sealJson({ blocks: [] }), vault.sealJson({ requirements: [] }));
  mkdirSync(join(dir, 'documents'), { recursive: true }); writeFileSync(join(dir, 'documents', `${did}.sealed`), 'sealed');
  const items = [{ id: 'R-aaaaaa', statement: 'from the document', source: { documentId: did } }, { id: 'R-bbbbbb', statement: 'typed by the buyer', source: { documentId: 'other' } }];
  for (const v of [1, 2]) db.prepare('INSERT INTO requirement_sets (id, org_id, project_id, version, requirements_enc, count, approved_at) VALUES (?, ?, ?, ?, ?, 2, ?)').run(newId(), org, pid, v, vault.sealJson(items), now());
  db.prepare(`INSERT INTO template_checks (id, project_id, org_id, requirement_id, template, values_json, case_json, state, created_by, created_at) VALUES (?, ?, ?, 'R-aaaaaa', 'page_available', '{}', '{}', 'approved', NULL, ?)`).run(newId(), pid, org, now());
  db.prepare(`INSERT INTO clarifications (id, org_id, project_id, requirement_id, requirement_text, question, choices_json, source, created_at) VALUES (?, ?, ?, 'R-aaaaaa', 'from the document', 'q?', '[]', 'ai', ?)`).run(newId(), org, pid, now());
  return did;
}

test('deleting a document removes its file, text, extracted requirements in every approved version, and their checks and questions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-p2-doc-')); const db = openDb(':memory:'); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1'); const did = documentWithRequirements(db, dir, 'o1', 'p1');
    eraseDocument(db, cfg, 'p1', did, 'u1');
    assert.equal(existsSync(join(dir, 'documents', `${did}.sealed`)), false);
    assert.deepEqual({ ...db.prepare('SELECT state, parsed_enc, extracted_enc FROM documents WHERE id = ?').get(did) }, { state: 'deleted', parsed_enc: null, extracted_enc: null });
    for (const s of db.prepare('SELECT requirements_enc, count FROM requirement_sets').all() as { requirements_enc: Uint8Array; count: number }[]) {
      assert.deepEqual(vault.openJson<{ id: string }[]>(s.requirements_enc).map((x) => x.id), ['R-bbbbbb'], 'every approved version, not only the latest'); assert.equal(s.count, 1);
    }
    for (const t of ['template_checks', 'clarifications']) assert.equal((db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n, 0, t);
    assert.match(readFileSync(deletionLog(cfg), 'utf8'), new RegExp(`"kind":"document","target":"${did}"`));
  } finally { db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('a backup that predates a deletion is restored: the deletion log re-applies it before the data can be read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-p2-restore-')); let db: Db | null = null;
  try {
    const path = join(dir, 'inspector.db'); db = openDb(path); const cfg = { dataDir: dir, vault };
    tenant(db, 'o1', 'u1', 'a@example.test'); const jid = project(db, dir, 'o1', 'p1');
    tenant(db, 'o2', 'u2', 'b@example.test'); project(db, dir, 'o2', 'p2'); const did = documentWithRequirements(db, dir, 'o2', 'p2');
    tenant(db, 'o3', 'u3', 'c@example.test');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close();
    copyFileSync(path, join(dir, 'backup-before.db'));                     // the backup, taken before the deletions
    db = openDb(path);
    deleteWorkspace(db, cfg, 'o1', 'u1'); eraseDocument(db, cfg, 'p2', did, 'u2'); assert.deepEqual(deleteAccount(db, cfg, 'u3'), { ok: true });
    db.close();
    // disaster: the database is restored from the older backup (its own deletion markers are gone); the log beside it is current
    copyFileSync(join(dir, 'backup-before.db'), path); rmSync(path + '-wal', { force: true }); rmSync(path + '-shm', { force: true });
    db = openDb(path);
    assert.ok(db.prepare("SELECT 1 FROM orgs WHERE id = 'o1'").get(), 'the restored copy holds the deleted workspace');
    const n = reapplyDeletions(db, cfg);                                     // runs at every start, before the app serves requests
    assert.ok(n >= 3);
    assert.equal(db.prepare("SELECT 1 FROM orgs WHERE id = 'o1'").get(), undefined, 'workspace deleted again');
    assert.equal(db.prepare("SELECT 1 FROM users WHERE id = 'u3'").get(), undefined, 'account deleted again');
    assert.equal((db.prepare('SELECT state FROM documents WHERE id = ?').get(did) as { state: string }).state, 'deleted', 'document deleted again');
    assert.equal(existsSync(join(dir, 'evidence', jid)), false, 'evidence files of the deleted workspace removed');
    assert.equal((db.prepare('SELECT COUNT(*) n FROM deletions').get() as { n: number }).n, 4, 'markers recorded again (workspace, document, account and the workspace it alone owned)');
    assert.equal(reapplyDeletions(db, cfg), 0, 'idempotent');
  } finally { try { db?.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('a marker that exists only in the database (pre-log or written by an earlier release) is added to the log and survives a restore', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-p2-backfill-')); let db: Db | null = null;
  try {
    const path = join(dir, 'inspector.db'); db = openDb(path); const cfg = { dataDir: dir, vault };
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close();
    copyFileSync(path, join(dir, 'backup-before.db'));
    db = openDb(path);
    initLedger(db, cfg, 'existing-database');                               // the first start of phase 2.1 (operator step)
    // what release 28 does on deletion after a rollback: a database marker and the erase, no ledger line
    db.prepare("INSERT INTO deletions (id, kind, target_id, requested_by, requested_at) VALUES ('old-1', 'project', 'p1', 'u1', ?)").run(new Date().toISOString());
    db.prepare("DELETE FROM projects WHERE id = 'p1'").run();
    assert.doesNotMatch(readFileSync(deletionLog(cfg), 'utf8'), /old-1/);
    reapplyDeletions(db, cfg);                                               // the next start of phase 2.1
    assert.match(readFileSync(deletionLog(cfg), 'utf8'), /"id":"old-1"/, 'backfilled into the log');
    reapplyDeletions(db, cfg);
    assert.equal(readFileSync(deletionLog(cfg), 'utf8').trim().split('\n').length, 2, 'the start record and the marker, backfilled once');
    db.close();
    copyFileSync(join(dir, 'backup-before.db'), path); rmSync(path + '-wal', { force: true }); rmSync(path + '-shm', { force: true });
    db = openDb(path);
    assert.ok(db.prepare("SELECT 1 FROM projects WHERE id = 'p1'").get(), 'the old backup holds the project');
    assert.equal(reapplyDeletions(db, cfg), 1);
    assert.equal(db.prepare("SELECT 1 FROM projects WHERE id = 'p1'").get(), undefined, 'deleted again after the restore');
  } finally { try { db?.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('personal deletion never erases a shared workspace or another member; the workspace activity log goes with the workspace', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-p2-shared-')); const db = openDb(':memory:'); const cfg = { dataDir: dir };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test');
    db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u2', 'b@example.test', 'B', 'x', ?)").run(now());
    db.prepare("INSERT INTO memberships (org_id, user_id, role, created_at) VALUES ('o1', 'u2', 'admin', ?)").run(now());
    project(db, dir, 'o1', 'p1');
    db.prepare("INSERT INTO audit (org_id, user_id, action, target, at) VALUES ('o1', 'u1', 'project.created', 'p1', ?)").run(now());
    assert.equal((deleteAccount(db, cfg, 'u1') as { ok: false; reason: string }).ok, false, 'the only owner of a shared workspace must hand it over first');
    db.prepare("UPDATE memberships SET role = 'owner' WHERE user_id = 'u2'").run();
    assert.deepEqual(deleteAccount(db, cfg, 'u1'), { ok: true });
    assert.ok(db.prepare("SELECT 1 FROM projects WHERE id = 'p1'").get(), "the other member's workspace and project stay");
    assert.equal((db.prepare("SELECT user_id FROM audit WHERE org_id = 'o1'").get() as { user_id: string | null }).user_id, null, 'activity kept, the deleted person no longer named');
    deleteWorkspace(db, cfg, 'o1', 'u2');
    assert.equal((db.prepare("SELECT COUNT(*) n FROM audit WHERE org_id = 'o1'").get() as { n: number }).n, 0);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('revoked test accounts and API keys are erased and can never be used again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-p2-cred-')); const db = openDb(':memory:'); const cfg = { dataDir: dir, vault };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); project(db, dir, 'o1', 'p1');
    db.prepare(`INSERT INTO test_identities (id, org_id, project_id, role, login_path, secret_enc, allowed_json, denied_json, crawl, added_by_kind, added_at, expires_at) VALUES ('i1', 'o1', 'p1', 'Staff', '/login', ?, '[]', '[]', 1, 'developer', ?, ?)`)
      .run(vault.sealJson({ username: 's@example.test', password: 'Synthetic-1' }), now(), new Date(Date.now() + 864e5).toISOString());
    saveApiCredential(db, cfg, { id: 'p1', org_id: 'o1' }, 'Authorization', 'Bearer test-key', 'buyer');
    assert.equal(jobCredentials(db, cfg, 'p1', ['Staff']).length, 1); assert.ok(jobApiAuth(db, cfg, 'p1'));
    db.prepare("UPDATE test_identities SET secret_enc = NULL, revoked_at = ? WHERE id = 'i1'").run(now());
    db.prepare('UPDATE api_credentials SET secret_enc = NULL, revoked_at = ? WHERE project_id = ?').run(now(), 'p1');
    assert.equal(jobCredentials(db, cfg, 'p1', ['Staff']).length, 0); assert.equal(jobApiAuth(db, cfg, 'p1'), null);
    assert.equal((db.prepare("SELECT secret_enc FROM test_identities WHERE id = 'i1'").get() as { secret_enc: unknown }).secret_enc, null, 'the secret itself is gone, not only flagged');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('plan-based expiry with simulated time: free evidence after 30 days, paid after its plan period', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-p2-expiry-')); const db = openDb(':memory:'); const cfg = { dataDir: dir };
  try {
    tenant(db, 'o1', 'u1', 'a@example.test'); const jid = project(db, dir, 'o1', 'p1');
    db.prepare("UPDATE jobs SET finished_at = ?, product_id = 'delivery' WHERE id = ?").run(new Date().toISOString(), jid);
    purgeRetention(db, cfg, Date.now() + 31 * 864e5);
    assert.ok(existsSync(join(dir, 'evidence', jid)), 'a Delivery inspection keeps its evidence past 30 days');
    purgeRetention(db, cfg, Date.now() + 91 * 864e5);
    assert.equal(existsSync(join(dir, 'evidence', jid)), false, 'and loses it after 90');
    assert.ok((db.prepare('SELECT report_json FROM jobs WHERE id = ?').get(jid) as { report_json: string | null }).report_json, 'the report itself is kept until the project is deleted');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

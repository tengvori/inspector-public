// Phase 2.1 §2: a database restore must not silently reactivate access that was withdrawn after the backup. Every kind of
// revocation is made after a backup, the backup is restored, start-up reconciles, and the access is still gone; access
// granted again after the revocation is left alone. Disposable synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import '../app.js';
import { createApp } from '../app.js';
import { openDb, now, type Db } from '../db.js';
import { createSession } from '../auth.js';
import { reconcileDeletions, revoke } from '../retention.js';
import { activeIdentities } from '../handover.js';
import { activeApiCredential } from '../apiaccess.js';
import { backup, count, project, restore, tenant, vault, withDir } from './p21-helpers.js';

const later = (ms = 0) => new Date(Date.now() + 864e5 + ms).toISOString();
const before = new Date(Date.now() - 60_000).toISOString();
function grants(db: Db, dir: string) {
  tenant(db, 'o1', 'u1', 'owner@example.test'); tenant(db, 'o2', 'u2', 'member@example.test');
  db.prepare(`INSERT INTO memberships (org_id, user_id, role, created_at) VALUES ('o1', 'u2', 'viewer', ?)`).run(before);
  const jid = project(db, dir, 'o1', 'p1');
  db.prepare(`INSERT INTO test_identities (id, org_id, project_id, role, login_path, secret_enc, allowed_json, denied_json, added_by_kind, added_at, expires_at) VALUES ('ti1', 'o1', 'p1', 'Patient', '/login', ?, '[]', '[]', 'developer', ?, ?)`).run(vault.sealJson({ username: 'u', password: 'p' }), before, later());
  db.prepare(`INSERT INTO api_credentials (project_id, org_id, secret_enc, added_by_kind, added_at, expires_at) VALUES ('p1', 'o1', ?, 'buyer', ?, ?)`).run(vault.sealJson({ header: 'Authorization', value: 'k' }), before, later());
  db.prepare(`INSERT INTO source_links (project_id, org_id, installation_id, repos_json, updated_at) VALUES ('p1', 'o1', '42', '[]', ?)`).run(before);
  db.prepare(`INSERT INTO org_settings (org_id, ai_consent_at, ai_consent_by, review_consent_at) VALUES ('o1', ?, 'u1', ?)`).run(before, before);
  db.prepare(`INSERT INTO platform_admins (user_id, granted_at) VALUES ('u2', ?)`).run(before);
  db.prepare(`INSERT INTO review_assignments (id, job_id, user_id, granted_by, created_at, expires_at) VALUES ('ra1', ?, 'u2', 'u2', ?, ?)`).run(jid, before, later());
  db.prepare(`INSERT INTO handovers (id, org_id, project_id, token_hash, created_at, expires_at) VALUES ('ho1', 'o1', 'p1', 'th1', ?, ?)`).run(before, later());
  db.prepare(`INSERT INTO control_grants (id, project_id, org_id, control_json, state, approved_at, confirmed_at, created_at) VALUES ('cg1', 'p1', 'o1', '{}', 'confirmed', ?, ?, ?)`).run(before, before, before);
  db.prepare(`INSERT INTO approved_targets (origin, kind, approved_at) VALUES ('https://a.example', 'pilot', ?)`).run(before);
  db.prepare(`INSERT INTO invites (id, token_hash, org_id, email, role, created_at, expires_at) VALUES ('iv1', 'it1', 'o1', 'new@example.test', 'viewer', ?, ?)`).run(before, later());
  for (const [h, u] of [['sess-a', 'u1'], ['sess-b', 'u1'], ['sess-c', 'u2']] as [string, string][]) db.prepare(`INSERT INTO sessions (id_hash, user_id, csrf, created_at, last_seen_at, expires_at) VALUES (?, ?, 'c', ?, ?, ?)`).run(h, u, before, now(), later());
}
const state = (db: Db) => ({
  testAccount: activeIdentities(db, 'p1').length,
  apiKey: !!activeApiCredential(db, 'p1'),
  github: count(db, `SELECT COUNT(*) n FROM source_links WHERE project_id = 'p1' AND state = 'connected'`),
  aiConsent: !!(db.prepare(`SELECT ai_consent_at FROM org_settings WHERE org_id = 'o1'`).get() as { ai_consent_at: string | null }).ai_consent_at,
  reviewConsent: !!(db.prepare(`SELECT review_consent_at FROM org_settings WHERE org_id = 'o1'`).get() as { review_consent_at: string | null }).review_consent_at,
  reviewer: count(db, `SELECT COUNT(*) n FROM review_assignments WHERE revoked_at IS NULL`),
  sessionA: count(db, `SELECT COUNT(*) n FROM sessions WHERE id_hash = 'sess-a'`), sessionsU1: count(db, `SELECT COUNT(*) n FROM sessions WHERE user_id = 'u1'`), sessionU2: count(db, `SELECT COUNT(*) n FROM sessions WHERE user_id = 'u2'`),
  member: count(db, `SELECT COUNT(*) n FROM memberships WHERE org_id = 'o1' AND user_id = 'u2'`),
  developerLink: count(db, `SELECT COUNT(*) n FROM handovers WHERE revoked_at IS NULL`),
  controlGrant: count(db, `SELECT COUNT(*) n FROM control_grants WHERE state = 'confirmed'`),
  target: count(db, `SELECT COUNT(*) n FROM approved_targets WHERE revoked_at IS NULL`),
  invite: count(db, `SELECT COUNT(*) n FROM invites WHERE revoked_at IS NULL`),
});

test('every revocation made after a backup stays in force when that backup is restored', withDir('revoke', (dir, path) => {
  let db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    grants(db, dir);
    const granted = state(db);
    assert.deepEqual(granted, { testAccount: 1, apiKey: true, github: 1, aiConsent: true, reviewConsent: true, reviewer: 1, sessionA: 1, sessionsU1: 2, sessionU2: 1, member: 1, developerLink: 1, controlGrant: 1, target: 1, invite: 1 });
    backup(db, path, join(dir, 'before.db'));
    revoke(db, cfg, 'credential', 'ti1', 'u1'); revoke(db, cfg, 'api_key', 'p1', 'u1'); revoke(db, cfg, 'github', 'p1', 'u1');
    revoke(db, cfg, 'ai_consent', 'o1', 'u1'); revoke(db, cfg, 'reviewer', 'ra1', 'u2'); revoke(db, cfg, 'review_consent', 'o1', 'u1');
    revoke(db, cfg, 'session', 'sess-a', 'u1'); revoke(db, cfg, 'sessions', 'u1', 'u1'); revoke(db, cfg, 'membership', 'o1:u2', 'u1');
    revoke(db, cfg, 'handover', 'ho1', 'u1'); revoke(db, cfg, 'control_grant', 'cg1', 'u1'); revoke(db, cfg, 'target', 'https://a.example', 'u2'); revoke(db, cfg, 'invite', 'iv1', 'u1');
    const revoked = { testAccount: 0, apiKey: false, github: 0, aiConsent: false, reviewConsent: false, reviewer: 0, sessionA: 0, sessionsU1: 0, sessionU2: 1, member: 0, developerLink: 0, controlGrant: 0, target: 0, invite: 0 };
    assert.deepEqual(state(db), revoked, 'withdrawn now');
    db.close();
    db = restore(join(dir, 'before.db'), path);
    assert.deepEqual(state(db), granted, 'the restored copy would reactivate everything');
    const r = reconcileDeletions(db, cfg);
    assert.equal(r.state, 'repaired'); assert.equal(r.restored, true);
    assert.deepEqual(state(db), revoked, 'withdrawn again before anyone is served');
    assert.equal(count(db, `SELECT COUNT(*) n FROM test_identities WHERE id = 'ti1' AND secret_enc IS NOT NULL`), 0, 'the secret itself is erased again');
  } finally { db.close(); }
}));

test('access granted again after the revocation is not taken away by the re-application', withDir('regrant', (dir, path) => {
  const db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    grants(db, dir);
    revoke(db, cfg, 'api_key', 'p1', 'u1'); revoke(db, cfg, 'ai_consent', 'o1', 'u1'); revoke(db, cfg, 'sessions', 'u1', 'u1'); revoke(db, cfg, 'github', 'p1', 'u1');
    // a new key, a renewed consent, a new sign-in and a new connection, all after the revocations
    const t = later(-864e5 + 5);
    db.prepare(`UPDATE api_credentials SET secret_enc = ?, revoked_at = NULL, added_at = ? WHERE project_id = 'p1'`).run(vault.sealJson({ header: 'A', value: 'new' }), t);
    db.prepare(`UPDATE org_settings SET ai_consent_at = ? WHERE org_id = 'o1'`).run(t);
    createSession(db, 'u1');
    db.prepare(`INSERT INTO source_links (project_id, org_id, installation_id, repos_json, updated_at) VALUES ('p1', 'o1', '43', '[]', ?)`).run(t);
    assert.equal(reconcileDeletions(db, cfg).applied, 0);
    const s = state(db);
    assert.deepEqual([s.apiKey, s.aiConsent, s.sessionsU1, s.github], [true, true, 1, 1]);
  } finally { db.close(); }
}));

test('a GitHub uninstall event is recorded before it is applied and survives a restore', withDir('ghevent', async (dir, path) => {
  let db = openDb(path); const cfg = { dataDir: dir, vault };
  try {
    grants(db, dir); backup(db, path, join(dir, 'before.db'));
    const { recordLedger } = await import('../ledger.js');
    recordLedger(db, cfg, 'github', 'p1', null, 'state');
    db.prepare(`UPDATE source_links SET state = 'revoked', state_at = ? WHERE project_id = 'p1'`).run(now());
    db.close(); db = restore(join(dir, 'before.db'), path);
    reconcileDeletions(db, cfg);
    assert.equal((db.prepare(`SELECT state FROM source_links WHERE project_id = 'p1'`).get() as { state: string }).state, 'revoked');
  } finally { db.close(); }
}));

test('through the app: a signed-out session does not sign in again after a restore', withDir('http', async (dir, path) => {
  let db = openDb(path); const cfg = { baseUrl: 'http://127.0.0.1', dataDir: dir, vault };
  let app = createApp(db, cfg); const srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    tenant(db, 'o1', 'u1', 'owner@example.test');
    const s = createSession(db, 'u1'); const ck = { cookie: `ti=${s.token}` };
    assert.equal((await fetch(`${base}/projects`, { headers: ck, redirect: 'manual' })).status, 200);
    backup(db, path, join(dir, 'before.db'));
    const out = await fetch(`${base}/logout`, { method: 'POST', headers: { ...ck, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: s.csrf }), redirect: 'manual' });
    assert.equal(out.status, 303);
    db.close(); db = restore(join(dir, 'before.db'), path); app = createApp(db, cfg);
    assert.equal(reconcileDeletions(db, cfg).state, 'repaired');
    assert.equal((await fetch(`${base}/projects`, { headers: ck, redirect: 'manual' })).headers.get('location'), '/login?next=%2Fprojects', 'the stolen or old cookie stays signed out');
  } finally { srv.closeAllConnections(); srv.close(); db.close(); }
}));

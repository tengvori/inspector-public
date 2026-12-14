// Phase 2 §2: an account created with Google or GitHub has no password, yet must be able to delete its data. The
// confirmation is then a fresh sign-in (within 10 minutes); an older session is refused, and nothing is deleted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, now, type Db } from '../db.js';
import { createApp } from '../app.js';
import { createSession } from '../auth.js';

let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>; const dir = mkdtempSync(join(tmpdir(), 'tv-p2-reauth-'));
before(async () => {
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir });
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

const oauthUser = (id: string, email: string) => {
  db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at, email_verified_at, locale) VALUES (?, ?, 'OAuth Person', '!', ?, ?, 'en')").run(id, email, now(), now());
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES (?, 'Solo', ?)").run(`o-${id}`, now());
  db.prepare("INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)").run(`o-${id}`, id, now());
};
const call = async (s: { token: string; csrf: string }, method: 'GET' | 'POST', path: string) => {
  const r = await fetch(base + path, { method, redirect: 'manual', headers: { cookie: `ti=${s.token}`, ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, ...(method === 'POST' ? { body: new URLSearchParams({ _csrf: s.csrf }) } : {}) });
  return { status: r.status, body: await r.text() };
};

test('an account without a password confirms a deletion by a fresh sign-in; an older session is refused and nothing is deleted', async () => {
  oauthUser('u-old', 'old@example.test');
  const old = createSession(db, 'u-old');
  db.prepare("UPDATE sessions SET created_at = ? WHERE user_id = 'u-old'").run(new Date(Date.now() - 11 * 60_000).toISOString());
  const pageOld = await call(old, 'GET', '/account/delete');
  assert.doesNotMatch(pageOld.body, /name="password"/, 'no password field the person could never fill');
  assert.match(pageOld.body, /sign out and sign in again, then delete within 10 minutes/);
  const refused = await call(old, 'POST', '/account/delete-account');
  assert.equal(refused.status, 403);
  assert.ok(db.prepare("SELECT 1 FROM users WHERE id = 'u-old'").get(), 'nothing deleted');

  oauthUser('u-new', 'new@example.test');
  const fresh = createSession(db, 'u-new');                               // a sign-in just now (what the provider callback creates)
  assert.equal((await call(fresh, 'POST', '/account/delete-account')).status, 303);
  assert.equal(db.prepare("SELECT 1 FROM users WHERE id = 'u-new'").get(), undefined, 'deleted');
  assert.equal(db.prepare("SELECT 1 FROM orgs WHERE id = 'o-u-new'").get(), undefined, 'its own workspace deleted with it');
  assert.ok(db.prepare("SELECT 1 FROM users WHERE id = 'u-old'").get(), 'the other account untouched');
});

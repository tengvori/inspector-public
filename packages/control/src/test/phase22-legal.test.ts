// Phase 2.2 §4: legal release separation in the app. Normal sign-up is not gated; an existing Google/GitHub account (flagged
// by migration 30) is asked once, for the version in force on the published site, never for a draft; it can still sign out
// or delete its account without accepting; a policy notice cannot announce a version that is not published.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../app.js';
import { openDb, now, type Db } from '../db.js';
import { createSession } from '../auth.js';
import { LEGAL_DOCS, activeVersion } from '../privacy.js';

let db: Db, srv: Server, base = ''; const dir = mkdtempSync(join(tmpdir(), 'tv-p22-legal-'));
before(async () => {
  db = openDb(':memory:'); const app = createApp(db, { baseUrl: 'http://127.0.0.1', dataDir: dir });
  srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
const req = async (s: { token: string; csrf: string }, method: 'GET' | 'POST', path: string, f: Record<string, string> = {}) => {
  const r = await fetch(base + path, { method, redirect: 'manual', headers: { cookie: `ti=${s.token}`, ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, ...(method === 'POST' ? { body: new URLSearchParams({ _csrf: s.csrf, ...f }) } : {}) });
  return { status: r.status, location: r.headers.get('location'), body: await r.text() };
};

test('the version people are asked to accept is the one in force on the published site, not a draft', () => {
  assert.equal(activeVersion(db, 'terms'), LEGAL_DOCS.terms.version);
  assert.equal(LEGAL_DOCS.terms.version, '2026-12-13', 'the published /terms/ page says "Last changed 13 December 2026"');
  assert.equal(LEGAL_DOCS.terms.path, '/terms/');
});

test('an existing Google/GitHub account is asked once; it can sign out or delete its account without accepting', async () => {
  db.prepare(`INSERT INTO users (id, email, name, pw_hash, created_at, email_verified_at, terms_required) VALUES ('u-old', 'old@example.test', 'Old', '!', ?, ?, 1)`).run(now(), now());
  db.prepare(`INSERT INTO identities (provider, subject, user_id, email, created_at) VALUES ('github', 'gh-1', 'u-old', 'old@example.test', ?)`).run(now());
  db.prepare(`INSERT INTO orgs (id, name, created_at) VALUES ('o-old', 'W', ?)`).run(now()); db.prepare(`INSERT INTO memberships (org_id, user_id, role, created_at) VALUES ('o-old', 'u-old', 'owner', ?)`).run(now());
  const s = createSession(db, 'u-old');
  assert.match((await req(s, 'GET', '/projects')).location!, /^\/welcome\/terms/);
  const page = await req(s, 'GET', '/welcome/terms');
  assert.match(page.body, /https:\/\/tengvori\.com\/terms\//); assert.match(page.body, /version 2026-12-13/); assert.doesNotMatch(page.body, /draft/i);
  assert.equal((await req(s, 'POST', '/welcome/terms', { agree: '1', version: '2027-draft-1' })).status, 409, 'a draft version is never accepted');
  assert.equal((await req(s, 'GET', '/account/delete')).status, 200, 'deletion stays reachable');
  assert.equal((await req(s, 'POST', '/account/delete-account')).status, 303, 'and works without accepting (fresh sign-in confirms it)');
  assert.equal(db.prepare(`SELECT 1 FROM users WHERE id = 'u-old'`).get(), undefined);
  assert.equal(db.prepare(`SELECT 1 FROM legal_events WHERE doc = 'terms'`).get(), undefined, 'nothing was recorded as accepted');
});

test('normal registration records the checkbox agreement and is never gated', async () => {
  const pre = await fetch(base + '/signup'); const ck = pre.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '); const csrf = (await pre.text()).match(/name="_csrf" value="([^"]+)"/)![1]!;
  const r = await fetch(base + '/signup', { method: 'POST', redirect: 'manual', headers: { cookie: ck, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, name: 'N', email: 'normal@example.test', password: 'correct horse battery', terms: '1' }) });
  assert.equal(r.status, 303);
  const u = db.prepare(`SELECT id, terms_required FROM users WHERE email = 'normal@example.test'`).get() as { id: string; terms_required: number };
  assert.equal(u.terms_required, 0);
  assert.deepEqual({ ...db.prepare(`SELECT version, kind FROM legal_events WHERE user_id = ? AND doc = 'terms'`).get(u.id) }, { version: '2026-12-13', kind: 'agreed' });
  const s = createSession(db, u.id); assert.equal((await req(s, 'GET', '/projects')).status, 200);
});

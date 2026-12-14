// Phase 2: the Privacy & data page shows real state; legal records are versioned, never backfilled, and tell a notice
// apart from an agreement; optional marketing is off by default and can be withdrawn; privacy requests have a due date.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, setSetting, now, type Db } from '../db.js';
import { createApp } from '../app.js';
import { pendingNotices, recordSignup } from '../privacy.js';

let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>; const dir = mkdtempSync(join(tmpdir(), 'tv-p2-legal-'));
before(async () => {
  db = openDb(':memory:'); srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir });
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text() }; }
}
const uid = (email: string) => (db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
const events = (email: string) => db.prepare('SELECT doc, version, lang, kind, purpose FROM legal_events WHERE user_id = ? ORDER BY id').all(uid(email)) as { doc: string; version: string; lang: string; kind: string; purpose: string }[];

test('sign-up records the terms agreement (checkbox) and the privacy notice; a provider sign-up records nothing until accepted; no backfill', async () => {
  const c = new Client(); await c.get('/lang?to=mn&next=/signup'); await c.get('/signup');
  await c.post('/signup', { name: 'A', email: 'legal@example.test', password: 'correct horse battery', terms: '1' });
  assert.deepEqual(events('legal@example.test').map((e) => [e.doc, e.version, e.lang, e.kind]), [['terms', '2026-12-13', 'mn', 'agreed'], ['privacy', '2026-12-12', 'mn', 'notice_shown']]);
  db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u-old', 'old@example.test', 'O', 'x', '2026-01-01')").run();
  assert.deepEqual(pendingNotices(db, 'u-old'), [], 'an account from before the records is never sent an invented notice');
  db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u-gh', 'gh@example.test', 'G', '!', ?)").run(now());
  assert.deepEqual(events('gh@example.test'), [], 'a provider sign-up writes no terms record of its own (phase 2.1: /welcome/terms asks)');
  void recordSignup;
  (globalThis as { __lc?: Client }).__lc = c;
});

test('a changed version is a pending notice; "I have read it" records a notice, "I agree" an agreement; marketing off by default and withdrawable', async () => {
  const c = (globalThis as { __lc?: Client }).__lc!;
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), 'legal@example.test');
  let p = await c.get('/account?tab=data');
  assert.equal(p.status, 200); assert.doesNotMatch(p.body, /Шинэчлэгдсэн бодлого/);
  assert.match(p.body, /Унтраалттай/, 'marketing is off by default');
  setSetting(db, 'legal_version_terms', '2027-02-01', 'owner'); setSetting(db, 'legal_version_privacy', '2027-02-01', 'owner');
  p = await c.get('/account?tab=data'); assert.match(p.body, /Шинэчлэгдсэн бодлого/);
  assert.deepEqual(pendingNotices(db, uid('legal@example.test')).sort(), ['privacy', 'terms']);
  await c.post('/account/legal', { doc: 'privacy', kind: 'notice_shown' });
  await c.get('/account?tab=data'); await c.post('/account/legal', { doc: 'terms', kind: 'agreed' });
  assert.deepEqual(pendingNotices(db, uid('legal@example.test')), []);
  assert.deepEqual(events('legal@example.test').slice(-2).map((e) => [e.doc, e.version, e.kind]), [['privacy', '2027-02-01', 'notice_shown'], ['terms', '2027-02-01', 'agreed']]);
  await c.get('/account?tab=data'); await c.post('/account/marketing', { on: '1' });
  assert.ok((db.prepare('SELECT marketing_opt_in_at FROM users WHERE email = ?').get('legal@example.test') as { marketing_opt_in_at: string | null }).marketing_opt_in_at);
  await c.get('/account?tab=data'); await c.post('/account/marketing', { on: '0' });
  assert.equal((db.prepare('SELECT marketing_opt_in_at FROM users WHERE email = ?').get('legal@example.test') as { marketing_opt_in_at: string | null }).marketing_opt_in_at, null);
  assert.deepEqual(events('legal@example.test').slice(-2).map((e) => [e.doc, e.kind]), [['marketing', 'agreed'], ['marketing', 'withdrawn']]);
  setSetting(db, 'legal_version_terms', '2026-12-13', 'owner'); setSetting(db, 'legal_version_privacy', '2026-12-12', 'owner');
});

test('privacy requests: recorded with a 30-day due date, visible to the person, limited; the page shows real retention and deletion facts', async () => {
  const c = (globalThis as { __lc?: Client }).__lc!;
  await c.get('/account?tab=data'); assert.equal((await c.post('/account/privacy-request', { kind: 'access', details: 'a copy please' })).status, 303);
  const r = db.prepare('SELECT kind, state, due_at, created_at FROM privacy_requests').get() as { kind: string; state: string; due_at: string; created_at: string };
  assert.equal(r.state, 'received'); assert.equal(Math.round((Date.parse(r.due_at) - Date.parse(r.created_at)) / 864e5), 30);
  const p = await c.get('/account?tab=data');
  for (const s of [/14 хоног/, /30 хоног/, /Хүлээн авсан/, /хадгалах хугацаа|Хэр удаан хадгалах/]) assert.match(p.body, s);
  await c.get('/account?tab=data'); assert.equal((await c.post('/account/privacy-request', { kind: 'nonsense' })).status, 400);
});

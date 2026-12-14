// Owner admin and safety switches through the real HTTP app (phase 1.5 §6): AI feature switches, workspace AI limits, the
// failures dashboard, permission revocation, and the customer-facing AI availability labels. Two-step admin sign-in.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockProvider } from '@tengvori/ai';
import { totpAt } from '../auth.js';
import { openDb, setting, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { aiRuntime } from '../aiops.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-adm-'));
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>;
before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, workerToken: 'w'.repeat(43), ai: aiRuntime(db, new MockProvider(() => '{}')) });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, new Date().toISOString());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); if (/Max-Age=0/.test(sc)) this.jar.delete(p!.slice(0, i)); else this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
async function user(email: string) {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'U', email, password: 'correct horse battery', terms: '1' });
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(new Date().toISOString(), email); return c;
}
async function admin(email = 'owner@example.test') {
  const c = await user(email);
  const uid = (db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
  db.prepare('INSERT INTO platform_admins (user_id, granted_at) VALUES (?, ?)').run(uid, new Date().toISOString());
  const enrol = await c.get('/account?tab=security&enrol=1'); const secret = enrol.body.match(/name="secret" value="([A-Z2-7]{32})"/)![1]!;
  const step = Math.floor(Date.now() / 30_000);
  await c.post('/account/mfa/enable', { secret, code: totpAt(secret, step) });
  await c.get('/admin/stepup'); assert.equal((await c.post('/admin/stepup', { code: totpAt(secret, step + 1), next: '/admin' })).location, '/admin');
  return c;
}

test('admin: AI feature switches and workspace AI limits are saved, audited and shown; ordinary users cannot', async () => {
  const a = await admin();
  const ai = await a.get('/admin?s=ai');
  assert.match(ai.body, /AI features/); assert.match(ai.body, /Adaptive AI inspection/); assert.doesNotMatch(ai.body, /name="f_adaptive" value="1" checked/);
  assert.equal((await a.post('/admin/ai/features', { f_plan: '1', f_explain: '1' })).location, '/admin?s=ai');
  assert.deepEqual(['extract', 'plan', 'adaptive', 'review', 'explain'].map((f) => setting(db, `ai_feature_${f}`)), ['0', '1', '0', '0', '1']);
  assert.ok(db.prepare("SELECT 1 FROM audit WHERE action = 'ai.features'").get(), 'audited');
  const org = (db.prepare('SELECT org_id FROM memberships LIMIT 1').get() as { org_id: string }).org_id;
  await a.get('/admin?s=ai');
  assert.equal((await a.post('/admin/ai/workspace', { org, usd: '3.50' })).status, 303);
  assert.equal((db.prepare('SELECT ai_budget_micros n FROM org_settings WHERE org_id = ?').get(org) as { n: number }).n, 3_500_000);
  assert.equal((await a.post('/admin/ai/workspace', { org, usd: '-1' })).status, 400);
  assert.equal((await a.post('/admin/ai/workspace', { org: 'nope-nope', usd: '1' })).status, 404);
  const u = await user('plain@example.test');
  assert.ok([403, 404].includes((await u.post('/admin/ai/features', { f_adaptive: '1' })).status), 'not for ordinary users');
  assert.equal(setting(db, 'ai_feature_adaptive'), '0');
  await a.post('/admin/ai/features', {});
});

test('admin failures dashboard lists inspections that did not finish, with their reason', async () => {
  const a = await admin('owner2@example.test');
  const c = await user('fail@example.test');
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Fail' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  db.prepare("DELETE FROM approved_targets WHERE origin = ?").run(fx.origin);
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, new Date().toISOString());
  await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, {}); const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  // the permission is revoked after queueing: the worker refuses before any browser action
  db.prepare('UPDATE scope_grants SET revoked_at = ? WHERE project_id = ?').run(new Date().toISOString(), pid);
  await workOnce(db, { dataDir: dir, baseUrl: base }, 'w');
  const j = db.prepare('SELECT state, stop_reason FROM jobs WHERE id = ?').get(jid) as { state: string; stop_reason: string };
  assert.equal(j.state, 'failed'); assert.match(j.stop_reason, /revoked or expired/);
  assert.equal((await c.post(`/p/${pid}/start`, {})).status, 400, 'a revoked permission starts nothing new');
  const page = await a.get('/admin?s=jobs');
  assert.match(page.body, /Inspections that did not finish/); assert.ok(page.body.includes(jid)); assert.match(page.body, /permission was revoked or expired/);
});

test('customer-facing labels: no requirements means a website preview with no credit used; coverage and checks pages explain it', async () => {
  const c = await user('labels@example.test');
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Labels' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  const run = await c.get(`/p/${pid}/run`);
  assert.match(run.body, /website preview only and never an acceptance check\. No inspection credit is used/);
  assert.doesNotMatch(run.body, /Run AI-assisted inspection/, 'AI option hidden while AI is off');
  const cov = await c.get(`/p/${pid}/coverage`);
  assert.equal(cov.status, 200); assert.match(cov.body, /No approved requirements yet/);
  const chk = await c.get(`/p/${pid}/checks`);
  assert.equal(chk.status, 200); assert.match(chk.body, /Approve requirements first/);
});

// Customer-facing acceptance through the real HTTP app and in-process worker against the synthetic booking app
// (product completion phase 1 §7): repeat vs fresh retest, duplicate start, stopping before start gives the credit back,
// and the AI-assisted option is refused with its reason while switched off. Scripted model where AI is involved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockProvider } from '@tengvori/ai';
import { openDb, setSetting, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { aiRuntime, setAiFeatures } from '../aiops.js';
import { grantPilot } from '../billing.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-accept-'));
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>;
const mock = new MockProvider(() => '{}');
before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, workerToken: 'w'.repeat(43), ai: aiRuntime(db, mock) });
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
async function project(email: string) {
  const c = new Client(); await c.get('/signup');
  assert.equal((await c.post('/signup', { name: 'Buyer', email, password: 'correct horse battery', terms: '1' })).status, 303);
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(new Date().toISOString(), email);
  await c.get('/new'); const r = await c.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Clinic' });
  const pid = r.location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); assert.equal((await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' })).status, 303);
  const orgId = (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id;
  return { c, pid, orgId };
}
const jobOf = (id: string) => db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Record<string, string | number | null>;

test('repeat vs fresh: "Repeat these checks" reuses the exact plan without AI; "latest requirements" builds a new plan; one run at a time', async () => {
  const { c, pid } = await project('repeat@example.test');
  await c.get(`/p/${pid}/review`);
  const st = await c.post(`/p/${pid}/start`, {}); const a = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  assert.equal((await c.post(`/p/${pid}/start`, {})).status, 409, 'a second start while one runs is refused');
  assert.equal(await workOnce(db, { dataDir: dir, baseUrl: base }, 'w'), true);
  const page = await c.get(`/p/${pid}/i/${a}`);
  assert.match(page.body, /Repeat these checks/); assert.match(page.body, /Check again with latest requirements/);
  const rep = await c.post(`/p/${pid}/i/${a}/retest`, { kind: 'repeat' }); assert.equal(rep.status, 303);
  const r1 = rep.location!.match(/\/i\/([\w-]{16})/)![1]!;
  assert.equal(jobOf(r1).plan_id, jobOf(a).plan_id, 'the frozen plan itself'); assert.equal(jobOf(r1).repeat_of, a); assert.equal(jobOf(r1).mode, 'approved');
  await workOnce(db, { dataDir: dir, baseUrl: base }, 'w');
  const fr = await c.post(`/p/${pid}/i/${a}/retest`, { kind: 'fresh' }); const r2 = fr.location!.match(/\/i\/([\w-]{16})/)![1]!;
  assert.equal(jobOf(r2).repeat_of, null, 'fresh builds its plan from the latest approvals');
  await workOnce(db, { dataDir: dir, baseUrl: base }, 'w');
  const verdicts = (id: string) => JSON.stringify((JSON.parse(String(jobOf(id).report_json)) as { requirements: { id: string; status: string }[] }).requirements.map((x) => [x.id, x.status]));
  assert.equal(verdicts(r1), verdicts(a), 'the repeat gives the same verdicts on the unchanged site');
  assert.equal(mock.calls.length, 0, 'no AI call anywhere in these runs');
});

test('stopping an inspection before it starts gives its credit back; the stop is recorded', async () => {
  const { c, pid, orgId } = await project('stop@example.test');
  const ent = grantPilot(db, orgId, 'delivery', 'founder', { credits: 1 });
  // a paid plan only charges paid features; mark the plan as using one (an approved API check) to make the charge real
  db.prepare("UPDATE entitlements SET credits_used = 1 WHERE id = ?").run(ent);
  const job = 'j'.repeat(16); const plan = db.prepare('SELECT id FROM plans LIMIT 1').get() as { id: string } | undefined;
  const g = db.prepare('SELECT id, version FROM scope_grants WHERE project_id = ?').get(pid) as { id: string; version: number };
  const planId = plan?.id ?? (() => { db.prepare("INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('pl1', ?, ?, 1, '{}', 'd', ?)").run(orgId, pid, new Date().toISOString()); return 'pl1'; })();
  db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, entitlement_id, product_id, charge_kind) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, 'delivery', 'base')`).run(job, orgId, pid, planId, g.id, g.version, new Date().toISOString(), ent);
  await c.get(`/p/${pid}/i/${job}`);
  assert.equal((await c.post(`/p/${pid}/i/${job}/stop`, {})).status, 303);
  assert.equal(jobOf(job).state, 'cancelled');
  assert.equal((db.prepare('SELECT credits_used FROM entitlements WHERE id = ?').get(ent) as { credits_used: number }).credits_used, 0, 'credit back');
  assert.ok(db.prepare("SELECT 1 FROM entitlement_events WHERE kind = 'restored' AND entitlement_id = ?").get(ent));
});

test('the AI-assisted option: hidden and refused while switched off; offered once every precondition holds', async () => {
  const { c, pid, orgId } = await project('ai@example.test');
  const run = await c.get(`/p/${pid}/run`);
  assert.doesNotMatch(run.body, /Run AI-assisted inspection/, 'not offered while off');
  const r = await c.post(`/p/${pid}/start`, { mode: 'agent' });
  assert.equal(r.status, 409); assert.match(r.body, /AI-assisted inspection is not available: AI-assisted inspection is switched off/);
  setSetting(db, 'ai_enabled', '1', 'admin'); setAiFeatures(db, 'admin', { adaptive: true, plan: true });
  db.prepare('INSERT INTO org_settings (org_id, ai_consent_at) VALUES (?, ?) ON CONFLICT(org_id) DO UPDATE SET ai_consent_at = excluded.ai_consent_at').run(orgId, new Date().toISOString());
  grantPilot(db, orgId, 'delivery', 'founder', { credits: 1 });
  const on = await c.get(`/p/${pid}/run`);
  assert.match(on.body, /Run AI-assisted inspection/); assert.match(on.body, /never adds permissions, roles or requirements/);
  await c.get(`/lang?to=mn&next=%2F`); assert.match((await c.get(`/p/${pid}/run`)).body, /AI-тай шалгалт эхлүүлэх/, 'Mongolian too');
  setSetting(db, 'ai_enabled', '0', 'admin');
});

test('phase 2.7: the inspection page says how many included retests are used; beyond them it offers "as a new inspection" only when one is left', async () => {
  const { c, pid, orgId } = await project('retests@example.test');
  await c.get(`/p/${pid}/review`);
  const a = (await c.post(`/p/${pid}/start`, {})).location!.match(/\/i\/([\w-]{16})/)![1]!;
  assert.equal(await workOnce(db, { dataDir: dir, baseUrl: base }, 'w'), true);
  // the finished run becomes a purchased Delivery inspection (charging itself is covered by phase27-retests)
  const e = grantPilot(db, orgId, 'delivery', 'founder', { credits: 1 }); db.prepare('UPDATE entitlements SET credits_used = 1 WHERE id = ?').run(e);
  db.prepare("UPDATE jobs SET entitlement_id = ?, product_id = 'delivery', charge_kind = 'base' WHERE id = ?").run(e, a);
  const page = () => c.get(`/p/${pid}/i/${a}`).then((r) => r.body);
  assert.match(await page(), /Included retests used for this inspection: 0 of 2\./);
  const j = jobOf(a);
  for (let i = 0; i < 2; i++) db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, retest_of, state, created_at, finished_at, entitlement_id, product_id, charge_kind, mode) VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, 'delivery', 'retest', 'approved')`)
    .run(`r${i}`.padEnd(16, 'x'), orgId, pid, j.plan_id as string, j.grant_id as string, j.grant_version as number, a, new Date().toISOString(), new Date().toISOString(), e);
  const none = await page();
  assert.match(none, /The 2 included retests for this inspection are used and no inspection is left/);
  assert.doesNotMatch(none, /\/retest"/, 'no retest button when nothing is left to use');
  grantPilot(db, orgId, 'delivery', 'founder', { credits: 1 });
  const one = await page();
  assert.match(one, /Running it again uses one of your 1 remaining inspection\(s\)\./);
  assert.match(one, /Repeat these checks as a new inspection/); assert.match(one, /name="use" value="inspection"/);
});

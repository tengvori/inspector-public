// Developer handover and signed-in inspection through the real HTTP app: link → developer adds test accounts (no
// account needed) → buyer confirms signed-in checks → inspection finds the seeded role defect. Secrets are encrypted,
// never shown, never in the report; revocation removes them; ineligible targets never get signed-in checks.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { Vault } from '../vault.js';
// @ts-expect-error plain ESM fixture
import { startFixture, ACCOUNTS } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-ho-'));
const vault = Vault.random();
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void>; stats(): Record<string, number> }, fx2: typeof fx, app: ReturnType<typeof createApp>;
const PATIENT = (ACCOUNTS as { email: string; password: string; role: string; mfa?: boolean }[]).find((a) => a.role === 'patient')!;
const STAFF = (ACCOUNTS as { email: string; password: string; role: string; mfa?: boolean }[]).find((a) => a.role === 'staff' && !a.mfa)!;

before(async () => {
  fx = await startFixture({ version: 1 }); fx2 = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'synthetic', ?), (?, 'pilot', ?)").run(fx.origin, new Date().toISOString(), fx2.origin, new Date().toISOString());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); await fx2.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
async function project(email: string, origin: string) {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Buyer', email, password: 'correct horse battery', terms: '1' });
  await c.get('/new'); const r = await c.post('/new', { url: origin + '/', purpose: 'accept', name: 'Clinic app' }); const pid = r.location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  return { c, pid };
}
const DEV_FORM = (origin: string) => ({ env: 'production', version: '1.0-rc', att_dedicated: '1', att_data: '1', att_allowed: '1',
  role_1: 'Patient', login_1: `${origin}/login`, user_1: PATIENT.email, pass_1: PATIENT.password, allow_1: '/account', deny_1: '/admin',
  role_2: 'Staff', login_2: '/login', user_2: STAFF.email, pass_2: STAFF.password, allow_2: '/admin', deny_2: '' });

test('handover: developer adds test accounts by link; signed-in inspection finds the role defect; secrets never shown', async () => {
  const { c, pid } = await project('ho@example.test', fx.origin);
  await c.get(`/p/${pid}/access`);
  const made = await c.post(`/p/${pid}/access/handover`, { dev_email: '' });
  const token = made.body.match(/\/h\/([\w-]{43})/)![1]!;
  // the developer has no account
  const dev = new Client();
  const form = await dev.get(`/h/${token}`); assert.equal(form.status, 200); assert.match(form.body, /Add test access for Clinic app/);
  assert.equal((await dev.post(`/h/${token}`, { ...DEV_FORM(fx.origin), att_allowed: '' })).status, 400, 'all statements are required');
  await dev.get(`/h/${token}`);
  assert.equal((await dev.post(`/h/${token}`, { ...DEV_FORM(fx.origin), allow_1: 'https://evil.example/x' })).status, 400, 'pages must be on the inspected site');
  await dev.get(`/h/${token}`);
  const sent = await dev.post(`/h/${token}`, DEV_FORM(fx.origin)); assert.equal(sent.status, 200); assert.match(sent.body, /2 test account\(s\) were saved/);
  // stored encrypted; never shown to the buyer
  const raw = JSON.stringify(db.prepare('SELECT * FROM test_identities').all(), (_k, v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v));
  assert.ok(!raw.includes(PATIENT.password) && !raw.includes(PATIENT.email), 'no plaintext secret in the database');
  const access = await c.get(`/p/${pid}/access`);
  assert.match(access.body, /Test accounts \(2\)/); assert.ok(!access.body.includes(PATIENT.password) && !access.body.includes(PATIENT.email));
  // permission for signed-in checks, then the plan includes them
  await c.get(`/p/${pid}/permission/signed-in`);
  assert.equal((await c.post(`/p/${pid}/permission/signed-in`, { owner: '1', scope: '1' })).status, 303);
  const review = await c.get(`/p/${pid}/review`);
  assert.match(review.body, /Sign in as <strong>Patient<\/strong>, open 1 page\(s\) meant for this role, and confirm 1 page\(s\) for other roles are refused/);
  assert.match(review.body, /requests that would change data are blocked/);
  const st = await c.post(`/p/${pid}/start`, {}); const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  await workOnce(db, { dataDir: dir, baseUrl: base, vault }, 'w');
  const rep = await c.get(`/p/${pid}/i/${jid}/report`);
  assert.match(rep.body, /A Patient account can open \/admin/);
  assert.match(rep.body, /Signed-in features/);
  assert.match(rep.body, /synthetic test environment/);
  assert.doesNotMatch(rep.body, /Failed to fetch/, 'a request the inspection blocked is not reported as a site error');
  assert.match(rep.body, /request\(s\) that would have changed data were stopped/);
  assert.match(rep.body, /Some images have no text description for screen readers \(\d pages\)/, 'grouped findings count distinct pages');
  assert.ok(!rep.body.includes(PATIENT.password) && !rep.body.includes(STAFF.password) && !rep.body.includes(PATIENT.email), 'no secret in the report');
  const mn = await c.get(`/p/${pid}/i/${jid}/report?lang=mn`);
  assert.match(mn.body, /Patient бүртгэл \/admin хуудсыг нээж чадаж байна/); assert.match(mn.body, /Хүлээн авахаас өмнө засвар шаардлагатай/);
  const txt = await c.get(`/p/${pid}/i/${jid}/actions.txt`);
  assert.match(txt.body, /Steps to see it:\n\s+1\) Sign in as the Patient test account on \/login\n\s+2\) Open \/admin/);
  assert.equal(fx.stats().deleteAll, 0);
  // revoking removes the secret; the next plan has no signed-in part for that role
  const iid = (db.prepare("SELECT id FROM test_identities WHERE role = 'Patient' AND revoked_at IS NULL").get() as { id: string }).id;
  await c.get(`/p/${pid}/access`); await c.post(`/p/${pid}/access/i/${iid}/revoke`, {});
  assert.equal((db.prepare('SELECT secret_enc FROM test_identities WHERE id = ?').get(iid) as { secret_enc: unknown }).secret_enc, null);
  assert.doesNotMatch((await c.get(`/p/${pid}/review`)).body, /Sign in as <strong>Patient/);
  // a cancelled or unknown link does not work
  await c.get(`/p/${pid}/access`);
  const hid = (db.prepare('SELECT id FROM handovers WHERE project_id = ?').get(pid) as { id: string }).id;
  await c.post(`/p/${pid}/access/handover/${hid}/revoke`, {});
  assert.equal((await dev.get(`/h/${token}`)).status, 404);
  assert.equal((await dev.get(`/h/${'x'.repeat(43)}`)).status, 404);
});

test('gate: on a pilot target (not yet eligible) test access can be collected but no signed-in checks run', async () => {
  const { c, pid } = await project('pilot@example.test', fx2.origin);
  await c.get(`/p/${pid}/access`);
  assert.match((await c.get(`/p/${pid}/access`)).body, /open after our security review/);
  await c.get(`/p/${pid}/access/add`);
  assert.equal((await c.post(`/p/${pid}/access/add`, DEV_FORM(fx2.origin))).status, 303);
  await c.get(`/p/${pid}/permission/signed-in`); await c.post(`/p/${pid}/permission/signed-in`, { owner: '1', scope: '1' });
  const review = await c.get(`/p/${pid}/review`);
  assert.doesNotMatch(review.body, /Sign in as/);
  const st = await c.post(`/p/${pid}/start`, {}); const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  const plan = JSON.parse((db.prepare('SELECT pl.plan_json FROM jobs j JOIN plans pl ON pl.id = j.plan_id WHERE j.id = ?').get(jid) as { plan_json: string }).plan_json) as { access?: unknown[] };
  assert.equal(plan.access, undefined, 'no signed-in part in the plan');
});

test('demo: one click creates a synthetic project with permission and test accounts; a second click reuses it', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Demo', email: 'demo@example.test', password: 'correct horse battery', terms: '1' });
  const home = await c.get('/'); assert.match(home.body, /Try the demo app/);
  const r = await c.post('/demo', {}); assert.equal(r.status, 303);
  const review = await c.get(r.location!);
  assert.match(review.body, /Sign in as <strong>Patient<\/strong>/); assert.match(review.body, /Sign in as <strong>Clinic staff<\/strong>/);
  await c.get('/'); assert.equal((await c.post('/demo', {})).location, r.location, 'the same demo project');
  assert.match((await c.get('/')).body, /Built-in synthetic app/);
});

test('test-environment controls: the buyer approves an exact operation, the developer confirms isolation, only then it joins the grant; revoke removes it', async () => {
  const { validatePlan } = await import('@tengvori/core');
  const { c, pid } = await project('ctl@example.test', fx.origin);
  await c.get(`/p/${pid}/access`);
  const token = (await c.post(`/p/${pid}/access/handover`, { dev_email: '' })).body.match(/\/h\/([\w-]{43})/)![1]!;
  const dev = new Client(); await dev.get(`/h/${token}`);
  assert.equal((await dev.post(`/h/${token}`, { ...DEV_FORM(fx.origin), env: 'staging' })).status, 200);
  assert.match((await c.get(`/p/${pid}/controls`)).body, /First give permission for signed-in checks/);
  await c.get(`/p/${pid}/permission/signed-in`); await c.post(`/p/${pid}/permission/signed-in`, { owner: '1', scope: '1' });
  const form = { kind: 'order', operation: 'places a test-mode booking', role: 'Patient', route: '/book', control_role: 'button', control_name: 'Confirm booking',
    method: 'POST', request_path: '/book', side_effects: 'one booking in the test clinic', namespace: 'Tengvori Test', max_count: '1', days: '14', approve: '1' };
  await c.get(`/p/${pid}/controls`);
  assert.equal((await c.post(`/p/${pid}/controls`, { ...form, approve: '' })).status, 400, 'the buyer must approve it');
  assert.equal((await c.post(`/p/${pid}/controls`, { ...form, method: 'GET' })).status, 400, 'only data-changing requests are controls');
  assert.equal((await c.post(`/p/${pid}/controls`, { ...form, max_count: '9' })).status, 400);
  assert.equal((await c.post(`/p/${pid}/controls`, { ...form, role: 'Nobody' })).status, 400);
  assert.equal((await c.post(`/p/${pid}/controls`, form)).status, 303);
  assert.match((await c.get(`/p/${pid}/controls`)).body, /waiting for the developer/);
  const latest = () => JSON.parse((db.prepare('SELECT grant_json FROM scope_grants WHERE project_id = ? ORDER BY created_at DESC, version DESC LIMIT 1').get(pid) as { grant_json: string }).grant_json);
  const plan = { schema: 'tengvori.plan/1', projectId: pid, revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
    requirements: [{ id: 'R1', statement: 'Booking works', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }],
    access: [{ role: 'Patient', loginPath: '/login', allowed: [], denied: [], crawl: false }],
    cases: [{ id: 'B1', requirementIds: ['R1'], title: 'book', role: 'Patient', steps: [{ op: 'navigate', path: '/book' }, { op: 'click', target: { role: 'button', name: 'Confirm booking' } }], assertions: [{ kind: 'textPresent', text: 'Booked' }] }] } as never;
  // "Confirm booking" is not a destructive label, so use a label the policy refuses to prove the grant is what allows it
  const order = JSON.parse(JSON.stringify(plan)); order.cases[0].steps[1].target.name = 'Place order (test mode)';
  assert.throws(() => validatePlan(order, latest()), /could pay/, 'not usable before the developer confirms');
  // the developer confirms through the handover link
  assert.match((await dev.get(`/h/${token}`)).body, /wait for your confirmation/);
  await c.get(`/p/${pid}/controls`); await c.post(`/p/${pid}/controls`, { ...form, control_name: 'Place order (test mode)' });
  const page = await dev.get(`/h/${token}/controls`); assert.match(page.body, /Place order \(test mode\)/);
  const cid = (db.prepare(`SELECT id FROM control_grants WHERE project_id = ? AND control_json LIKE '%Place order%'`).get(pid) as { id: string }).id;
  assert.equal((await dev.post(`/h/${token}/controls/${cid}`, { statement: 'separate database' })).status, 400, 'the isolation box must be ticked');
  assert.equal((await dev.post(`/h/${token}/controls/${cid}`, { statement: 'Separate database, Mailtrap for email', isolated: '1' })).status, 303);
  const g = latest();
  assert.equal(g.controls.length, 1); assert.equal(g.controls[0].isolation.by, 'developer');
  validatePlan(order, g);
  assert.throws(() => validatePlan({ ...order, cases: [{ ...order.cases[0], role: undefined }], access: [] }, g), /could pay|test role/, 'not for another role');
  // a pilot target (outside the early-access execution limit) cannot have controls
  const other = await project('ctl2@example.test', fx2.origin);
  assert.match((await other.c.get(`/p/${other.pid}/controls`)).body, /only for approved test environments/);
  assert.equal((await other.c.post(`/p/${other.pid}/controls`, form)).status, 403);
  // revoke: a new grant version without it
  await c.get(`/p/${pid}/controls`); assert.equal((await c.post(`/p/${pid}/controls/${cid}/revoke`, {})).status, 303);
  assert.equal(latest().controls.length, 0);
  assert.throws(() => validatePlan(order, latest()), /could pay/);
  const acts = (db.prepare(`SELECT action FROM audit WHERE action LIKE 'control.%'`).all() as { action: string }[]).map((x) => x.action);
  for (const a of ['control.approved', 'control.confirmed', 'control.revoked']) assert.ok(acts.includes(a), a);
});

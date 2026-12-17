// Phase 1.6 boundary and fairness tests: every enforced plan limit at its edge, the paid rule for requirement checks,
// the minimum coverage gate, free recovery after a stop on our side, refund visibility and evidence storage.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, setSetting, finishJob, leaseJob, newId, now, type Db } from '../db.js';
import { createApp, startJob } from '../app.js';
import { applyEvent, chargeFor, grantPilot } from '../billing.js';
import { purgeRetention } from '../retention.js';
import { Vault } from '../vault.js';
import { reviewRepo } from '@tengvori/worker/dist/source.js';
import { compileTemplate, minutesPerInspection, passiveGrant, product, websiteCheckPlan, type Requirement } from '@tengvori/core';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const O = 'https://shop.example.com';
function fresh(): Db {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01')").run();
  db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u1', 'a@example.test', 'A', 'x', '2026-01-01')").run();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'Shop', 'https://shop.example.com/', ?, 'accept', '2026-01-01')").run(O);
  setSetting(db, 'billing_products', JSON.stringify({ prod_delivery: 'delivery' }), 'test');
  return db;
}
const P = { id: 'p1', org_id: 'o1', origin: O };
const grant = passiveGrant('G1', O, 30, { maxSteps: 60 });
const req: Requirement = { id: 'R-aaaaaa', statement: 'The Mug must cost $12.00 on its product page.', importance: 'important', source: { kind: 'document' }, method: 'browser' };
const withCheck = (db: Db) => db.prepare(`INSERT INTO template_checks (id, project_id, org_id, requirement_id, template, values_json, case_json, state, created_by, created_at) VALUES (?, 'p1', 'o1', ?, 'expected_value', '{}', ?, 'approved', 'u1', ?)`)
  .run(newId(), req.id, JSON.stringify(compileTemplate('expected_value', { path: '/item/1', text: '$12.00' }, 'T1', req.id, {})), now());

test('browser time per inspection comes from the catalog (no hidden cap); a monthly plan shares its time across its runs', () => {
  assert.deepEqual(['website_check', 'delivery', 'contract', 'monitoring'].map((id) => minutesPerInspection(product(id as never))), [5, 30, 60, 30]);
});

test('requirement checks are paid, also on public pages: without a credit they are refused at charge time; with one they are charged', () => {
  const db = fresh(); withCheck(db);
  const plan = { ...websiteCheckPlan('p1', 1), requirements: [req], cases: [compileTemplate('expected_value', { path: '/item/1', text: '$12.00' }, 'T1', req.id, {})] };
  assert.throws(() => chargeFor(db, 'o1', O, plan as never, null, 'p1'), /inspection credit or a plan/);
  assert.deepEqual(chargeFor(db, 'o1', O, websiteCheckPlan('p1', 1), null, 'p1'), { productId: 'website_check', entitlementId: null, kind: 'free' }, 'the generic preview stays free');
  const e = grantPilot(db, 'o1', 'contract', 'founder', { credits: 1 });
  assert.equal(chargeFor(db, 'o1', O, plan as never, null, 'p1').entitlementId, e);
});

test('concurrent inspections follow the plan: one at a time on the free plan, two on a paid plan', () => {
  const db = fresh();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p2', 'o1', 'B', 'https://b.example.com/', 'https://b.example.com', 'accept', '2026-01-01')").run();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p3', 'o1', 'C', 'https://c.example.com/', 'https://c.example.com', 'accept', '2026-01-01')").run();
  startJob(db, P, grant, 'u1', null, []);
  assert.throws(() => startJob(db, { id: 'p2', org_id: 'o1', origin: 'https://b.example.com' }, passiveGrant('G2', 'https://b.example.com', 30), 'u1', null, []), /one at a time/);
  grantPilot(db, 'o1', 'delivery', 'founder', { credits: 3 });
  startJob(db, { id: 'p2', org_id: 'o1', origin: 'https://b.example.com' }, passiveGrant('G2', 'https://b.example.com', 30), 'u1', null, []);
  assert.throws(() => startJob(db, { id: 'p3', org_id: 'o1', origin: 'https://c.example.com' }, passiveGrant('G3', 'https://c.example.com', 30), 'u1', null, []), /Two inspections/);
});

test('a stop on our side gives a free recovery run (once per stop) that never uses the included retests', () => {
  const db = fresh(); withCheck(db); const e = grantPilot(db, 'o1', 'delivery', 'founder', { credits: 1 });
  const used = () => (db.prepare('SELECT credits_used FROM entitlements WHERE id = ?').get(e) as { credits_used: number }).credits_used;
  const a = startJob(db, P, grant, 'u1', null, [req]); leaseJob(db, 'w'); finishJob(db, a, 'w', 'partial', 'time budget exhausted', { checksRun: 3 });
  assert.equal(used(), 1, 'work was delivered: the credit stays');
  const kind = (id: string) => (db.prepare('SELECT entitlement_id e, charge_kind k FROM jobs WHERE id = ?').get(id) as { e: string; k: string });
  // phase 2.7: one free recovery per stop on our side (the stopped run is the latest of its chain), then the 2 included retests
  const kinds: string[] = [];
  for (let i = 0; i < 3; i++) { const r = startJob(db, P, grant, 'u1', a, [req]); assert.equal(kind(r).e, e); kinds.push(kind(r).k); leaseJob(db, 'w'); finishJob(db, r, 'w', 'completed', 'completed', { checksRun: 3 }); }
  assert.deepEqual(kinds, ['recovery', 'retest', 'retest']);
  assert.throws(() => startJob(db, P, grant, 'u1', a, [req]), /included retests/);
  assert.equal(used(), 1, 'a recovery and two retests after our stop: still one credit');
});

test('included retests stop at the allowance when the inspection finished normally', () => {
  const db = fresh(); withCheck(db); grantPilot(db, 'o1', 'delivery', 'founder', { credits: 1 });
  const a = startJob(db, P, grant, 'u1', null, [req]); leaseJob(db, 'w'); finishJob(db, a, 'w', 'completed', 'completed', { checksRun: 3 });
  for (let i = 0; i < 2; i++) { const r = startJob(db, P, grant, 'u1', a, [req]); leaseJob(db, 'w'); finishJob(db, r, 'w', 'completed', 'completed', { checksRun: 3 }); }
  assert.throws(() => startJob(db, P, grant, 'u1', a, [req]), /2 included retests of this inspection are used/, 'the third retest is refused without the buyer choosing it');
  assert.throws(() => startJob(db, P, grant, 'u1', a, [req], undefined, { useInspection: true }), /inspection credit/, 'as a new inspection it needs a new credit');
});

test('a refund through the provider is recorded as a refund the customer can see', () => {
  const db = fresh();
  applyEvent(db, { type: 'order.paid', data: { id: 'ord9', product_id: 'prod_delivery', customer_id: 'cus9', metadata: { org_id: 'o1' } } });
  applyEvent(db, { type: 'order.refunded', data: { id: 'ord9', product_id: 'prod_delivery', customer_id: 'cus9', metadata: { org_id: 'o1' } } });
  const ev = db.prepare("SELECT kind, detail FROM entitlement_events WHERE kind = 'refunded'").get() as { kind: string; detail: string };
  assert.match(ev.detail, /credit was withdrawn/);
});

test('evidence storage: over the plan quota the oldest inspections lose their evidence first', () => {
  const db = fresh(); const dir = mkdtempSync(join(tmpdir(), 'tv-ev-'));
  try {
    db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES ('x', 'o1', 'p1', 1, '{}', 'd', ?)`).run(now());
    const ids = [0, 1, 2].map((i) => { const id = newId(); db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, finished_at) VALUES (?, 'o1', 'p1', 'x', 'g', 1, 'completed', ?, ?)`).run(id, now(), new Date(Date.now() - (3 - i) * 3600e3).toISOString()); return id; });
    for (const id of ids) { mkdirSync(join(dir, 'evidence', id), { recursive: true }); writeFileSync(join(dir, 'evidence', id, 'a.jpg'), Buffer.alloc(10 * 1024 * 1024)); }   // 10 MB each, free quota 25 MB
    purgeRetention(db, { dataDir: dir } as never);
    assert.deepEqual(ids.map((id) => existsSync(join(dir, 'evidence', id))), [false, true, true], 'the oldest went first; 20 MB kept within 25 MB');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('source review stops at the plan file count and repository size, and says so', async () => {
  const files = Array.from({ length: 30 }, (_, i) => ({ path: `src/f${i}.js`, type: 'blob', size: 100_000, sha: String(i).padStart(40, '0') }));
  const fetch = async (url: string) => new Response(JSON.stringify(url.includes('/git/trees/') ? { truncated: false, tree: files } : { content: '', encoding: 'base64', size: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
  const o = await reviewRepo({ token: 't', apiBase: 'https://api.github.test', fetch } as never, 'acme', 'x', 'a'.repeat(40), { files: 25, mb: 1 });
  assert.equal(o.files, 10, '1 MB of 100 kB files'); assert.equal(o.truncated, true); assert.match(o.limitNote ?? '', /10 of 30 files reviewed/);
});

// HTTP: the free preview holds requirement checks back; the minimum coverage gate; the document allowance
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>; const dir = mkdtempSync(join(tmpdir(), 'tv-p16-'));
before(async () => {
  fx = await startFixture({ version: 1 }); db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault: Vault.random() });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, now());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string | string[]>) { const body = new URLSearchParams({ _csrf: this.csrf }); for (const [k, v] of Object.entries(f)) for (const x of [v].flat()) body.append(k, x); const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
  async upload(path: string, name: string, text: string) { const fd = new FormData(); fd.append('_csrf', this.csrf); fd.append('file', new Blob([text]), name); const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck() }, body: fd, redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
async function setup(email: string, lines: string[], checks: number) {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'B', email, password: 'correct horse battery', terms: '1' });
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), email);
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  const org = (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id;
  await c.get(`/p/${pid}/requirements`); const up = await c.upload(`/p/${pid}/requirements/upload`, 'sow.md', `# SOW\n${lines.map((l) => `- ${l}`).join('\n')}\n`);
  const did = up.location!.split('/')[4]!; const rv = await c.get(`/p/${pid}/d/${did}`);
  await c.post(`/p/${pid}/d/${did}/approve`, { inc: [...rv.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})"/g)].map((m) => m[1]!) });
  const opts = [...(await c.get(`/p/${pid}/checks`)).body.matchAll(/<option value="(R-[0-9a-f]{6})">/g)].map((m) => m[1]!);
  for (const o of opts.slice(0, checks)) { await c.get(`/p/${pid}/checks`); await c.post(`/p/${pid}/checks`, { requirement: o, template: 'page_available', v_path: '/' }); }
  for (const id of [...(await c.get(`/p/${pid}/checks`)).body.matchAll(/\/checks\/([\w-]{16})\/approve/g)].map((m) => m[1]!)) { await c.get(`/p/${pid}/checks`); await c.post(`/p/${pid}/checks/${id}/approve`, {}); }
  return { c, pid, org, did };
}
const LINES = (n: number) => Array.from({ length: n }, (_, i) => `The page number ${i + 1} must open without errors.`);

test('HTTP: without a paid plan, ready requirement checks are held back and the run is a free preview', async () => {
  const { c, pid } = await setup('free16@example.test', LINES(2), 2);
  const run = await c.get(`/p/${pid}/run`); assert.match(run.body, /requirement check\(s\) are ready, and checking your requirements is part of the paid inspections/);
  await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, {}); assert.equal(st.status, 303);
  const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  const j = db.prepare('SELECT entitlement_id, plan_id FROM jobs WHERE id = ?').get(jid) as { entitlement_id: string | null; plan_id: string };
  assert.equal(j.entitlement_id, null);
  assert.equal(((JSON.parse((db.prepare('SELECT plan_json FROM plans WHERE id = ?').get(j.plan_id) as { plan_json: string }).plan_json) as { cases?: unknown[] }).cases ?? []).length, 0, 'no requirement check runs in the free preview');
  db.prepare("UPDATE jobs SET state = 'cancelled' WHERE id = ?").run(jid);
});

test('HTTP: below the minimum coverage a paid inspection does not start; at the threshold it does (with confirmation)', async () => {
  const { c, pid, org } = await setup('min16@example.test', LINES(5), 1);   // 1 of 5 = 20% < 25%
  grantPilot(db, org, 'contract', 'founder', { credits: 2 });
  assert.match((await c.get(`/p/${pid}/run`)).body, /Only 20% of the requirements a tool can check have a ready check/);
  await c.get(`/p/${pid}/review`); assert.equal((await c.post(`/p/${pid}/start`, { ack: '1' })).status, 409);
  setSetting(db, 'billing_min_coverage_pct', '20', 'founder');
  await c.get(`/p/${pid}/review`); assert.equal((await c.post(`/p/${pid}/start`, {})).status, 409, 'partial coverage still needs confirmation');
  const terms = ((await c.get(`/p/${pid}/run`)).body.match(/name="terms" value="([^"]+)"/) ?? [])[1] ?? '';   // the confirmed terms (run 4 P0)
  assert.equal((await c.post(`/p/${pid}/start`, { ack: '1', terms })).status, 303);
  setSetting(db, 'billing_min_coverage_pct', '25', 'founder');
});

test('HTTP: the contract document allowance: one document without a paid plan, then a clear refusal', async () => {
  const { c, pid } = await setup('docs16@example.test', LINES(1), 0);
  await c.get(`/p/${pid}/requirements`); const r = await c.upload(`/p/${pid}/requirements/upload`, 'second.md', '# Two\n- The second page must open.\n');
  assert.equal(r.status, 400); assert.match(r.body, /up to 1 contract document/);
  await c.get(`/p/${pid}/requirements`); assert.equal((await c.post(`/p/${pid}/requirements/describe`, { text: 'Customers can book online.' })).status, 303, 'the buyer\'s own typed list is not a contract document');
});

test('HTTP: a new contract version whose definition changed sends the carried checks back for approval; unchanged ones stay approved', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'B', email: 'defs16@example.test', password: 'correct horse battery', terms: '1' });
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), 'defs16@example.test');
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  grantPilot(db, (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id, 'contract', 'founder', { credits: 1 });
  const doc = (limit: string) => `# SOW\n"Premium customer" means a customer who spent more than ${limit}.\n- A Premium customer must see the members page.\n- The home page must open without errors.\n`;
  const approveDoc = async (text: string, replaces?: string) => {
    await c.get(`/p/${pid}/requirements`); const up = await c.upload(`/p/${pid}/requirements/upload`, 'sow.md', text); const did = up.location!.split('/')[4]!;
    const rv = await c.get(`/p/${pid}/d/${did}`);
    assert.match(rv.body, /Every sentence of the document/); assert.match(rv.body, /depends on<\/span>|depends on: premium customer/);
    await c.post(`/p/${pid}/d/${did}/approve`, { inc: [...rv.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})" checked/g)].map((m) => m[1]!), ...(replaces ? { replaces } : {}) }); return did;
  };
  const v1 = await approveDoc(doc('$500'));
  for (const o of [...(await c.get(`/p/${pid}/checks`)).body.matchAll(/<option value="(R-[0-9a-f]{6})">/g)].map((m) => m[1]!)) { await c.get(`/p/${pid}/checks`); await c.post(`/p/${pid}/checks`, { requirement: o, template: 'page_available', v_path: '/' }); }
  for (const id of [...(await c.get(`/p/${pid}/checks`)).body.matchAll(/\/checks\/([\w-]{16})\/approve/g)].map((m) => m[1]!)) { await c.get(`/p/${pid}/checks`); await c.post(`/p/${pid}/checks/${id}/approve`, {}); }
  await approveDoc(doc('$1000'), v1);
  const carried = db.prepare(`SELECT state, created_via FROM template_checks WHERE project_id = ? AND created_via LIKE 'carried%' ORDER BY created_via`).all(pid) as { state: string; created_via: string }[];
  assert.deepEqual(carried.map((x) => x.state).sort(), ['approved', 'proposed'], 'the home-page check is carried as approved; the Premium check waits for the buyer');
  assert.ok(carried.some((x) => /the definition of "premium customer" changed/.test(x.created_via)));
});

test('HTTP (phase 4.1): a price changed in an annex while the main wording did not: the carried check goes back for approval; the page shows the revision and the questions', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'B', email: 'annex41@example.test', password: 'correct horse battery', terms: '1' });
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), 'annex41@example.test');
  db.prepare("DELETE FROM login_failures WHERE key LIKE 'signup:%'").run();
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  grantPilot(db, (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id, 'contract', 'founder', { credits: 1 });
  const doc = (price: string) => `# SOW\n## 3 Checkout\n- The shop must charge each product at the price listed in Annex B.\n- The home page must open without errors.\n- The checkout must be fast.\n## Annex B — Price list\n| Product | Price |\n|---|---|\n| Mug | ${price} |\n`;
  const upload = async (text: string) => { await c.get(`/p/${pid}/requirements`); const up = await c.upload(`/p/${pid}/requirements/upload`, 'sow.md', text); return up.location!.split('/')[4]!; };
  const approve = async (did: string, replaces?: string) => { const rv = await c.get(`/p/${pid}/d/${did}`); await c.post(`/p/${pid}/d/${did}/approve`, { inc: [...rv.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})" checked/g)].map((m) => m[1]!), ...(replaces ? { replaces } : {}) }); return rv.body; };
  const v1 = await upload(doc('$12.00'));
  const page1 = await approve(v1);
  assert.match(page1, /Questions before you approve/); assert.match(page1, /what counts as &quot;fast&quot;|what counts as "fast"/);
  for (const o of [...(await c.get(`/p/${pid}/checks`)).body.matchAll(/<option value="(R-[0-9a-f]{6})">/g)].map((m) => m[1]!)) { await c.get(`/p/${pid}/checks`); await c.post(`/p/${pid}/checks`, { requirement: o, template: 'page_available', v_path: '/' }); }
  for (const id of [...(await c.get(`/p/${pid}/checks`)).body.matchAll(/\/checks\/([\w-]{16})\/approve/g)].map((m) => m[1]!)) { await c.get(`/p/${pid}/checks`); await c.post(`/p/${pid}/checks/${id}/approve`, {}); }
  const v2 = await upload(doc('$15.00'));
  const page2 = await approve(v2, v1);
  assert.match(page2, /Compared with sow\.md/); assert.match(page2, /Needs approval again/); assert.match(page2, /\(B changed\)/);
  const carried = db.prepare(`SELECT state, created_via FROM template_checks WHERE project_id = ? AND created_via LIKE 'carried%'`).all(pid) as { state: string; created_via: string }[];
  assert.ok(carried.some((x) => x.state === 'proposed' && /B changed/.test(x.created_via)), 'the Annex B check waits for the buyer');
  assert.ok(carried.some((x) => x.state === 'approved'), 'checks of requirements that depend on nothing that changed stay approved');
  // phase 4.6: the coverage page carries the obligation register: exact funnel, one state per requirement, the undecided sentence
  const cov = (await c.get(`/p/${pid}/coverage`)).body;
  assert.match(cov, /From the contract to proof/);
  const tiles = [...cov.matchAll(/<span>(Found in your documents|Approved|With a check that can run|Attempted|Verified)<\/span><b>(\d+)<\/b>/g)].slice(0, 5).map((m) => [m[1], Number(m[2])]);
  assert.deepEqual(tiles.map((t) => t[0]), ['Found in your documents', 'Approved', 'With a check that can run', 'Attempted', 'Verified']);
  assert.equal(tiles[4]![1], 0, 'nothing is verified before an inspection ran');
  assert.match(cov, /State, reason and next action/); assert.match(cov, /Run an inspection|Prepare and approve a check/);
  assert.match(cov, /more from your documents: not approved \(\d+ left out, \d+ undecided\)/);
});

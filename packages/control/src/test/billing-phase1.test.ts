// Billing and entitlements in the job pipeline (product completion phase 1 §5), deterministic, mocked payment provider.
// A purchased inspection's AI allowance is not cut by the workspace's free-use budget (the platform cap still holds);
// an unused credit is given back once when no check ran; a second start of a running project is refused and never
// charged; the payment provider's customer portal opens from verified purchase data (mock provider, never live).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { openDb, setSetting, finishJob, leaseJob, newId, now, type Db } from '../db.js';
import '../app.js';
import { startJob } from '../app.js';
import { applyEvent, grantPilot, portalUrl, restoreUnusedCredit, type PolarApi } from '../billing.js';
import { SqliteUsageStore, paidAllowance } from '../aiops.js';
import { aiAllowanceMicros, passiveGrant, product, type Requirement } from '@tengvori/core';

const O = 'https://shop.example.com';
function fresh(): Db {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01')").run();
  db.prepare("INSERT INTO org_settings (org_id, ai_consent_at) VALUES ('o1', '2026-01-01')").run();   // AI consent (phase 2 gateway rule)
  db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u1', 'a@example.test', 'A', 'x', '2026-01-01')").run();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'Shop', 'https://shop.example.com/', ?, 'accept', '2026-01-01')").run(O);
  setSetting(db, 'billing_products', JSON.stringify({ prod_delivery: 'delivery', prod_monitor: 'monitoring' }), 'test');
  return db;
}
const access = { access: [{ role: 'patient', loginPath: '/login', allowed: [], denied: [], crawl: true }], requirements: [] as Requirement[] };
const grant = passiveGrant('G1', O, 30, { maxSteps: 60 });
const credits = (db: Db) => (db.prepare("SELECT credits_used FROM entitlements WHERE org_id = 'o1'").get() as { credits_used: number }).credits_used;
const start = (db: Db) => startJob(db, { id: 'p1', org_id: 'o1', origin: O }, grant, 'u1', null, [], access);

test('a paid inspection spends its own AI allowance, not the workspace budget for free use; the platform cap still holds', () => {
  const db = fresh(); setSetting(db, 'ai_enabled', '1', 't');
  setSetting(db, 'ai_workspace_budget_micros', '10000', 't');   // $0.01 for free use
  grantPilot(db, 'o1', 'delivery', 'founder', { credits: 2 });
  const job = start(db);
  const store = new SqliteUsageStore(db);
  const allowance = aiAllowanceMicros(product('delivery'));
  assert.equal(allowance, 1_200_000, 'Delivery includes 300k tokens: $1.20 of AI at the conservative blended rate');
  assert.deepEqual(paidAllowance(db, job), { allowance, spent: 0 });
  const r = store.reserve('o1', job, 'propose_cases', 500_000);
  assert.equal(r.ok, true, 'not stopped by the $0.01 free-use budget');
  assert.equal(store.reserve('o1', job, 'propose_cases', 800_000).ok, false, 'but never beyond what the plan includes');
  assert.equal(store.reserve('o1', null, 'extract_requirements', 20_000).ok, false, 'free use keeps the workspace budget');
  setSetting(db, 'ai_platform_budget_micros', '100000', 't');
  assert.deepEqual(store.reserve('o1', job, 'propose_cases', 200_000), { ok: false, scope: 'platform' }, 'the platform cap protects everything');
});

test('an unused credit is given back once when the inspection failed or was cancelled before any check ran', () => {
  const db = fresh(); grantPilot(db, 'o1', 'delivery', 'founder', { credits: 2 });
  const a = start(db); assert.equal(credits(db), 1);
  assert.throws(() => start(db), /already running/, 'a second start of the same project is refused');
  assert.equal(credits(db), 1, 'and never charged');
  leaseJob(db, 'w'); assert.equal(finishJob(db, a, 'w', 'failed', 'the inspection could not run: worker lost'), true);
  assert.equal(credits(db), 0, 'credit back after a failure on our side');
  assert.equal(restoreUnusedCredit(db, a, 'again'), false, 'only once');
  assert.equal((db.prepare("SELECT COUNT(*) n FROM entitlement_events WHERE kind = 'restored'").get() as { n: number }).n, 1);
  // work that ran keeps its charge
  const b = start(db); leaseJob(db, 'w');
  finishJob(db, b, 'w', 'cancelled', 'stopped by user', { checksRun: 12 });
  assert.equal(credits(db), 1, 'checks ran: the credit stays used');
  // the founder can switch the policy off pending a final refund policy
  setSetting(db, 'billing_credit_restore', '0', 't');
  const c = start(db); leaseJob(db, 'w'); finishJob(db, c, 'w', 'failed', 'x');
  assert.equal(credits(db), 2);
});

test('retests and AI-assisted child phases never consume or restore credits', () => {
  const db = fresh(); grantPilot(db, 'o1', 'delivery', 'founder', { credits: 1 });
  const a = start(db); leaseJob(db, 'w'); finishJob(db, a, 'w', 'completed', 'completed', { checksRun: 5 });
  const r = startJob(db, { id: 'p1', org_id: 'o1', origin: O }, grant, 'u1', a, [], access);
  assert.equal(credits(db), 1);
  leaseJob(db, 'w'); finishJob(db, r, 'w', 'failed', 'x');
  assert.equal(credits(db), 1, 'a retest consumed nothing, so nothing is given back');
  const child = newId(); db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, parent_job_id, entitlement_id) SELECT ?, org_id, project_id, plan_id, grant_id, grant_version, 'running', ?, ?, entitlement_id FROM jobs WHERE id = ?`).run(child, now(), a, a);
  assert.equal(restoreUnusedCredit(db, child, 'x'), false);
});

test('customer portal: opens from the provider customer id of a verified purchase (mock provider, sandbox mode)', async () => {
  const db = fresh();
  let asked = '';
  const srv = createServer((q, s) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => { asked = `${q.method} ${q.url} ${b}`; s.writeHead(201, { 'content-type': 'application/json' }); s.end(JSON.stringify({ customer_portal_url: 'https://sandbox.polar.sh/portal/xyz' })); }); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as { port: number }).port;
  const pc: PolarApi = { mode: 'sandbox', api: `http://127.0.0.1:${port}/v1`, token: 't', products: { delivery: 'prod_delivery', contract: 'c', monitoring: 'prod_monitor' } };
  assert.equal(await portalUrl(db, pc, 'o1'), null, 'no purchase yet');
  applyEvent(db, { type: 'order.paid', data: { id: 'ord_1', product_id: 'prod_delivery', customer_id: 'cus_1', metadata: { org_id: 'o1' }, modified_at: now() } }, { map: { prod_delivery: 'delivery' }, source: 'polar-sandbox' });
  assert.equal(await portalUrl(db, pc, 'o1'), 'https://sandbox.polar.sh/portal/xyz');
  assert.match(asked, /^POST \/v1\/customer-sessions\/ \{"customer_id":"cus_1"\}$/);
  srv.closeAllConnections(); srv.close();
});

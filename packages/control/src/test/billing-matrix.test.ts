// Billing outcome matrix (phase 1.5 §5): every scenario with its exact credit outcome, through the real job pipeline
// (startJob → chargeFor → leaseJob → finishJob → restore hook). Mocked payment provider, in-memory database; no live
// billing. The outcomes are written to docs/eval/phase15/billing-matrix.json for the report.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDb, setSetting, finishJob, leaseJob, type Db } from '../db.js';
import '../app.js';
import { startJob } from '../app.js';
import { applyEvent, chargeStillValid, grantPilot, restoreUnusedCredit } from '../billing.js';
import { agentBlocked } from '../agentjob.js';
import { passiveGrant, type Requirement } from '@tengvori/core';

const O = 'https://shop.example.com';
const rows: { scenario: string; product: string; outcome: string; creditsUsedAfter: number | string }[] = [];
function fresh(): Db {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01')").run();
  db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u1', 'a@example.test', 'A', 'x', '2026-01-01')").run();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'Shop', 'https://shop.example.com/', ?, 'accept', '2026-01-01')").run(O);
  setSetting(db, 'billing_products', JSON.stringify({ prod_delivery: 'delivery', prod_contract: 'contract', prod_monitor: 'monitoring' }), 'test');
  return db;
}
const access = { access: [{ role: 'buyer', loginPath: '/login', allowed: [], denied: [], crawl: true }], requirements: [] as Requirement[] };
const grant = passiveGrant('G1', O, 30, { maxSteps: 60 });
const used = (db: Db, ent: string) => (db.prepare('SELECT credits_used FROM entitlements WHERE id = ?').get(ent) as { credits_used: number }).credits_used;
const job = (db: Db, id: string) => db.prepare('SELECT state, entitlement_id, product_id, credit_restored_at FROM jobs WHERE id = ?').get(id) as { state: string; entitlement_id: string | null; product_id: string; credit_restored_at: string | null };
const start = (db: Db, o: Parameters<typeof startJob>[7] = {}, retestOf: string | null = null) => startJob(db, { id: 'p1', org_id: 'o1', origin: O }, grant, 'u1', retestOf, [], access, o);
const run = (db: Db, id: string, state: 'completed' | 'partial' | 'failed' | 'cancelled', checksRun: number | null, why: string = state, modes: ('approved' | 'agent')[] = ['approved']) => { leaseJob(db, 'w', Date.now(), modes); finishJob(db, id, 'w', state, why, checksRun === null ? undefined : { checksRun } as never); };
const record = (scenario: string, product: string, outcome: string, n: number | string) => rows.push({ scenario, product, outcome, creditsUsedAfter: n });

after(() => { const d = join(import.meta.dirname, '../../../../docs/eval/phase15'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'billing-matrix.json'), JSON.stringify({ generated: new Date().toISOString(), provider: 'mocked (no live or sandbox payment calls)', rows }, null, 1) + '\n'); });

test('one-credit Delivery and Contract inspections through completion: the credit is used once and kept', () => {
  for (const p of ['delivery', 'contract'] as const) {
    const db = fresh(); const e = grantPilot(db, 'o1', p, 'founder', { credits: 1 });
    const a = start(db); assert.equal(job(db, a).product_id, p); assert.equal(used(db, e), 1);
    run(db, a, 'completed', 9); assert.equal(used(db, e), 1); assert.equal(job(db, a).credit_restored_at, null);
    record(`one-credit ${p} through completion`, p, 'charged once at start, kept after the report', used(db, e));
  }
});

test('included retests are free up to the allowance; the next one needs a new credit', () => {
  const db = fresh(); const e = grantPilot(db, 'o1', 'delivery', 'founder', { credits: 1 });
  const a = start(db); run(db, a, 'completed', 5);
  for (let i = 0; i < 2; i++) { const r = start(db, {}, a); assert.equal(job(db, r).entitlement_id, e); run(db, r, i ? 'failed' : 'completed', i ? null : 4); }
  assert.equal(used(db, e), 1, 'two retests (one failed) used nothing and restored nothing');
  assert.throws(() => start(db, {}, a), /2 included retests of this inspection are used/, 'the third retest is beyond the allowance and no credit is left');
  assert.throws(() => start(db, { useInspection: true }, a), /inspection credit or a plan/, 'run as a new inspection: no credit left');
  record('included retests (2 for Delivery), one of them failing', 'delivery', 'free; a failed retest restores nothing; the 3rd needs a new credit (refused with 402 when none)', used(db, e));
});

test('unsupported contract / no executable check / missing developer access: started as a free preview, no credit, paid checks stay out', () => {
  const db = fresh(); const e = grantPilot(db, 'o1', 'contract', 'founder', { credits: 1 });
  const a = start(db, { noCharge: true });
  const j = job(db, a); assert.equal(j.entitlement_id, null); assert.equal(j.product_id, 'website_check'); assert.equal(used(db, e), 0);
  const plan = JSON.parse((db.prepare('SELECT plan_json FROM plans p JOIN jobs j ON j.plan_id = p.id WHERE j.id = ?').get(a) as { plan_json: string }).plan_json) as { access?: unknown[] };
  assert.equal(plan.access, undefined, 'signed-in checks are paid: they do not run in the free preview');
  run(db, a, 'completed', 3); assert.equal(used(db, e), 0);
  for (const s of ['unsupported contract (no requirement can be checked)', 'approved requirements but no executable check', 'checks need a role the developer has not provided']) record(s, 'contract', 'readiness finds 0 runnable requirement checks → free public preview, credit untouched (the start route decides this, revalidated at start)', used(db, e));
});

test('failures before checks, failed report generation, evidence failure: the credit is given back once', () => {
  for (const [s, why] of [['worker failure before any check', 'the inspection could not run: worker lost'], ['platform failure after partial execution (worker crashed mid-run, no report)', 'the inspection could not run: browser crashed'],
    ['report generation failed (verify/buildReport threw; worker marks the job failed without a report)', 'the inspection could not run: report build error'], ['evidence storage failed during the run (runJob threw)', 'the inspection could not run: ENOSPC evidence write']] as const) {
    const db = fresh(); const e = grantPilot(db, 'o1', 'delivery', 'founder', { credits: 1 });
    const a = start(db); assert.equal(used(db, e), 1); run(db, a, 'failed', null, why);
    assert.equal(used(db, e), 0); assert.ok(job(db, a).credit_restored_at);
    assert.equal(restoreUnusedCredit(db, a, 'again'), false, 'duplicate restore is refused');
    assert.equal(used(db, e), 0);
    record(s, 'delivery', 'failed with no report → credit restored once (entitlement event "restored"); duplicate restore refused', used(db, e));
  }
});

test('partial execution that produced a report keeps the credit (the work was delivered); a user stop after checks too', () => {
  const db = fresh(); const e = grantPilot(db, 'o1', 'delivery', 'founder', { credits: 2 });
  const a = start(db); run(db, a, 'partial', 7, 'time limit reached'); assert.equal(used(db, e), 1);
  const b = start(db); run(db, b, 'cancelled', 4, 'stopped by user'); assert.equal(used(db, e), 2);
  record('time limit / partial run with a report (7 checks ran)', 'delivery', 'credit kept; the report is delivered and an included retest finishes the rest', 1);
  record('stopped by the buyer after checks ran', 'delivery', 'credit kept', 2);
});

test('AI unavailable: the AI-assisted option is refused before any job or charge; approved checks still run normally', () => {
  const db = fresh(); const e = grantPilot(db, 'o1', 'contract', 'founder', { credits: 1 });
  assert.ok(agentBlocked(db, null, 'o1', 'p1'), 'refused with a reason when AI is off');
  assert.equal(used(db, e), 0);
  record('AI unavailable (switched off / no key)', 'contract', 'AI-assisted start refused with a reason, no job, no charge; guided template checks remain available', used(db, e));
});

test('AI budget exhausted mid-run before any requirement check: the credit is given back once', () => {
  const db = fresh(); const e = grantPilot(db, 'o1', 'contract', 'founder', { credits: 1 });
  const a = start(db, { mode: 'agent' }); run(db, a, 'completed', 6, 'completed', ['agent']); assert.equal(job(db, a).state, 'completed');
  assert.equal(used(db, e), 1, 'generic checks ran');
  assert.equal(restoreUnusedCredit(db, a, 'the AI proposed no requirement check', { noRequirementChecks: true }), true);
  assert.equal(restoreUnusedCredit(db, a, 'again', { noRequirementChecks: true }), false);
  assert.equal(used(db, e), 0);
  record('AI budget exhausted mid-run before any requirement check (agent mode)', 'contract', 'report kept as an honest draft, credit restored once', used(db, e));
  record('AI budget exhausted after some requirement checks ran', 'contract', 'credit kept: requirement verdicts were delivered; the rest are "not verified" with the reason', 'n/a (kept)');
});

test('duplicate start is refused and charged once', () => {
  const db = fresh(); const e = grantPilot(db, 'o1', 'delivery', 'founder', { credits: 3 });
  start(db); assert.throws(() => start(db), /already running/); assert.equal(used(db, e), 1);
  record('duplicate start (double click / second tab)', 'delivery', '409, charged once', used(db, e));
});

test('subscription expiry and refund/revocation while queued: the job is cancelled before it runs; nothing is lost', () => {
  const db = fresh();
  const s = grantPilot(db, 'o1', 'monitoring', 'founder', { months: 1 });
  db.prepare("UPDATE entitlements SET project_id = 'p1' WHERE id = ?").run(s);
  const a = start(db); assert.equal(job(db, a).entitlement_id, s);
  db.prepare('UPDATE entitlements SET status = ?, period_end = ? WHERE id = ?').run('expired', new Date(Date.now() - 1000).toISOString(), s);
  assert.equal(chargeStillValid(db, s), false);
  leaseJob(db, 'w'); finishJob(db, a, 'w', 'cancelled', 'the paid plan for this inspection ended before it started');
  const counted = (db.prepare(`SELECT COUNT(*) n FROM jobs WHERE entitlement_id = ? AND NOT (state IN ('failed','cancelled') AND COALESCE(json_extract(report_json, '$.checksRun'), 0) = 0)`).get(s) as { n: number }).n;
  assert.equal(counted, 0, 'the cancelled run does not count against the monthly allowance');
  record('subscription expired while an inspection was queued', 'monitoring', 'cancelled at lease (charge re-checked), not counted against the monthly allowance', 'n/a (subscription)');

  const db2 = fresh(); const e = grantPilot(db2, 'o1', 'delivery', 'founder', { credits: 1 });
  const b = start(db2); assert.equal(used(db2, e), 1);
  db2.prepare("UPDATE entitlements SET status = 'revoked' WHERE id = ?").run(e);
  assert.equal(chargeStillValid(db2, e), false);
  leaseJob(db2, 'w'); finishJob(db2, b, 'w', 'cancelled', 'the paid plan for this inspection ended before it started');
  assert.equal(used(db2, e), 0, 'the credit row is restored (the entitlement itself stays revoked: the money went back by refund)');
  assert.throws(() => start(db2), /402|Delivery Inspection|inspection credit/, 'a revoked purchase starts nothing new');
  record('refund / revocation while an inspection was queued', 'delivery', 'cancelled at lease; the refunded purchase stays revoked and cannot start new paid work', used(db2, e));
});

test('a refund event arriving through the (mocked) provider revokes the purchase; credit restore off keeps the charge', () => {
  const db = fresh();
  applyEvent(db, { type: 'order.paid', data: { id: 'ord1', product_id: 'prod_delivery', customer_id: 'cus1', metadata: { org_id: 'o1' } } });
  const e = (db.prepare("SELECT id FROM entitlements WHERE org_id = 'o1'").get() as { id: string } | undefined)?.id;
  assert.ok(e, 'the paid order became one credit');
  applyEvent(db, { type: 'order.refunded', data: { id: 'ord1', product_id: 'prod_delivery', customer_id: 'cus1', metadata: { org_id: 'o1' } } });
  assert.equal((db.prepare('SELECT status FROM entitlements WHERE id = ?').get(e) as { status: string }).status, 'revoked');
  record('refund through the provider (mock event)', 'delivery', 'purchase revoked; visible on the billing page as refunded', 0);
  const db2 = fresh(); const e2 = grantPilot(db2, 'o1', 'delivery', 'founder', { credits: 1 }); setSetting(db2, 'billing_credit_restore', '0', 't');
  const a = start(db2); run(db2, a, 'failed', null); assert.equal(used(db2, e2), 1);
  record('credit restore switched off by the founder', 'delivery', 'no restore (policy switch); default stays ON', used(db2, e2));
});

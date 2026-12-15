// Phase 2.7 (independent review of c8400f3, finding 1): retest accounting through the real job path (startJob →
// chargeFor → jobs row → leaseJob/finishJob). Reproduced before the fix: with 3 of 4 Monitoring inspections used and all
// 8 included retests used, further retests were accepted and none of them used the remaining inspection; a new
// subscription period did not reset the 8. Every accepted start must name exactly one entitlement use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDir, tenant } from './p21-helpers.js';
import { finishJob, leaseJob, openDb, setSetting, type Db } from '../db.js';
import { applyEvent, retestStatus } from '../billing.js';
import { startJob } from '../app.js';

const DAY = 864e5, iso = (t: number) => new Date(t).toISOString();
const P = { id: 'p1', org_id: 'o1', origin: 'https://a.example' };
const GRANT = { id: 'g', version: 1, actionClass: 'signin' } as never;
const SI = { access: [{ role: 'Patient', loginPath: '/login', allowed: ['/account'], denied: [], crawl: false }], requirements: [] } as never;

function setup(db: Db) {
  tenant(db, 'o1', 'u1', 'a@example.test');
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'P', 'https://a.example/', 'https://a.example', 'accept', ?)").run(iso(Date.now()));
  setSetting(db, 'billing_products', JSON.stringify({ prod_delivery: 'delivery', prod_contract: 'contract', prod_monitor: 'monitoring' }), 'test');
}
let seq = 0;   // provider modification times increase, as the provider sends them
const subscribe = (db: Db, start: number, end: number, status = 'active') => applyEvent(db, { type: 'subscription.updated', data: { id: 'sub_1', status, product_id: 'prod_monitor', current_period_start: iso(start), current_period_end: iso(end), modified_at: iso(Date.now() + ++seq * 1000), metadata: { org_id: 'o1', project_id: 'p1' } } });
const order = (db: Db, id: string, prod: string) => applyEvent(db, { type: 'order.paid', data: { id, product_id: prod, metadata: { org_id: 'o1' } } });
/** Start like the app (optionally as a retest of `of`), then finish it. Returns the job id or the refusal status. */
function run(db: Db, of: string | null = null, o: { useInspection?: boolean; stop?: string; repeat?: boolean; checks?: number } = {}): string | number {
  let id: string;
  try { id = startJob(db, P, GRANT, 'u1', of, [], SI, { ...(o.repeat && of ? { repeatOf: of } : {}), ...(o.useInspection ? { useInspection: true } : {}) }); }
  catch (e) { const s = (e as { status?: number }).status; if (s) return s; throw e; }
  assert.equal(leaseJob(db, 'w1')?.id, id);
  const stop = o.stop ?? 'completed';
  finishJob(db, id, 'w1', stop === 'completed' ? 'completed' : 'failed', stop, { checksRun: o.checks ?? (stop === 'completed' ? 5 : 0) });
  return id;
}
const row = (db: Db, id: string) => ({ ...(db.prepare('SELECT charge_kind kind, entitlement_id ent, product_id prod, retest_of FROM jobs WHERE id = ?').get(id) as { kind: string; ent: string | null; prod: string; retest_of: string | null }) });
const baseUses = (db: Db) => (db.prepare("SELECT COUNT(*) n FROM jobs WHERE charge_kind = 'base'").get() as { n: number }).n;
const asId = (x: string | number) => { assert.equal(typeof x, 'string', `refused with ${x}`); return x as string; };

test('Monitoring 3/4 used + 8 retests used: the 9th retest is refused unless the buyer chooses to use an inspection; then exactly one is used', withDir('p27-mon-34', (_d, path) => {
  const db = openDb(path); setup(db);
  try {
    subscribe(db, Date.now() - DAY, Date.now() + 29 * DAY);
    const bases = [asId(run(db)), asId(run(db)), asId(run(db))];
    for (let i = 0; i < 8; i++) { const r = asId(run(db, bases[i % 3]!, { repeat: i % 2 === 0 })); assert.equal(row(db, r).kind, 'retest', `retest ${i + 1}`); }
    assert.deepEqual(retestStatus(db, bases[0]!), { used: 8, limit: 8, scope: 'month', baseLeft: 1 });
    assert.equal(run(db, bases[0]!), 402, '9th retest without a choice');
    assert.equal(run(db, bases[0]!, { repeat: true }), 402, '9th retest (repeat mode) without a choice');
    assert.equal(baseUses(db), 3, 'a refusal uses nothing');
    const ninth = asId(run(db, bases[0]!, { useInspection: true }));
    assert.equal(row(db, ninth).kind, 'base', 'the 9th retest is charged as the 4th inspection');
    assert.equal(row(db, ninth).retest_of, bases[0], 'and still compares with the inspection it repeats');
    assert.equal(baseUses(db), 4);
    assert.equal(run(db, bases[0]!, { useInspection: true }), 402, '10th: no inspection left either');
    assert.equal(run(db, ninth), 402, 'a retest of the 4th inspection: this month\'s 8 retests are used');
    assert.equal(run(db), 402, '5th inspection of the month');
    assert.equal(baseUses(db), 4);
  } finally { db.close(); }
}));

test('Monitoring 4/4 used: 7th and 8th retests accepted, 9th refused (nothing left to use)', withDir('p27-mon-44', (_d, path) => {
  const db = openDb(path); setup(db);
  try {
    subscribe(db, Date.now() - DAY, Date.now() + 29 * DAY);
    const bases = [0, 1, 2, 3].map(() => asId(run(db)));
    for (let i = 0; i < 6; i++) asId(run(db, bases[i % 4]!));
    assert.equal(row(db, asId(run(db, bases[0]!))).kind, 'retest', '7th');
    assert.equal(row(db, asId(run(db, bases[1]!, { repeat: true }))).kind, 'retest', '8th');
    assert.equal(run(db, bases[2]!), 402, '9th');
    assert.equal(run(db, bases[2]!, { useInspection: true }), 402, '9th as an inspection: the month\'s 4 are used');
    assert.equal((db.prepare('SELECT COUNT(*) n FROM jobs').get() as { n: number }).n, 12, 'refusals created no job');
  } finally { db.close(); }
}));

test('renewal starts a new month of 4 inspections and 8 retests; expiration ends retests', withDir('p27-mon-renew', (_d, path) => {
  const db = openDb(path); setup(db);
  try {
    subscribe(db, Date.now() - 20 * DAY, Date.now() + 10 * DAY);
    const b = [0, 1, 2, 3].map(() => asId(run(db)));
    for (let i = 0; i < 8; i++) asId(run(db, b[0]!));
    assert.equal(run(db, b[0]!), 402);
    // jobs of the previous period are moved back in time (the clock cannot be moved inside startJob)
    db.prepare('UPDATE jobs SET created_at = ?').run(iso(Date.now() - 15 * DAY));
    subscribe(db, Date.now() - DAY, Date.now() + 29 * DAY);
    assert.deepEqual(retestStatus(db, b[0]!), { used: 0, limit: 8, scope: 'month', baseLeft: 4 }, 'renewed period');
    assert.equal(row(db, asId(run(db, b[0]!))).kind, 'retest', 'a retest of last month\'s run uses this month\'s allowance');
    assert.equal(row(db, asId(run(db))).kind, 'base');
    subscribe(db, Date.now() - 31 * DAY, Date.now() - DAY, 'canceled');
    assert.equal(run(db, b[0]!), 402, 'retest after the subscription ended');
    assert.equal(run(db, b[0]!, { useInspection: true }), 402);
  } finally { db.close(); }
}));

test('one-time credits: retests are counted per purchased inspection; the 3rd Delivery retest is refused, and as an inspection uses a new credit', withDir('p27-credit', (_d, path) => {
  const db = openDb(path); setup(db);
  try {
    order(db, 'ord_1', 'prod_delivery');
    const a = asId(run(db));
    const r1 = asId(run(db, a)); const r2 = asId(run(db, r1, { repeat: true }));
    assert.deepEqual([row(db, r1).kind, row(db, r2).kind, row(db, r2).retest_of], ['retest', 'retest', a], 'a retest of a retest belongs to the same inspection');
    assert.equal(run(db, r2), 402, '3rd retest');
    assert.equal(run(db, r2, { useInspection: true }), 402, 'no credit to use');
    order(db, 'ord_2', 'prod_delivery');
    const c = asId(run(db, r2, { useInspection: true }));
    assert.equal(row(db, c).kind, 'base');
    assert.deepEqual(retestStatus(db, c), { used: 0, limit: 2, scope: 'inspection', baseLeft: 0 }, 'the new credit brings its own 2 retests');
    assert.equal(row(db, asId(run(db, c))).kind, 'retest');
    const used = db.prepare("SELECT SUM(credits_used) u FROM entitlements").get() as { u: number };
    assert.equal(used.u, 2, 'two credits used for two purchased inspections');
  } finally { db.close(); }
}));

test('platform failures: a run stopped on our side gets one free recovery that uses no retest; a customer-side failure does not', withDir('p27-platform', (_d, path) => {
  const db = openDb(path); setup(db);
  try {
    order(db, 'ord_1', 'prod_delivery');
    const a = asId(run(db));
    const r1 = asId(run(db, a, { stop: 'worker crashed' }));
    assert.equal(row(db, r1).kind, 'retest');
    const rec = asId(run(db, r1));
    assert.equal(row(db, rec).kind, 'recovery', 'the retest that failed on our side is re-run free');
    assert.deepEqual(retestStatus(db, a), { used: 1, limit: 2, scope: 'inspection', baseLeft: 0 });
    const own = asId(run(db, a, { stop: 'sign-in failed: the test account password was refused' }));
    assert.equal(row(db, own).kind, 'retest', 'an older run of the chain is not a recovery');
    assert.equal(run(db, own), 402, 'a stop on the customer\'s side (test account) is not recovered free; the allowance is used');
    assert.equal(run(db, rec), 402, 'a completed run is not recovered either');
  } finally { db.close(); }
}));

test('a failed inspection charged as a retest-turned-inspection gives its credit back', withDir('p27-restore', (_d, path) => {
  const db = openDb(path); setup(db);
  try {
    order(db, 'ord_1', 'prod_delivery'); order(db, 'ord_2', 'prod_delivery');
    const a = asId(run(db)); asId(run(db, a)); asId(run(db, a));
    const c = asId(run(db, a, { useInspection: true, stop: 'the inspection could not run: browser crashed' }));
    assert.equal(row(db, c).kind, 'base');
    assert.equal((db.prepare('SELECT SUM(credits_used) u FROM entitlements').get() as { u: number }).u, 1, 'the credit came back: nothing ran');
  } finally { db.close(); }
}));

test('concurrent starts: a second start of the same project is refused while the first runs; nothing is charged twice', withDir('p27-race', (_d, path) => {
  const db = openDb(path); setup(db); const db2 = openDb(path);
  try {
    order(db, 'ord_1', 'prod_delivery');
    const a = asId(run(db));
    const first = startJob(db, P, GRANT, 'u1', a, [], SI, {});
    assert.throws(() => startJob(db2, P, GRANT, 'u1', a, [], SI, {}), (e: { status?: number }) => e.status === 409);
    assert.equal((db.prepare("SELECT COUNT(*) n FROM jobs WHERE charge_kind = 'retest'").get() as { n: number }).n, 1);
    assert.ok(first);
  } finally { db2.close(); db.close(); }
}));

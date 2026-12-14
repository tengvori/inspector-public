// Billing acceptance (product directive §13): the last credit, late and duplicate payment events, a refund that
// overtakes its order, renewal and failed renewal, expiry, reconciliation after downtime, checkout paused without
// stopping payment events, and an ended plan that never shortens the retention of what was paid for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, setSetting, type Db } from '../db.js';
import '../app.js';   // load order: billing.ts and app.ts import each other
import { applyEvent, chargeFor, currentPlan, effectiveStatus, grantPilot, reconcileBilling, type EntRow, type PolarApi } from '../billing.js';
import type { InspectionPlan } from '@tengvori/core';

const DAY = 864e5, iso = (ms: number) => new Date(ms).toISOString();
const MAP = { prod_delivery: 'delivery', prod_monitor: 'monitoring' };

function fresh(): Db {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01')").run();
  db.prepare("INSERT INTO org_settings (org_id, ai_consent_at) VALUES ('o1', '2026-01-01')").run();   // AI consent (phase 2 gateway rule)
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'Shop', 'https://shop.example.com/', 'https://shop.example.com', 'monitor', '2026-01-01')").run();
  setSetting(db, 'billing_products', JSON.stringify(MAP), 'test');
  return db;
}
const ent = (db: Db, ext: string) => db.prepare('SELECT * FROM entitlements WHERE external_id = ?').get(ext) as unknown as EntRow;
const sub = (id: string, status: string, modified: number, o: Record<string, unknown> = {}) => ({ id, status, product_id: 'prod_monitor', metadata: { org_id: 'o1', project_id: 'p1' },
  current_period_start: iso(Date.now() - DAY), current_period_end: iso(Date.now() + 29 * DAY), modified_at: iso(modified), ...o });
const paidPlan = { access: [{ role: 'patient' }] } as unknown as InspectionPlan;

test('the last inspection credit is consumed once; the next start is refused, never charged twice', () => {
  const db = fresh();
  grantPilot(db, 'o1', 'delivery', 'founder', { credits: 1 });
  const first = chargeFor(db, 'o1', 'https://shop.example.com', paidPlan, null);
  assert.equal(first.productId, 'delivery');
  assert.throws(() => chargeFor(db, 'o1', 'https://shop.example.com', paidPlan, null), /402|Delivery Inspection|credit/i);
  const row = db.prepare("SELECT credits_used, credits_total FROM entitlements WHERE org_id = 'o1'").get() as { credits_used: number; credits_total: number };
  assert.deepEqual({ ...row }, { credits_used: 1, credits_total: 1 });
  assert.equal((db.prepare("SELECT COUNT(*) n FROM entitlement_events WHERE kind = 'charged'").get() as { n: number }).n, 1, 'one charge recorded');
});

test('late and duplicate subscription events never undo a newer state; revocation is final', () => {
  const db = fresh(); const t = Date.now();
  assert.equal(applyEvent(db, { type: 'subscription.active', data: sub('sub_1', 'active', t) }), 'subscription started');
  // a retry of an older "past_due" state arrives after the renewal
  assert.equal(applyEvent(db, { type: 'subscription.updated', data: sub('sub_1', 'past_due', t - 3600e3) }), 'ignored: older than the stored state');
  assert.equal(effectiveStatus(ent(db, 'sub_1')), 'active');
  assert.equal(applyEvent(db, { type: 'subscription.updated', data: sub('sub_1', 'active', t) }), 'subscription active', 'a duplicate of the same state is harmless');
  assert.equal(applyEvent(db, { type: 'subscription.revoked', data: { id: 'sub_1', modified_at: iso(t + 1000) } }), 'revoked');
  assert.equal(applyEvent(db, { type: 'subscription.active', data: sub('sub_1', 'active', t + 5000) }), 'ignored: revoked is final');
  assert.equal(effectiveStatus(ent(db, 'sub_1')), 'revoked');
});

test('a refund that overtakes its order: the late order never becomes a credit', () => {
  const db = fresh();
  assert.equal(applyEvent(db, { type: 'order.refunded', data: { id: 'ord_9', product_id: 'prod_delivery', metadata: { org_id: 'o1' } } }), 'refund remembered before its order');
  assert.equal(applyEvent(db, { type: 'order.paid', data: { id: 'ord_9', product_id: 'prod_delivery', metadata: { org_id: 'o1' } } }), 'ignored: refunded before it arrived');
  assert.equal(currentPlan(db, 'o1').entitlement, null);
  // the normal order: paid, then refunded while unused → revoked
  assert.equal(applyEvent(db, { type: 'order.paid', data: { id: 'ord_10', product_id: 'prod_delivery', metadata: { org_id: 'o1' } } }), 'credit added');
  applyEvent(db, { type: 'order.refunded', data: { id: 'ord_10' } });
  assert.equal(ent(db, 'ord_10').status, 'revoked');
});

test('renewal, failed renewal with grace, expiry and cancellation at period end', () => {
  const db = fresh(); const t = Date.now();
  applyEvent(db, { type: 'subscription.active', data: sub('sub_2', 'active', t, { current_period_end: iso(t - DAY) }) });
  assert.equal(effectiveStatus(ent(db, 'sub_2')), 'expired', 'a period that ended without renewal ends access');
  applyEvent(db, { type: 'subscription.updated', data: sub('sub_2', 'active', t + 1, { current_period_start: iso(t), current_period_end: iso(t + 30 * DAY) }) });
  assert.equal(effectiveStatus(ent(db, 'sub_2')), 'active', 'successful renewal restores access');
  applyEvent(db, { type: 'subscription.updated', data: sub('sub_2', 'past_due', t + 2, { current_period_end: iso(t - DAY) }) });
  assert.equal(effectiveStatus(ent(db, 'sub_2')), 'past_due', 'failed renewal: grace period keeps access');
  assert.equal(effectiveStatus(ent(db, 'sub_2'), t + 8 * DAY), 'expired', 'after the grace period access ends');
  applyEvent(db, { type: 'subscription.updated', data: sub('sub_2', 'active', t + 3, { cancel_at_period_end: true }) });
  assert.equal(effectiveStatus(ent(db, 'sub_2')), 'cancelled');
  assert.equal(currentPlan(db, 'o1', Date.now(), 'p1').product.id, 'monitoring', 'cancelled keeps the plan until the period ends');
});

test('reconciliation after downtime applies missed orders, renewals and revocations idempotently', async () => {
  const db = fresh(); const t = Date.now();
  applyEvent(db, { type: 'subscription.active', data: sub('sub_3', 'active', t - 10_000) });
  const pc: PolarApi = { mode: 'sandbox', api: 'https://sandbox-api.example/v1', token: 'x', products: { delivery: 'prod_delivery', contract: 'prod_contract', monitoring: 'prod_monitor' } };
  const pages: Record<string, unknown> = {
    '/orders/': { items: [{ id: 'ord_missed', status: 'paid', product_id: 'prod_delivery', metadata: { org_id: 'o1' } }, { id: 'ord_sub', status: 'paid', subscription_id: 'sub_3', product_id: 'prod_monitor', metadata: { org_id: 'o1' } }] },
    '/subscriptions/': { items: [{ ...sub('sub_3', 'canceled', t), ended_at: iso(t) }] },
  };
  const fake = (async (url: string) => {
    const key = Object.keys(pages).find((k) => url.includes(k))!;
    return new Response(JSON.stringify(pages[key]), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  const r1 = await reconcileBilling(db, pc, fake);
  assert.equal(r1.error, undefined);
  assert.equal(ent(db, 'ord_missed').kind, 'credit', 'an order paid while we were down becomes a credit');
  assert.equal(ent(db, 'sub_3').status, 'revoked', 'a subscription that ended while we were down is revoked');
  const r2 = await reconcileBilling(db, pc, fake);
  assert.equal(r2.applied, 0, 'a second run changes nothing');
  const failing = (async () => new Response('oops', { status: 503 })) as unknown as typeof fetch;
  const r3 = await reconcileBilling(db, pc, failing);
  assert.match(r3.error ?? '', /503/, 'a provider outage is reported, not guessed');
  assert.equal(ent(db, 'ord_missed').status, 'active', 'and changes nothing');
  // a live account is not read while live billing is off
  const live = await reconcileBilling(db, { ...pc, mode: 'live' }, fake);
  assert.equal(live.error, 'live billing is off');
});

test('grace period: data stays, new AI spending waits for the payment; a renewal restores monitoring by itself', async () => {
  const { inGrace } = await import('../billing.js');
  const { SqliteUsageStore } = await import('../aiops.js');
  const { tickSchedules } = await import('../monitoring.js');
  const db = fresh(); const t = Date.now();
  setSetting(db, 'ai_enabled', '1', 'test');
  applyEvent(db, { type: 'subscription.active', data: sub('sub_g', 'active', t) });
  const store = new SqliteUsageStore(db);
  assert.equal(inGrace(db, 'o1'), false);
  assert.equal(store.reserve('o1', null, 'propose_cases', 1000).ok, true);
  // the renewal payment fails at the end of the period: past due with a grace period
  applyEvent(db, { type: 'subscription.updated', data: sub('sub_g', 'past_due', t + 1000, { current_period_start: iso(t - 30 * DAY), current_period_end: iso(t - DAY) }) });
  assert.equal(effectiveStatus(ent(db, 'sub_g')), 'past_due');
  assert.equal(inGrace(db, 'o1'), true);
  const r = store.reserve('o1', null, 'propose_cases', 1000);
  assert.equal(r.ok, false); assert.equal((r as { scope: string }).scope, 'grace', 'no new AI spending while the payment is overdue');
  assert.equal(currentPlan(db, 'o1', Date.now(), 'p1').product.id, 'monitoring', 'what was bought stays usable during the grace period');
  // after the grace period the plan lapses; monitoring pauses for "plan" and resumes by itself after a verified renewal
  db.prepare(`INSERT INTO schedules (project_id, org_id, cadence, weekday, hour, tz, state, pause_reason, next_run_at, roles_json, created_by, created_at, updated_at) VALUES ('p1', 'o1', 'weekly', 1, 9, 'UTC', 'paused', 'plan', NULL, '[]', NULL, '2026-01-01', '2026-01-01')`).run();
  await tickSchedules(db, { baseUrl: 'http://x' } as never, t);
  assert.equal((db.prepare("SELECT state FROM schedules WHERE project_id = 'p1'").get() as { state: string }).state, 'active', 'still allowed in grace: the paused schedule resumes');
  db.prepare("UPDATE schedules SET state = 'paused', pause_reason = 'plan', next_run_at = NULL WHERE project_id = 'p1'").run();
  await tickSchedules(db, { baseUrl: 'http://x' } as never, t + 9 * DAY);
  assert.equal((db.prepare("SELECT state FROM schedules WHERE project_id = 'p1'").get() as { state: string }).state, 'paused', 'expired: stays paused');
  applyEvent(db, { type: 'subscription.updated', data: sub('sub_g', 'active', t + 9 * DAY, { current_period_start: iso(t + 8 * DAY), current_period_end: iso(t + 38 * DAY) }) });
  await tickSchedules(db, { baseUrl: 'http://x' } as never, t + 9 * DAY);
  assert.equal((db.prepare("SELECT state FROM schedules WHERE project_id = 'p1'").get() as { state: string }).state, 'active', 'renewed: monitoring resumed without anyone pressing a button');
  assert.equal(store.reserve('o1', null, 'propose_cases', 1000).ok, true, 'AI available again');
});

test('billing scope: Monitoring per project, one per project, separate cancellation, grace counted once, immediate cancellation, charge re-checked at start, intake pause', async () => {
  const { chargeStillValid, handleWebhook } = await import('../billing.js');
  const db = fresh(); const t = Date.now();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p2', 'o1', 'Blog', 'https://blog.example.com/', 'https://blog.example.com', 'monitor', '2026-01-01')").run();
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o2', 'B', '2026-01-01')").run();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('px', 'o2', 'Other', 'https://x.example.com/', 'https://x.example.com', 'monitor', '2026-01-01')").run();
  // the project must belong to the paying workspace
  assert.match(applyEvent(db, { type: 'subscription.active', data: sub('sub_x', 'active', t, { metadata: { org_id: 'o1', project_id: 'px' } }) }), /ignored: monitoring needs a project/);
  // separate subscriptions for distinct projects; each counts only for its own project
  assert.equal(applyEvent(db, { type: 'subscription.active', data: sub('sub_a', 'active', t) }), 'subscription started');
  assert.equal(applyEvent(db, { type: 'subscription.active', data: sub('sub_b', 'active', t, { metadata: { org_id: 'o1', project_id: 'p2' } }) }), 'subscription started');
  assert.equal(currentPlan(db, 'o1', t, 'p1').product.id, 'monitoring');
  assert.equal(currentPlan(db, 'o1', t, 'p2').product.id, 'monitoring');
  assert.equal(currentPlan(db, 'o1', t).product.id, 'website_check', 'a project subscription is not a workspace plan');
  assert.equal(ent(db, 'sub_a').project_id, 'p1');
  // a second subscription for the same project (a race past the checkout check) is recorded and flagged for a refund
  assert.match(applyEvent(db, { type: 'subscription.active', data: sub('sub_a2', 'active', t) }), /duplicate for this project/);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM entitlement_events WHERE kind = 'duplicate'").get() as { n: number }).n, 1);
  // cancelling one project's subscription never touches another's
  assert.equal(applyEvent(db, { type: 'subscription.revoked', data: { id: 'sub_b', modified_at: iso(t + 1) } }), 'revoked');
  assert.equal(currentPlan(db, 'o1', t, 'p2').product.id, 'website_check');
  assert.equal(effectiveStatus(ent(db, 'sub_a')), 'active');
  // grace is counted once from the end of the paid period: a payment retry never extends it
  applyEvent(db, { type: 'subscription.updated', data: sub('sub_a', 'past_due', t + 1000, { current_period_end: iso(t - DAY) }) });
  const g1 = ent(db, 'sub_a').grace_until;
  assert.equal(g1, iso(t - DAY + 7 * DAY));
  applyEvent(db, { type: 'subscription.updated', data: sub('sub_a', 'past_due', t + 2000, { current_period_end: iso(t + 5 * DAY) }) });
  assert.equal(ent(db, 'sub_a').grace_until, g1, 'payment retries never extend the grace period');
  // a verified payment restores it
  applyEvent(db, { type: 'subscription.updated', data: sub('sub_a', 'active', t + 3000, { current_period_end: iso(t + 30 * DAY) }) });
  assert.equal(effectiveStatus(ent(db, 'sub_a')), 'active'); assert.equal(ent(db, 'sub_a').grace_until, null);
  // an immediate cancellation is not a grace case: access ends now even though the period had days left
  applyEvent(db, { type: 'subscription.updated', data: sub('sub_a', 'canceled', t + 4000, { ended_at: iso(t), current_period_end: iso(t + 29 * DAY) }) });
  assert.equal(effectiveStatus(ent(db, 'sub_a')), 'expired');
  // work charged to an entitlement does not start after the entitlement was refunded or revoked
  const id = grantPilot(db, 'o1', 'delivery', 'founder', { credits: 2 });
  assert.equal(chargeStillValid(db, id), true); assert.equal(chargeStillValid(db, null), true, 'free work is not affected');
  db.prepare("UPDATE entitlements SET status = 'revoked' WHERE id = ?").run(id);
  assert.equal(chargeStillValid(db, id), false);
  // webhook intake can be paused on its own (503: the provider retries), without touching checkout
  setSetting(db, 'billing_enabled', '1', 'test'); setSetting(db, 'webhook_intake_paused', '1', 'test');
  const r = await handleWebhook(db, { headers: {} } as never, 'whsec_x');
  assert.equal(r.status, 503);
  assert.equal(db.prepare("SELECT value FROM platform_settings WHERE key = 'checkout_paused'").get(), undefined, 'checkout untouched');
});

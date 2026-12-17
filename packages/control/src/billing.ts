// Entitlements driven by the plan catalog: which product a workspace may use now, what an inspection is charged to,
// and the subscription lifecycle (active → past due with a grace period → expired; cancelled keeps access until the
// paid period ends; revoked ends it at once). Access changes only through a pilot grant by the founder or a verified
// payment-provider webhook — never because a checkout success page was shown. Live billing is off by default.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CATALOG, CATALOG_VERSION, product, type InspectionPlan, type Product, classifyStop, OUR_SIDE } from '@tengvori/core';
import { type Db, newId, now, setting, setSetting, setUnfinishedHook, tx, targetApproval } from './db.js';
import { HttpError, first, html, redirect, readBody, type Reply } from './web.js';
import { button, field, h, page, post, when } from './views.js';
import { audit, orgOf, type Ctx, type Route } from './app.js';
import { atLeast } from './auth.js';
import { isPlatformAdmin } from './admin.js';
import type { ShellInfo } from './shell.js';
import { setGraceCheck } from './aiops.js';

export const GRACE_DAYS = 7;
export interface EntRow { project_id?: string | null; id: string; org_id: string; product_id: Product['id']; kind: 'credit' | 'subscription'; status: string; credits_total: number; credits_used: number; period_start: string | null; period_end: string | null; grace_until: string | null; cancel_at_period_end: number; source: string; external_id: string | null; note: string; created_at: string; provider_updated_at?: string | null }

/** Effective status at `at` (stored status plus the clock). */
export function effectiveStatus(e: Pick<EntRow, 'kind' | 'status' | 'credits_total' | 'credits_used' | 'period_end' | 'grace_until'>, at = Date.now()): 'active' | 'past_due' | 'cancelled' | 'expired' | 'revoked' | 'used' {
  if (e.status === 'revoked' || e.status === 'expired') return e.status;
  if (e.kind === 'credit') return e.credits_used >= e.credits_total ? 'used' : e.period_end && Date.parse(e.period_end) < at ? 'expired' : 'active';
  const end = e.period_end ? Date.parse(e.period_end) : 0;
  if (end >= at) return e.status === 'cancelled' ? 'cancelled' : e.status === 'past_due' ? 'past_due' : 'active';
  if (e.status === 'past_due' && e.grace_until && Date.parse(e.grace_until) >= at) return 'past_due';
  return 'expired';
}
const usable = (s: ReturnType<typeof effectiveStatus>) => s === 'active' || s === 'past_due' || s === 'cancelled';
/** A renewal payment failed and the workspace is in its grace period (policy proposal, pending the founder's approval):
 *  everything already bought stays readable and deterministic checks keep running, but no new AI spending starts. */
export function inGrace(db: Db, orgId: string, at = Date.now()): boolean {
  const st = (db.prepare(`SELECT * FROM entitlements WHERE org_id = ? AND status NOT IN ('revoked','expired')`).all(orgId) as unknown as EntRow[]).map((e) => effectiveStatus(e, at));
  // another paid entitlement in good standing (for example inspection credits) keeps AI available
  return st.includes('past_due') && !st.some((s) => s === 'active' || s === 'cancelled');
}
setGraceCheck((db, orgId) => inGrace(db, orgId));

/** The plan a workspace uses now: the best usable paid entitlement, otherwise the free website check. A subscription
 *  bought for one project (Monitoring) counts only for that project, never for the workspace's other projects. */
export function currentPlan(db: Db, orgId: string, at = Date.now(), projectId: string | null = null): { product: Product; entitlement: EntRow | null } {
  const rows = (db.prepare(`SELECT * FROM entitlements WHERE org_id = ? AND status NOT IN ('revoked','expired') ORDER BY created_at`).all(orgId) as unknown as EntRow[])
    .filter((e) => !e.project_id || e.project_id === projectId);
  const order: Product['id'][] = ['contract', 'monitoring', 'delivery'];
  for (const id of order) for (const e of rows.filter((r) => r.product_id === id)) if (usable(effectiveStatus(e, at)) && (e.kind === 'subscription' || e.credits_used < e.credits_total)) return { product: product(id), entitlement: e };
  return { product: product('website_check'), entitlement: null };
}
/** A job charged to an entitlement may start only while that entitlement is still usable (a refund or revocation
 *  between queueing and running stops it); jobs not charged to anything are free. */
export function chargeStillValid(db: Db, entitlementId: string | null, at = Date.now()): boolean {
  if (!entitlementId) return true;
  const e = db.prepare('SELECT * FROM entitlements WHERE id = ?').get(entitlementId) as EntRow | undefined;
  // a credit this very job used up shows as 'used': that is the paid work being done, not a lapsed plan (phase 1 audit:
  // a one-credit purchase was cancelled at start because its only credit had been charged to it)
  const st = e ? effectiveStatus(e, at) : null;
  return !!e && (usable(st!) || st === 'used') && e.status !== 'revoked';
}
/** An active, past-due or not-yet-ended subscription to `productId` for this project (one per project). */
export const projectSubscription = (db: Db, orgId: string, projectId: string, productId: Product['id'], at = Date.now()) =>
  (db.prepare(`SELECT * FROM entitlements WHERE org_id = ? AND project_id = ? AND product_id = ? AND kind = 'subscription' AND status NOT IN ('revoked','expired')`).all(orgId, projectId, productId) as unknown as EntRow[])
    .find((e) => usable(effectiveStatus(e, at))) ?? null;
/** Plans that use paid features: signed-in checks, API checks, source review, or checks of the buyer's own requirements.
 *  Requirement checks are paid even on public pages (founder decision 2026-12-14, phase 1.6): contract-specific
 *  verification is the product; the generic website preview stays free. */
export const paidFeatures = (plan: InspectionPlan) => !!(plan.access?.length || plan.api?.checks.length || plan.source?.repos.length || plan.cases?.length);
/** A stop caused by Tengvori (worker, network policy, provider) or by the inspection's own time budget: the customer gets a
 *  free recovery run that does not use the included retests (phase 1.6 credit fairness). */
export const platformStop = (stopReason: string | null | undefined) => { const k = classifyStop(stopReason ?? 'completed'); return OUR_SIDE.has(k) || k === 'timeout'; };

/** What a run uses (phase 2.7, stored as jobs.charge_kind): one inspection of a credit or of the month ('base'), one
 *  included retest ('retest'), a free re-run after a stop on Tengvori's side ('recovery'), or nothing (a free check). */
export type ChargeKind = 'base' | 'retest' | 'recovery' | 'free';
export interface Charge { productId: Product['id']; entitlementId: string | null; kind: ChargeKind }
interface ChainJob { id: string; entitlement_id: string | null; product_id: Product['id'] | null; stop_reason: string | null; retest_of: string | null; charge_kind: string | null; state: string; created_at: string }
const chainJob = (db: Db, id: string) => db.prepare('SELECT id, entitlement_id, product_id, stop_reason, retest_of, charge_kind, state, created_at FROM jobs WHERE id = ?').get(id) as ChainJob | undefined;
/** The purchased inspection a retest belongs to: the nearest run up the retest chain that used an inspection (a retest of
 *  a retest belongs to the same purchase; a retest the buyer chose to run as a new inspection starts its own chain). */
export function chainRoot(db: Db, jobId: string): ChainJob | null {
  let j = chainJob(db, jobId);
  for (let i = 0; j && i < 50; i++) {
    if (j.charge_kind === 'base' || !j.retest_of) return j;
    const up = chainJob(db, j.retest_of); if (!up) return j; j = up;
  }
  return j ?? null;
}
const MONTH = 30 * 864e5;
/** Start of the subscription month that contains `at`: the paid period's start; a pilot grant of several months is counted
 *  in 30-day months from its start (a provider period is about a month and is renewed with a new start). */
export function monthStart(e: Pick<EntRow, 'period_start' | 'period_end'>, at = Date.now()): string {
  const s = e.period_start ? Date.parse(e.period_start) : at - MONTH;
  const long = e.period_end ? Date.parse(e.period_end) - s > 35 * 864e5 : false;
  return new Date(long ? s + Math.max(0, Math.floor((at - s) / MONTH)) * MONTH : s).toISOString();
}
/** Inspections of a subscription used this month; one that ended before any check ran does not count. */
const baseUsed = (db: Db, e: EntRow, at = Date.now()) => (db.prepare(`SELECT COUNT(*) n FROM jobs WHERE entitlement_id = ? AND charge_kind = 'base' AND created_at >= ? AND NOT (state IN ('failed','cancelled') AND COALESCE(json_extract(report_json, '$.checksRun'), 0) = 0)`).get(e.id, monthStart(e, at)) as { n: number }).n;
/** Included retests used: per purchased inspection for credits, per month for a subscription. */
const retestsUsed = (db: Db, e: EntRow, rootId: string, at = Date.now()): number => e.kind === 'subscription'
  ? (db.prepare(`SELECT COUNT(*) n FROM jobs WHERE entitlement_id = ? AND charge_kind = 'retest' AND created_at >= ?`).get(e.id, monthStart(e, at)) as { n: number }).n
  : (db.prepare(`SELECT COUNT(*) n FROM jobs WHERE entitlement_id = ? AND charge_kind = 'retest' AND retest_of = ?`).get(e.id, rootId) as { n: number }).n;
/** The retest allowance of the purchase behind `jobId`, for the inspection page: used, limit, whether it is counted per
 *  month or per inspection, and how many inspections are left to run one as a new inspection. Null for a free check. */
export function retestStatus(db: Db, jobId: string, at = Date.now()): { used: number; limit: number; scope: 'month' | 'inspection'; baseLeft: number } | null {
  const root = chainRoot(db, jobId); if (!root?.entitlement_id || !root.product_id) return null;
  const e = db.prepare('SELECT * FROM entitlements WHERE id = ?').get(root.entitlement_id) as EntRow | undefined; if (!e) return null;
  const limit = product(root.product_id).limits.retests;
  const baseLeft = e.kind === 'subscription'
    ? (usable(effectiveStatus(e, at)) ? Math.max(0, product(e.product_id).limits.scheduledPerMonth - baseUsed(db, e, at)) : 0)
    : (db.prepare(`SELECT * FROM entitlements WHERE org_id = ? AND kind = 'credit' AND status NOT IN ('revoked','expired')`).all(e.org_id) as unknown as EntRow[])
      .filter((x) => effectiveStatus(x, at) === 'active').reduce((n, x) => n + x.credits_total - x.credits_used, 0);
  return { used: Math.min(limit, retestsUsed(db, e, root.id, at)), limit, scope: e.kind === 'subscription' ? 'month' : 'inspection', baseLeft };
}
/** The charge an included retest reuses, or null (then a retest needs the buyer's choice to use an inspection):
 *  - recovery: the run being repeated is the latest of its chain and stopped on Tengvori's side (or on its own time
 *    budget): re-run free, once per such stop;
 *  - retest: the purchase was not withdrawn, a subscription is still in its paid period, and the retests of this
 *    inspection (credit) or of this month (subscription) are not used up. */
export function includedRetest(db: Db, retestOf: string | null, at = Date.now()): Charge | null {
  if (!retestOf) return null;
  const of = chainJob(db, retestOf); const root = chainRoot(db, retestOf);
  if (!of || !root?.entitlement_id || !root.product_id) return null;
  const e = db.prepare('SELECT * FROM entitlements WHERE id = ?').get(root.entitlement_id) as EntRow | undefined;
  if (!e || e.status === 'revoked') return null;
  if (e.kind === 'subscription' && !usable(effectiveStatus(e, at))) return null;
  const charge = (kind: ChargeKind): Charge => ({ productId: root.product_id!, entitlementId: root.entitlement_id, kind });
  // insertion order (rowid), not created_at: two runs can start within the same millisecond
  const later = db.prepare(`SELECT 1 FROM jobs WHERE parent_job_id IS NULL AND (id = ? OR retest_of = ?) AND rowid > (SELECT rowid FROM jobs WHERE id = ?)`).get(root.id, root.id, of.id);
  if (['failed', 'partial', 'cancelled'].includes(of.state) && platformStop(of.stop_reason) && !later) return charge('recovery');
  return retestsUsed(db, e, root.id, at) < product(root.product_id).limits.retests ? charge('retest') : null;
}
/** The product whose limits a run gets: an included retest keeps the limits it was bought with, even after the credit is
 *  used or the plan ended (phase 2.6); anything else follows the current plan. */
export const runProduct = (db: Db, orgId: string, projectId: string | null, retestOf: string | null = null): Product => {
  const inc = includedRetest(db, retestOf);
  return inc ? product(inc.productId) : currentPlan(db, orgId, Date.now(), projectId).product;
};
/** Decide what a new inspection is charged to, inside the job transaction. Synthetic targets are always free.
 *  A retest beyond the included ones is refused unless the buyer chose to run it as a new inspection (`useInspection`):
 *  then it uses exactly one inspection of a credit or of the month, like any new inspection. */
/** The charge decision, read-only (run 4 P0): exactly what chargeFor will do for this plan, without using anything. The
 *  inspection preview shows this to the buyer before the start, and chargeFor applies the same decision, so what the
 *  buyer is told and what is charged come from one rule. `refusal` is the error chargeFor would raise. */
export type ChargeDecision = { charge: Charge; why: 'no_paid_checks' | 'synthetic' | 'included_retest' | 'recovery' | 'credit' | 'subscription'; refusal?: { status: number; message: string }; entitlement?: { kind: 'credit' | 'subscription'; left: number; total: number } };
export function decideCharge(db: Db, orgId: string, origin: string, plan: InspectionPlan, retestOf: string | null, projectId: string | null = null, o: { useInspection?: boolean } = {}): ChargeDecision {
  const free: Charge = { productId: 'website_check', entitlementId: null, kind: 'free' };
  if (!paidFeatures(plan)) return { charge: free, why: 'no_paid_checks' };
  if (targetApproval(db, origin)?.kind === 'synthetic') return { charge: free, why: 'synthetic' };
  const inc = includedRetest(db, retestOf);
  if (inc) return { charge: inc, why: inc.kind === 'recovery' ? 'recovery' : 'included_retest' };
  if (retestOf && chainRoot(db, retestOf)?.entitlement_id && !o.useInspection) {
    const st = retestStatus(db, retestOf);
    return { charge: free, why: 'included_retest', refusal: { status: 402, message: st && st.limit > 0
      ? `The ${st.limit} included retests ${st.scope === 'month' ? 'of this month' : 'of this inspection'} are used or the plan has ended. ${st.baseLeft ? `You can run it as a new inspection (${st.baseLeft} left).` : 'No inspection is left to run it as a new one.'}`
      : 'This retest is not included. Start a new inspection.' } };
  }
  const { product: p, entitlement: e } = currentPlan(db, orgId, Date.now(), projectId);
  if (!e) return { charge: free, why: 'credit', refusal: { status: 402, message: 'Checks of your requirements, signed-in pages, APIs and source code need an inspection credit or a plan. During early access they are open to pilot customers: write to hello@tengvori.com.' } };
  const charge: Charge = { productId: p.id, entitlementId: e.id, kind: 'base' };
  if (e.kind === 'credit') {
    const left = (db.prepare('SELECT credits_total - credits_used n FROM entitlements WHERE id = ?').get(e.id) as { n: number }).n;
    return { charge, why: 'credit', entitlement: { kind: 'credit', left, total: e.credits_total }, ...(left > 0 ? {} : { refusal: { status: 402, message: 'The last inspection credit was just used by another inspection.' } }) };
  }
  const usedNow = baseUsed(db, e);
  if (usedNow >= p.limits.scheduledPerMonth) {
    const left = p.limits.retests - retestsUsed(db, e, '');
    return { charge, why: 'subscription', entitlement: { kind: 'subscription', left: 0, total: p.limits.scheduledPerMonth }, refusal: { status: 402, message: `This month's ${p.limits.scheduledPerMonth} inspections are used.${left > 0 ? ` ${left} included retests of them remain this month.` : ''}` } };
  }
  return { charge, why: 'subscription', entitlement: { kind: 'subscription', left: p.limits.scheduledPerMonth - usedNow, total: p.limits.scheduledPerMonth } };
}
export function chargeFor(db: Db, orgId: string, origin: string, plan: InspectionPlan, retestOf: string | null, projectId: string | null = null, o: { useInspection?: boolean } = {}): Charge {
  const d = decideCharge(db, orgId, origin, plan, retestOf, projectId, o);
  if (d.refusal) throw new HttpError(d.refusal.status, d.refusal.message);
  if (d.charge.kind !== 'base') return d.charge;
  const { product: p, entitlement: e } = currentPlan(db, orgId, Date.now(), projectId);
  if (!e || e.id !== d.charge.entitlementId) throw new HttpError(409, 'The plan changed while the inspection was being started. Review it again.');
  if (e.kind === 'credit') {
    // the conditional update is the lock: when two inspections race for the last credit only one row changes
    const r = db.prepare('UPDATE entitlements SET credits_used = credits_used + 1, updated_at = ? WHERE id = ? AND credits_used < credits_total').run(now(), e.id);
    if (Number(r.changes) === 0) throw new HttpError(402, 'The last inspection credit was just used by another inspection.');
  } else if (baseUsed(db, e) >= p.limits.scheduledPerMonth) {
    const left = p.limits.retests - retestsUsed(db, e, '');
    throw new HttpError(402, `This month's ${p.limits.scheduledPerMonth} inspections are used.${left > 0 ? ` ${left} included retests of them remain this month.` : ''}`);
  }
  db.prepare('INSERT INTO entitlement_events (entitlement_id, org_id, kind, detail, at) VALUES (?, ?, ?, ?, ?)').run(e.id, orgId, 'charged', p.id, now());
  return { productId: p.id, entitlementId: e.id, kind: 'base' };
}

/** A one-time credit is given back when its inspection ended before any check ran: it failed on Tengvori's side, its
 *  target or permission check failed at start, or it was cancelled while still waiting. Once per job, recorded as an
 *  entitlement event. Policy switch `billing_credit_restore` (default on: the catalog's "preflight denial charges nothing;
 *  service fault restores the credit"); the founder can turn it off pending a final refund policy. Retests consumed no credit. */
// every failed or cancelled job may give back an unused credit (registered once when this module loads)
setUnfinishedHook((db, jobId, why) => { try { restoreUnusedCredit(db, jobId, why); } catch (e) { console.error('credit restore', jobId, e); } });
// `noRequirementChecks`: the inspection finished but not one buyer requirement was checked (an AI-assisted run whose AI
// stopped, for example on its budget, before proposing any check): only generic checks ran, so the credit is given back
export function restoreUnusedCredit(db: Db, jobId: string, why: string, o: { noRequirementChecks?: boolean } = {}): boolean {
  if (setting(db, 'billing_credit_restore') === '0') return false;
  return tx(db, () => {
    const j = db.prepare('SELECT entitlement_id, charge_kind, parent_job_id, credit_restored_at, report_json, obs_json, state, org_id FROM jobs WHERE id = ?').get(jobId) as { entitlement_id: string | null; charge_kind: string | null; parent_job_id: string | null; credit_restored_at: string | null; report_json: string | null; obs_json: string | null; state: string; org_id: string } | undefined;
    // only a run that used an inspection gives it back (including a retest the buyer ran as a new inspection)
    if (!j?.entitlement_id || j.charge_kind !== 'base' || j.parent_job_id || j.credit_restored_at || !(o.noRequirementChecks ? ['completed', 'partial', 'failed', 'cancelled'] : ['failed', 'cancelled']).includes(j.state)) return false;
    // a report with checks that ran means the work was done: nothing to give back
    if (j.report_json && !o.noRequirementChecks) { const r = JSON.parse(j.report_json) as { checksRun?: number }; if ((r.checksRun ?? 0) > 0) return false; }
    const e = db.prepare('SELECT kind FROM entitlements WHERE id = ?').get(j.entitlement_id) as { kind: string } | undefined;
    if (e?.kind !== 'credit') return false;
    const r = db.prepare('UPDATE entitlements SET credits_used = credits_used - 1, updated_at = ? WHERE id = ? AND credits_used > 0').run(now(), j.entitlement_id);
    if (Number(r.changes) !== 1) return false;
    db.prepare('UPDATE jobs SET credit_restored_at = ? WHERE id = ?').run(now(), jobId);
    db.prepare('INSERT INTO entitlement_events (entitlement_id, org_id, kind, detail, at) VALUES (?, ?, ?, ?, ?)').run(j.entitlement_id, j.org_id, 'restored', `${jobId}: ${why}`.slice(0, 200), now());
    return true;
  });
}

// ── pilot grants (founder) ──
export function grantPilot(db: Db, orgId: string, productId: Product['id'], by: string, o: { credits?: number; months?: number; note?: string }) {
  const p = product(productId);
  if (p.kind === 'free') throw new HttpError(400, 'Choose a paid product.');
  const id = newId(), at = now();
  if (p.kind === 'one_time') db.prepare(`INSERT INTO entitlements (id, org_id, product_id, kind, status, credits_total, period_end, source, note, created_by, created_at, updated_at) VALUES (?, ?, ?, 'credit', 'active', ?, ?, 'pilot', ?, ?, ?, ?)`).run(id, orgId, p.id, Math.max(1, Math.min(20, o.credits ?? 1)), new Date(Date.now() + 365 * 864e5).toISOString(), (o.note ?? '').slice(0, 200), by, at, at);
  else { const end = new Date(Date.now() + Math.max(1, Math.min(12, o.months ?? 1)) * 30 * 864e5).toISOString(); db.prepare(`INSERT INTO entitlements (id, org_id, product_id, kind, status, period_start, period_end, source, note, created_by, created_at, updated_at) VALUES (?, ?, ?, 'subscription', 'active', ?, ?, 'pilot', ?, ?, ?, ?)`).run(id, orgId, p.id, at, end, (o.note ?? '').slice(0, 200), by, at, at); }
  db.prepare('INSERT INTO entitlement_events (entitlement_id, org_id, kind, detail, at) VALUES (?, ?, ?, ?, ?)').run(id, orgId, 'granted', `${p.id} by ${by}`, at);
  return id;
}

// ── payment provider webhooks (Standard Webhooks signatures, as used by Polar) — disabled unless billing is enabled ──
export function verifyWebhook(secret: string, id: string, timestamp: string, body: string, signatures: string, at = Date.now()): boolean {
  if (!secret || !id || !/^\d{9,11}$/.test(timestamp) || Math.abs(at / 1000 - Number(timestamp)) > 300) return false;
  // Standard Webhooks key is base64 after "whsec_"; Polar's own SDKs sign with the secret's UTF-8 bytes. Accept either.
  const keys = [Buffer.from(secret.replace(/^whsec_/, ''), 'base64'), Buffer.from(secret, 'utf8')];
  const expected = keys.map((k) => createHmac('sha256', k).update(`${id}.${timestamp}.${body}`).digest());
  return signatures.split(' ').some((s) => { const [v, sig] = s.split(','); if (v !== 'v1' || !sig) return false; const b = Buffer.from(sig, 'base64'); return expected.some((e) => b.length === e.length && timingSafeEqual(b, e)); });
}
interface Evt { type: string; data: Record<string, unknown> }
/** Apply one verified event. Product ids map through the founder-set table; workspaces through checkout metadata. */
export function applyEvent(db: Db, e: Evt, o: { map?: Record<string, Product['id']>; source?: 'polar' | 'polar-sandbox' } = {}): string {
  const map = o.map ?? JSON.parse(setting(db, 'billing_products') ?? '{}') as Record<string, Product['id']>; const sandbox = o.source === 'polar-sandbox' ? 1 : 0;
  const d = e.data; const meta = (d.metadata ?? {}) as Record<string, unknown>;
  const orgId = typeof meta.org_id === 'string' ? meta.org_id : null;
  const projectId = typeof meta.project_id === 'string' ? meta.project_id : null;
  const productId = map[String(d.product_id ?? (d.product as { id?: string } | undefined)?.id ?? '')];
  const ext = String(d.id ?? '');
  const ent = ext ? db.prepare('SELECT * FROM entitlements WHERE external_id = ?').get(ext) as EntRow | undefined : undefined;
  const at = now();
  // The provider's own modification time orders events: a retry delivered late must not undo a newer state, and a
  // revocation is final for that subscription (a renewal is a new subscription with a new id).
  const modified = typeof d.modified_at === 'string' ? d.modified_at : typeof d.created_at === 'string' ? d.created_at : null;
  if (e.type.startsWith('subscription.') && ent) {
    if (ent.status === 'revoked') return 'ignored: revoked is final';
    if (modified && ent.provider_updated_at && Date.parse(modified) < Date.parse(ent.provider_updated_at)) return 'ignored: older than the stored state';
  }
  const customer = typeof d.customer_id === 'string' ? d.customer_id : typeof (d.customer as { id?: unknown } | undefined)?.id === 'string' ? String((d.customer as { id: string }).id) : null;
  const stamp = (id: string) => { if (modified) db.prepare('UPDATE entitlements SET provider_updated_at = ? WHERE id = ?').run(modified, id); if (customer) db.prepare('UPDATE entitlements SET customer_id = ? WHERE id = ? AND customer_id IS NULL').run(customer, id); };
  switch (e.type) {
    case 'order.paid': {
      if (d.subscription_id) return 'ignored: subscription order';
      if (!orgId || !productId || product(productId).kind !== 'one_time') return 'ignored: unknown workspace or product';
      if (ent) return 'duplicate order';
      if (ext && db.prepare('SELECT 1 FROM billing_refunds WHERE order_id = ?').get(ext)) return 'ignored: refunded before it arrived';
      const cid = newId();
      db.prepare(`INSERT INTO entitlements (id, org_id, product_id, kind, status, credits_total, period_end, source, sandbox, external_id, created_at, updated_at) VALUES (?, ?, ?, 'credit', 'active', 1, ?, 'polar', ?, ?, ?, ?)`).run(cid, orgId, productId, new Date(Date.now() + 365 * 864e5).toISOString(), sandbox, ext, at, at);
      stamp(cid);
      return 'credit added';
    }
    case 'order.refunded': {
      // a refund can overtake its own order: remember it so the late order never becomes a credit
      if (!ent && ext) { db.prepare('INSERT OR IGNORE INTO billing_refunds (order_id, received_at) VALUES (?, ?)').run(ext, at); return 'refund remembered before its order'; }
      if (!ent || ent.kind !== 'credit') return 'ignored';
      const rv = db.prepare(`UPDATE entitlements SET status = 'revoked', updated_at = ? WHERE id = ? AND credits_used < credits_total`).run(at, ent.id);
      // visible in the customer's payment history (phase 1.6 refund visibility)
      db.prepare('INSERT INTO entitlement_events (entitlement_id, org_id, kind, detail, at) VALUES (?, ?, ?, ?, ?)').run(ent.id, ent.org_id, 'refunded', Number(rv.changes) ? 'refunded by the payment provider; the credit was withdrawn' : 'refunded by the payment provider; the credit had already been used', at);
      return 'credit revoked if unused';
    }
    case 'subscription.created': case 'subscription.active': case 'subscription.updated': case 'subscription.uncanceled': {
      const status = String(d.status ?? '');
      const start = typeof d.current_period_start === 'string' ? d.current_period_start : null, end = typeof d.current_period_end === 'string' ? d.current_period_end : null;
      const cancel = d.cancel_at_period_end === true ? 1 : 0;
      // an immediate cancellation (the provider ended it) is not a grace case: access ends now
      const endedNow = status === 'canceled' && typeof d.ended_at === 'string' && Date.parse(d.ended_at) <= Date.now();
      const stored = endedNow ? 'expired' : status === 'active' || status === 'trialing' ? (cancel ? 'cancelled' : 'active') : status === 'past_due' || status === 'unpaid' ? 'past_due' : status === 'canceled' ? 'cancelled' : null;
      if (!stored) return `ignored: status ${status}`;
      // grace only for a failed renewal, counted once from the end of the paid period: payment retries never extend it
      const grace = stored !== 'past_due' ? null : ent?.status === 'past_due' && ent.grace_until ? ent.grace_until : end ? new Date(Date.parse(end) + GRACE_DAYS * 864e5).toISOString() : null;
      if (ent) { db.prepare('UPDATE entitlements SET status = ?, period_start = ?, period_end = ?, grace_until = ?, cancel_at_period_end = ?, updated_at = ? WHERE id = ?').run(stored, start, end, grace, cancel, at, ent.id); stamp(ent.id); return `subscription ${stored}`; }
      if (!orgId || !productId || product(productId).kind !== 'subscription' || stored !== 'active') return 'ignored: not an active subscription for a known workspace and product';
      // a per-project subscription is bound to a project of the paying workspace, fixed here and never moved
      if (product(productId).features.scheduled && !(projectId && db.prepare('SELECT 1 FROM projects WHERE id = ? AND org_id = ?').get(projectId, orgId))) return 'ignored: monitoring needs a project of this workspace';
      const dup = projectId ? projectSubscription(db, orgId, projectId, productId) : null;
      const nid = newId();
      db.prepare(`INSERT INTO entitlements (id, org_id, project_id, product_id, kind, status, period_start, period_end, source, sandbox, external_id, note, created_at, updated_at) VALUES (?, ?, ?, ?, 'subscription', 'active', ?, ?, 'polar', ?, ?, ?, ?, ?)`)
        .run(nid, orgId, product(productId).features.scheduled ? projectId : null, productId, start, end, sandbox, ext, dup ? `duplicate of ${dup.id}: refund one` : '', at, at);
      stamp(nid);
      if (dup) db.prepare('INSERT INTO entitlement_events (entitlement_id, org_id, kind, detail, at) VALUES (?, ?, ?, ?, ?)').run(nid, orgId, 'duplicate', `same project as ${dup.id}; refund needed`, at);
      return dup ? 'subscription started (duplicate for this project: refund one)' : 'subscription started';
    }
    case 'subscription.canceled': if (!ent) return 'ignored'; db.prepare(`UPDATE entitlements SET status = 'cancelled', cancel_at_period_end = 1, updated_at = ? WHERE id = ?`).run(at, ent.id); stamp(ent.id); return 'cancelled at period end';
    case 'subscription.revoked': if (!ent) return 'ignored'; db.prepare(`UPDATE entitlements SET status = 'revoked', updated_at = ? WHERE id = ?`).run(at, ent.id); stamp(ent.id); return 'revoked';
    default: return 'ignored: event type';
  }
}
export async function handleWebhook(db: Db, req: import('node:http').IncomingMessage, secret: string, sandbox?: PolarApi): Promise<Reply> {
  // live events need live billing on; sandbox events only a sandbox configuration (entitlements marked polar-sandbox)
  if (!secret || (sandbox ? sandbox.mode !== 'sandbox' : setting(db, 'billing_enabled') !== '1')) throw new HttpError(404, 'There is no such page.');
  // incident switch for intake only: the provider retries refused deliveries and reconciliation recovers the rest
  if (setting(db, 'webhook_intake_paused') === '1') return { status: 503, headers: { 'content-type': 'text/plain', 'retry-after': '600' }, body: 'intake paused' };
  const body = (await readBody(req, 256 * 1024)).toString('utf8');
  const id = String(req.headers['webhook-id'] ?? ''), ts = String(req.headers['webhook-timestamp'] ?? ''), sig = String(req.headers['webhook-signature'] ?? '');
  if (!verifyWebhook(secret, id, ts, body, sig)) throw new HttpError(401, 'bad signature');
  const done = db.prepare('SELECT result FROM billing_webhooks WHERE id = ?').get(id) as { result: string } | undefined;
  if (done) return { status: 200, headers: { 'content-type': 'text/plain' }, body: 'duplicate' };
  const evt = JSON.parse(body) as Evt;
  const opts = sandbox ? { map: Object.fromEntries(Object.entries(sandbox.products).map(([k, v]) => [v, k as Product['id']])), source: 'polar-sandbox' as const } : {};
  const result = tx(db, () => { const r = applyEvent(db, evt, opts); db.prepare('INSERT INTO billing_webhooks (id, type, received_at, result) VALUES (?, ?, ?, ?)').run(id, String(evt.type).slice(0, 60), now(), r.slice(0, 120)); return r; });
  return { status: 200, headers: { 'content-type': 'text/plain' }, body: result };
}

/**
 * Reconciliation after downtime: read recent orders and subscriptions from the payment provider and apply them as
 * events. Everything goes through applyEvent, so duplicates are no-ops, late states never undo newer ones, revocations
 * stay final and refunds are honoured. Live accounts are read only while live billing is on.
 */
export async function reconcileBilling(db: Db, pc: PolarApi, fetchImpl: typeof fetch = fetch): Promise<{ applied: number; results: Record<string, number>; error?: string }> {
  if (pc.mode === 'live' && setting(db, 'billing_enabled') !== '1') return { applied: 0, results: {}, error: 'live billing is off' };
  const map: Record<string, Product['id']> = pc.mode === 'sandbox'
    ? Object.fromEntries(Object.entries(pc.products).map(([k, v]) => [v, k as Product['id']]))
    : { ...Object.fromEntries(Object.entries(pc.products).map(([k, v]) => [v, k as Product['id']])), ...JSON.parse(setting(db, 'billing_products') ?? '{}') };
  const source = pc.mode === 'sandbox' ? 'polar-sandbox' as const : 'polar' as const;
  const get = async (path: string) => {
    const r = await fetchImpl(`${pc.api}${path}`, { headers: { authorization: `Bearer ${pc.token}` }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return ((await r.json()) as { items?: Record<string, unknown>[] }).items ?? [];
  };
  const results: Record<string, number> = {}; let applied = 0;
  const run = (e: Evt) => { const r = tx(db, () => applyEvent(db, e, { map, source })); results[r] = (results[r] ?? 0) + 1; if (!/^(ignored|duplicate)/.test(r)) applied++; };
  try {
    for (const o of await get('/orders/?limit=100&sorting=-created_at')) {
      const st = String(o.status ?? '');
      if (st === 'refunded') run({ type: 'order.refunded', data: o });
      else if (st === 'paid' && !o.subscription_id) run({ type: 'order.paid', data: o });
    }
    for (const sub of await get('/subscriptions/?limit=100&sorting=-started_at')) {
      run({ type: sub.status === 'canceled' && sub.ended_at ? 'subscription.revoked' : 'subscription.updated', data: sub });
    }
  } catch (e) { return { applied, results, error: (e as Error).message.slice(0, 200) }; }
  setSetting(db, 'billing_reconciled_at', now(), null);
  return { applied, results };
}

/** New purchases: live billing on and checkout not paused, or the founder's own sandbox tests while live billing is off. */
const checkoutOpen = (c: Ctx, pc: PolarApi | undefined) => !!pc && ((setting(c.db, 'billing_enabled') === '1' && pc.mode === 'live' && setting(c.db, 'checkout_paused') !== '1') || (pc.mode === 'sandbox' && isPlatformAdmin(c.db, c.user!.id)));
const PLAN_LABEL = (p: Product, lang: 'en' | 'mn' = 'en') => `${p.name[lang]}${p.priceUsd ? ` · $${p.priceUsd}${p.interval ? (lang === 'mn' ? '/сар' : '/month') : ''}` : lang === 'mn' ? ' · үнэгүй' : ' · free'}`;
/** Payment provider API access: sandbox (tests) or live; product ids per catalog plan. */
export interface PolarApi { mode: 'sandbox' | 'live'; api: string; token: string; products: { delivery: string; contract: string; monitoring: string }; webhookSecret?: string }

export const BILLING_ROUTES: Route[] = [
  // the plan, usage and billing page lives in billingui.ts
  { method: 'GET', path: /^\/billing\/checkout\/([a-z_]{3,20})$/, need: 'user', handler: (c) => {
    const pc = c.cfg.polarApi; const open = checkoutOpen(c, pc);
    if (!open || !pc) return html(page(c.l('Not on sale yet', 'Хараахан зарагдаагүй'), `<div class="narrow"><h1>${c.l('Not on sale yet.', 'Хараахан зарагдаагүй.')}</h1><p class="lead">${c.l('Paid inspections open after our early-access pilots. Write to hello@tengvori.com to join a pilot.', 'Төлбөртэй шалгалт эрт хандалтын pilot-ын дараа нээгдэнэ. Pilot-д орохыг хүсвэл hello@tengvori.com руу бичнэ үү.')}</p></div>`, c.nav(), c.msg));
    const prod = CATALOG.find((p) => p.id === c.params[0] && p.kind !== 'free'); if (!prod || !pc.products[prod.id as keyof PolarApi['products']]) throw new HttpError(404, 'There is no such plan.');
    const { orgId, role } = orgOf(c); if (!atLeast(role, 'admin')) throw new HttpError(403, c.l('Only workspace admins can buy.', 'Зөвхөн workspace-ийн админ худалдан авна.'));
    // what is bought, for which project and at what price is shown before the provider's page opens
    const projects = prod.features.scheduled ? (c.db.prepare('SELECT id, name, origin FROM projects WHERE org_id = ? AND archived_at IS NULL ORDER BY created_at').all(orgId) as { id: string; name: string; origin: string }[]).filter((p) => !projectSubscription(c.db, orgId, p.id, prod.id)) : [];
    if (prod.features.scheduled && !projects.length) throw new HttpError(409, c.l('Every project already has Monitoring, or there is no project yet.', 'Бүх төсөлд Monitoring аль хэдийн байна, эсвэл төсөл алга.'));
    const pick = c.url.searchParams.get('project');
    return html(page(c.l('Confirm your purchase', 'Худалдан авалтаа баталгаажуулах'), `<div class="narrow"><h1>${c.l('Confirm your purchase.', 'Худалдан авалтаа баталгаажуулна уу.')}</h1>
<p class="lead">${h(PLAN_LABEL(prod, c.lang))}</p>${post(`/billing/checkout/${prod.id}`, c.token, `${prod.features.scheduled ? `<label class="field"><span>${c.l('Project to monitor (one subscription per project)', 'Хянах төсөл (төсөл бүрт нэг захиалга)')}</span><select name="project" required>${projects.map((p) => `<option value="${h(p.id)}"${p.id === pick ? ' selected' : ''}>${h(p.name)} · ${h(p.origin)}</option>`).join('')}</select></label>` : ''}
<input type="hidden" name="price" value="${prod.priceUsd ?? 0}">${button(c.l('Continue to payment', 'Төлбөр рүү үргэлжлүүлэх'), 'btn btn-dark')}`)}
<p class="muted small">${c.l('The payment provider shows the final amount and taxes. Access starts when the provider confirms the payment, not when its page closes.', 'Төлбөрийн үйлчилгээ эцсийн дүн, татварыг харуулна. Эрх нь төлбөрийг баталгаажуулсны дараа эхэлнэ.')}</p></div>`, c.nav(), c.msg));
  } },
  { method: 'POST', path: /^\/billing\/checkout\/([a-z_]{3,20})$/, need: 'user', handler: async (c) => {
    // Pausing checkout (a commercial incident) is separate from webhook intake, so existing subscriptions stay in sync.
    const pc = c.cfg.polarApi; const open = checkoutOpen(c, pc); const sandboxTest = pc?.mode === 'sandbox';
    if (open && pc) {
      const prod = CATALOG.find((p) => p.id === c.params[0] && p.kind !== 'free');
      const pid = prod ? pc.products[prod.id as keyof PolarApi['products']] : undefined; if (!prod || !pid) throw new HttpError(404, 'There is no such plan.');
      const { orgId, role } = orgOf(c); if (!atLeast(role, 'admin')) throw new HttpError(403, c.l('Only workspace admins can buy.', 'Зөвхөн workspace-ийн админ худалдан авна.'));
      // the price the buyer confirmed must still be the catalog price
      if (Number(first(c.form, 'price')) !== (prod.priceUsd ?? 0)) throw new HttpError(409, c.l('The price changed. Review it again.', 'Үнэ өөрчлөгдсөн. Дахин шалгана уу.'));
      let projectId: string | null = null;
      if (prod.features.scheduled) {
        projectId = first(c.form, 'project');
        if (!c.db.prepare('SELECT 1 FROM projects WHERE id = ? AND org_id = ? AND archived_at IS NULL').get(projectId, orgId)) throw new HttpError(400, c.l('Choose one of your projects.', 'Өөрийн төслөөс сонгоно уу.'));
        if (projectSubscription(c.db, orgId, projectId, prod.id)) throw new HttpError(409, c.l('This project already has Monitoring.', 'Энэ төсөлд Monitoring аль хэдийн байна.'));
      }
      const r = await fetch(`${pc.api}/checkouts/`, { method: 'POST', headers: { authorization: `Bearer ${pc.token}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000), body: JSON.stringify({ products: [pid], customer_email: c.user!.email, metadata: { org_id: orgId, ...(projectId ? { project_id: projectId } : {}) }, success_url: `${c.cfg.baseUrl}/billing/success?checkout_id={CHECKOUT_ID}` }) });
      const j = await r.json() as { url?: string }; if (!r.ok || !j.url?.startsWith('https://')) throw new HttpError(502, 'The payment provider did not open a checkout.');
      audit(c, orgId, sandboxTest ? 'billing.checkout.sandbox' : 'billing.checkout', `${c.params[0]!}${projectId ? ` ${projectId}` : ''}`);
      return { status: 303, headers: { location: j.url }, body: '' };
    }
    if (!open) return html(page(c.l('Not on sale yet', 'Хараахан зарагдаагүй'), `<div class="narrow"><h1>${c.l('Not on sale yet.', 'Хараахан зарагдаагүй.')}</h1><p class="lead">${c.l('Paid inspections open after our early-access pilots. Write to hello@tengvori.com to join a pilot.', 'Төлбөртэй шалгалт эрт хандалтын pilot-ын дараа нээгдэнэ. Pilot-д оролцохыг хүсвэл hello@tengvori.com хаягаар бичнэ үү.')}</p></div>`, c.nav('billing')));
    throw new HttpError(503, 'Checkout is not configured.');
  } },
  { method: 'POST', path: /^\/billing\/portal$/, need: 'user', handler: async (c) => {
    const { orgId, role } = orgOf(c); if (!atLeast(role, 'admin')) throw new HttpError(403, c.l('Only workspace admins can manage billing.', 'Зөвхөн workspace-ийн админ төлбөр удирдана.'));
    const url = await portalUrl(c.db, c.cfg.polarApi, orgId).catch(() => null);
    if (!url) throw new HttpError(409, c.l('There is no purchase to manage yet.', 'Удирдах худалдан авалт хараахан алга.'));
    audit(c, orgId, 'billing.portal', '');
    return { status: 303, headers: { location: url }, body: '' };
  } },
  { method: 'GET', path: /^\/billing\/success$/, need: 'user', handler: (c) => {
    // the real state of the purchase, refreshed until the provider's verified webhook arrives (phase 1.6 checkout recovery)
    const { orgId } = orgOf(c);
    const since = (c.db.prepare(`SELECT at FROM audit WHERE org_id = ? AND action IN ('billing.checkout','billing.checkout.sandbox') ORDER BY at DESC LIMIT 1`).get(orgId) as { at: string } | undefined)?.at ?? new Date(Date.now() - 864e5).toISOString();
    const got = c.db.prepare(`SELECT product_id FROM entitlements WHERE org_id = ? AND source = 'polar' AND created_at >= ? ORDER BY created_at DESC LIMIT 1`).get(orgId, since) as { product_id: string } | undefined;
    const body = got
      ? `<h1>${c.l('Payment confirmed.', 'Төлбөр баталгаажлаа.')}</h1><p class="lead">${c.l('Your access is active.', 'Таны хандалт идэвхжлээ.')}</p>`
      : `<h1>${c.l('Thank you.', 'Баярлалаа.')}</h1><p class="lead">${c.l('Waiting for the payment provider to confirm the payment, usually within a minute. This page refreshes by itself and does not activate anything on its own. If you closed the payment page before paying, continue from Billing.', 'Төлбөрийн үйлчилгээ төлбөрийг баталгаажуулахыг хүлээж байна, ихэвчлэн нэг минутын дотор. Энэ хуудас өөрөө шинэчлэгдэх бөгөөд юуг ч өөрөө идэвхжүүлэхгүй. Төлөхөөс өмнө төлбөрийн хуудсыг хаасан бол Төлбөр хэсгээс үргэлжлүүлнэ үү.')}</p><meta http-equiv="refresh" content="5">`;
    return html(page(c.l('Payment', 'Төлбөр'), `<div class="narrow">${body}<p><a class="btn ghost" href="/plan">${c.l('Open billing', 'Төлбөр хэсгийг нээх')}</a></p></div>`, c.nav('plan'), c.msg));
  } },
];

/** Founder panel: pilot grants and the entitlements in force. */
export function billingPanel(db: Db, token: string): string {
  const rows = db.prepare(`SELECT e.*, (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = e.org_id AND m.role = 'owner' LIMIT 1) AS owner FROM entitlements e ORDER BY e.created_at DESC LIMIT 30`).all() as unknown as (EntRow & { owner: string | null })[];
  const opts = CATALOG.filter((p) => p.kind !== 'free').map((p) => `<option value="${p.id}">${h(PLAN_LABEL(p))}</option>`).join('');
  const paused = setting(db, 'checkout_paused') === '1', intakePaused = setting(db, 'webhook_intake_paused') === '1';
  return `<section class="card"><h2>Plans and pilots</h2><p class="muted small">Live billing is ${setting(db, 'billing_enabled') === '1' ? '<strong>on</strong>' : 'off'}. Checkout is ${paused ? '<strong>paused</strong> (payment events are still received)' : 'open when live billing is on'}. Last reconciliation: ${h(setting(db, 'billing_reconciled_at') ?? 'never')}. Catalog ${h(CATALOG_VERSION)}.</p>
${post('/admin/checkout', token, `<input type="hidden" name="paused" value="${paused ? '0' : '1'}">${button(paused ? 'Resume checkout' : 'Pause checkout', 'btn ghost small')}`, 'inline')}
${post('/admin/intake', token, `<input type="hidden" name="paused" value="${intakePaused ? '0' : '1'}">${button(intakePaused ? 'Resume webhook intake' : 'Pause webhook intake (incident only)', 'btn ghost small')}`, 'inline')}
${post('/admin/pilot', token, `${field('Workspace owner email', 'email', { type: 'email', max: 254 })}<select name="product" aria-label="Product">${opts}</select> ${field('Inspections (one-time) or months (monitoring)', 'qty', { value: '1', max: 2 })}${field('Note', 'note', { max: 200 })}${button('Grant pilot access', 'btn small')}`, 'aiform')}
${rows.length ? `<table class="mini"><tr><th>Workspace</th><th>Product</th><th>Status</th><th>Use</th><th>Source</th><th></th></tr>${rows.map((r) => `<tr><td>${h(r.owner ?? r.org_id)}</td><td>${h(r.product_id)}</td><td>${h(effectiveStatus(r))}</td><td>${r.kind === 'credit' ? `${r.credits_used}/${r.credits_total}` : `until ${h((r.period_end ?? '').slice(0, 10))}`}</td><td>${h(r.source)}</td><td>${effectiveStatus(r) !== 'revoked' ? post('/admin/pilot/revoke', token, `<input type="hidden" name="id" value="${h(r.id)}">${button('Revoke', 'linklike')}`, 'inline') : ''}</td></tr>`).join('')}</table>` : '<p class="muted small">No paid or pilot access yet.</p>'}</section>`;
}
export function adminGrant(c: Ctx) {
  const u = c.db.prepare('SELECT m.org_id FROM users u JOIN memberships m ON m.user_id = u.id AND m.role = \'owner\' WHERE u.email = ?').get(first(c.form, 'email').trim().toLowerCase()) as { org_id: string } | undefined;
  if (!u) throw new HttpError(400, 'No workspace owner with that email.');
  const pid = first(c.form, 'product') as Product['id'];
  if (!CATALOG.some((p) => p.id === pid)) throw new HttpError(400, 'Unknown product.');
  const q = Number(first(c.form, 'qty') || '1');
  return grantPilot(c.db, u.org_id, pid, c.user!.id, { credits: q, months: q, note: first(c.form, 'note') });
}
export const adminRevoke = (c: Ctx) => c.db.prepare(`UPDATE entitlements SET status = 'revoked', updated_at = ? WHERE id = ?`).run(now(), first(c.form, 'id'));
export { redirect };

/** The sidebar plan card and workspace name, from real entitlement data only (no invented renewal or usage). */
export function shellInfo(db: Db, userId: string, lang: 'en' | 'mn'): ShellInfo | undefined {
  const m = db.prepare('SELECT m.org_id, m.role, o.name FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? ORDER BY (m.org_id = (SELECT current_org_id FROM users WHERE id = ?)) DESC, m.created_at LIMIT 1').get(userId, userId) as { org_id: string; role: string; name: string } | undefined;
  if (!m) return undefined;
  const mn = lang === 'mn', l = (en: string, x: string) => (mn ? x : en);
  const { product: p, entitlement: e } = currentPlan(db, m.org_id);
  const name = mn ? p.name.mn : p.name.en;
  if (!e) return { workspace: m.name, role: m.role, plan: { name, state: 'free', line: l('Public website preview only', 'Зөвхөн нийтийн вэбсайтын урьдчилсан шалгалт'), meter: null } };
  const st = effectiveStatus(e);
  const state = st === 'past_due' ? 'past_due' : e.cancel_at_period_end || st === 'cancelled' ? 'cancelled' : 'active';
  if (e.kind === 'credit') {
    const left = Math.max(0, e.credits_total - e.credits_used);
    return { workspace: m.name, role: m.role, plan: { name, state, line: l(`${left} of ${e.credits_total} inspection credit(s) left`, `${e.credits_total}-аас ${left} шалгалтын кредит үлдсэн`), meter: e.credits_total ? (e.credits_used / e.credits_total) * 100 : null } };
  }
  const end = e.period_end ? e.period_end.slice(0, 10) : null;
  return { workspace: m.name, role: m.role, plan: { name, state, line: end ? (e.cancel_at_period_end ? l(`Ends ${end}`, `${end}-нд дуусна`) : l(`Paid through ${end}`, `${end} хүртэл төлсөн`)) : l('Subscription active', 'Захиалга идэвхтэй'), meter: null } };
}

/** Founder switch: pause or resume new checkouts. Webhook intake and reconciliation keep running either way. */
export const adminCheckout = (c: Ctx) => setSetting(c.db, 'checkout_paused', first(c.form, 'paused') === '1' ? '1' : '0', c.user!.id);
/** Founder incident switch: refuse webhook deliveries (503, the provider retries) without touching checkout; reconcile after. */
export const adminIntake = (c: Ctx) => setSetting(c.db, 'webhook_intake_paused', first(c.form, 'paused') === '1' ? '1' : '0', c.user!.id);

/** Open the payment provider's customer portal for this workspace (subscriptions, payment methods, receipts and invoices,
 *  cancellation and reactivation are managed there). Needs a verified purchase that carried the provider's customer id. */
export async function portalUrl(db: Db, pc: PolarApi | undefined, orgId: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (!pc) return null;
  const e = db.prepare(`SELECT customer_id FROM entitlements WHERE org_id = ? AND customer_id IS NOT NULL AND source IN ('polar', 'polar-sandbox') AND sandbox = ? ORDER BY created_at DESC LIMIT 1`).get(orgId, pc.mode === 'sandbox' ? 1 : 0) as { customer_id: string } | undefined;
  if (!e) return null;
  const r = await fetchImpl(`${pc.api}/customer-sessions/`, { method: 'POST', headers: { authorization: `Bearer ${pc.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ customer_id: e.customer_id }), signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({})) as { customer_portal_url?: string };
  return r.ok && typeof j.customer_portal_url === 'string' && j.customer_portal_url.startsWith('https://') ? j.customer_portal_url : null;
}

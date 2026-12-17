// The inspection preview (run 4 P0): one read-only, server-side answer to "what will this start run and what will it
// cost", built from the same plan composition (composePlan) and the same charge decision (decideCharge) that the start
// itself uses. Every screen that states a cost — the live plan, the review step, the final confirmation, the start button,
// the retest buttons — reads it, and the start compares the terms the buyer saw with the terms in force, so a buyer who
// was shown a free inspection can never silently use a paid credit.
import { createHash } from 'node:crypto';
import type { InspectionPlan, ScopeGrant } from '@tengvori/core';
import type { Db } from './db.js';
import { composePlan, signedInFor, type Config, type Ctx } from './app.js';
import { projectRequirements } from './documents.js';
import { readiness, type Readiness } from './checks.js';
import { decideCharge, type ChargeDecision } from './billing.js';
import { product } from '@tengvori/core';

export interface InspectionPreview {
  kind: 'new' | 'fresh_retest' | 'repeat';
  /** the run is the free website preview: requirement checks, signed-in roles, API and source are held back */
  noCharge: boolean;
  freeWhy: 'website_preview' | 'none_ready' | 'not_paid_plan' | 'synthetic' | 'recovery' | 'included_retest' | null;
  decision: ChargeDecision;
  credits: 0 | 1;
  productName: { en: string; mn: string } | null;
  left: number | null;
  after: number | null;
  monthly: boolean;
  readiness: Readiness | null;
  cases: number; roles: string[]; apiChecks: number; repos: number;
  mutations: number;
  /** a digest of everything above that decides the cost: the start refuses when it differs from what the buyer saw */
  terms: string;
}

export function inspectionPreview(db: Db, cfg: Config, p: { id: string; org_id: string; origin: string }, grant: ScopeGrant, o: { retestOf?: string | null; repeat?: boolean; useInspection?: boolean } = {}): InspectionPreview {
  const retestOf = o.retestOf ?? null;
  let plan: InspectionPlan, noCharge = false, rd: Readiness | null = null;
  if (retestOf && o.repeat) {
    // a repeat runs the frozen plan of that inspection (repeatJob)
    const src = db.prepare('SELECT plan_id FROM jobs WHERE id = ? AND project_id = ?').get(retestOf, p.id) as { plan_id: string } | undefined;
    plan = src ? JSON.parse((db.prepare('SELECT plan_json FROM plans WHERE id = ?').get(src.plan_id) as { plan_json: string }).plan_json) as InspectionPlan : composePlan(db, p, [], { access: [], requirements: [] }, { noCharge: true, revision: 0, obligations: false }).plan;
  } else {
    // the same rule as the start route: without a runnable requirement check, or without a paid plan, the run is the free preview
    if (!retestOf) { rd = readiness(db, cfg, p, grant); noCharge = !rd.chargeable || rd.freePreview; }
    plan = composePlan(db, p, projectRequirements(db, cfg, p.id), signedInFor(db, cfg, p, grant, retestOf), { noCharge, revision: 0, obligations: false }).plan;
  }
  const decision: ChargeDecision = noCharge ? { charge: { productId: 'website_check', entitlementId: null, kind: 'free' }, why: 'no_paid_checks' } : decideCharge(db, p.org_id, p.origin, plan, retestOf, p.id, { useInspection: !!o.useInspection });
  const credits: 0 | 1 = decision.charge.kind === 'base' && !decision.refusal ? 1 : 0;
  const left = decision.entitlement?.left ?? null;
  const freeWhy: InspectionPreview['freeWhy'] = decision.charge.kind === 'recovery' ? 'recovery' : decision.charge.kind === 'retest' ? 'included_retest'
    : decision.charge.kind !== 'free' ? null : decision.why === 'synthetic' ? 'synthetic'
    : rd && rd.freePreview && rd.ready > 0 ? 'not_paid_plan' : rd && rd.total > 0 && rd.ready === 0 ? 'none_ready' : 'website_preview';
  const pv = {
    kind: (retestOf ? (o.repeat ? 'repeat' : 'fresh_retest') : 'new') as InspectionPreview['kind'], noCharge, freeWhy, decision, credits,
    productName: decision.charge.kind === 'free' ? null : product(decision.charge.productId as Parameters<typeof product>[0]).name,
    left, after: left === null ? null : left - credits, monthly: decision.entitlement?.kind === 'subscription', readiness: rd,
    cases: plan.cases?.length ?? 0, roles: (plan.access ?? []).map((a) => a.role), apiChecks: plan.api?.checks.length ?? 0, repos: plan.source?.repos.length ?? 0,
    mutations: (grant.writes?.length ?? 0) + (grant.controls?.length ?? 0),
  };
  // the terms bind everything the buyer was told that decides what is used (run 4 P0/P1): charge kind, product,
  // entitlement and its balance before and after, the permission version, and the exact plan contents that make a run paid
  const material = { kind: pv.kind, noCharge, charge: decision.charge, refusal: decision.refusal?.message ?? '', credits, left, total: decision.entitlement?.total ?? null,
    grant: [grant.id, grant.version], reqs: plan.requirements.map((q) => `${q.id}:${q.statement.length}`).sort(), cases: (plan.cases ?? []).map((x) => x.id).sort(),
    roles: pv.roles, api: (plan.api?.checks ?? []).map((x) => x.id).sort(), repos: (plan.source?.repos ?? []).map((r) => `${r.owner}/${r.name}@${r.sha}`).sort(), mutations: pv.mutations,
    ready: rd?.ready ?? null, total_reqs: rd?.total ?? null };
  const terms = createHash('sha256').update(JSON.stringify(material)).digest('base64url').slice(0, 22);
  return { ...pv, terms };
}

/** The cost in words, from the preview only (EN/MN). */
export function costText(c: Ctx, pv: InspectionPreview): string {
  if (pv.decision.refusal) return c.l(`This cannot start: ${pv.decision.refusal.message}`, `Эхлүүлэх боломжгүй: ${pv.decision.refusal.message}`);
  const n = pv.readiness?.total ?? 0;
  switch (pv.freeWhy) {
    case 'synthetic': return c.l('Free: the built-in synthetic demo never uses a credit.', 'Үнэгүй: туршилтын демо хэзээ ч кредит зарцуулахгүй.');
    case 'recovery': return c.l('Free: the earlier run stopped on our side, so this run uses no credit and no included retest.', 'Үнэгүй: өмнөх ажил манай талын шалтгаанаар зогссон тул кредит, багцын дахин шалгалт зарцуулахгүй.');
    case 'included_retest': return c.l('Included retest: no credit is used.', 'Багцад орсон дахин шалгалт: кредит зарцуулахгүй.');
    case 'not_paid_plan': return c.l('Free website preview: checking your requirements is part of the paid inspections, so they are held back and no credit is used.', 'Үнэгүй урьдчилсан шалгалт: шаардлагыг шалгах нь төлбөртэй шалгалтын хэсэг тул түр хойшлуулж, кредит зарцуулахгүй.');
    case 'none_ready': return c.l(`Free website preview: none of your ${n} requirements can be checked yet, so no credit is used.`, `Үнэгүй урьдчилсан шалгалт: таны ${n} шаардлагын алийг нь ч одоогоор шалгах боломжгүй тул кредит зарцуулахгүй.`);
    case 'website_preview': return c.l('Free website preview of public pages. No credit is used.', 'Нийтийн хуудсуудын үнэгүй урьдчилсан шалгалт. Кредит зарцуулахгүй.');
  }
  const name = pv.productName ? c.l(pv.productName.en, pv.productName.mn) : '';
  return pv.monthly
    ? c.l(`Uses 1 of this month's inspections of your ${name}: ${pv.left} left now, ${pv.after} after this one.`, `${name}-ийн энэ сарын шалгалтаас 1-ийг ашиглана: одоо ${pv.left} үлдсэн, үүний дараа ${pv.after}.`)
    : c.l(`Uses 1 inspection credit of your ${name}: ${pv.left} left now, ${pv.after} after this one.`, `${name}-ийн 1 шалгалтын кредит ашиглана: одоо ${pv.left} үлдсэн, үүний дараа ${pv.after}.`);
}
/** The start must carry the terms the buyer confirmed whenever it uses anything (a credit, a month's inspection or an
 *  included retest); a free start may come from an old form without terms. Returns an error message or null. */
export function termsProblem(pv: InspectionPreview, seen: string): string | null {
  const uses = pv.decision.charge.kind === 'base' || pv.decision.charge.kind === 'retest';
  if (seen && seen !== pv.terms) return 'changed';
  if (uses && !seen) return 'missing';
  return null;
}
/** Machine-readable cost on the confirmation, so tests compare what the buyer is told with what the database does. */
export const costData = (pv: InspectionPreview) => `data-charge-kind="${pv.decision.charge.kind}" data-credits="${pv.credits}" data-terms="${pv.terms}"`;

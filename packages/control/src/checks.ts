// Contract inspection completion (phase 1.5): guided template checks (the fallback when AI is unavailable, and a way for
// developers and reviewers to prepare checks), the inspection readiness review shown before any credit is used, and the
// customer-facing contract coverage matrix. One workflow with the existing pieces: approved requirements and
// obligations, AI proposals, the scope grant, signed-in access, the job pipeline and the last report.
import { TEMPLATES, reasonMn, compileTemplate, obligationRegister, template, validatePlan, websiteCheckPlan, type NextAction, type RegisterRow, type RegisterState, type ReportModel, type Requirement, type ScopeGrant, type TestCase } from '@tengvori/core';
import { type Db, newId, now, setting, targetApproval } from './db.js';
import { HttpError, first, html, redirect } from './web.js';
import { button, h, page, post } from './views.js';
import { atLeast } from './auth.js';
import { activeGrant, audit, projectOf, signedInFor, type Ctx, type Route } from './app.js';
import { documentAccount, documentItems, projectRequirements } from './documents.js';
import { SAFE_SYNTHETIC } from './aiplan.js';
import { agentBlocked } from './agentjob.js';
import { aiFeature } from './aiops.js';
import { currentPlan } from './billing.js';

interface TRow { id: string; requirement_id: string; template: string; values_json: string; case_json: string; state: 'proposed' | 'approved' | 'rejected'; created_via: string; created_at: string }
const rowsOf = (db: Db, pid: string) => db.prepare(`SELECT * FROM template_checks WHERE project_id = ? ORDER BY created_at`).all(pid) as unknown as TRow[];

/** Buyer-approved template checks for the next plan (only for requirements still approved). */
export function templateCases(db: Db, pid: string, reqIds: Set<string>): TestCase[] {
  return rowsOf(db, pid).filter((r) => r.state === 'approved' && reqIds.has(r.requirement_id)).map((r) => JSON.parse(r.case_json) as TestCase);
}
const aiDraftCases = (db: Db, pid: string): TestCase[] => {
  const p = db.prepare(`SELECT cases_json FROM plan_proposals WHERE project_id = ? AND state = 'draft' ORDER BY created_at DESC LIMIT 1`).get(pid) as { cases_json: string } | undefined;
  return p ? JSON.parse(p.cases_json) as TestCase[] : [];
};
const aiApprovedCases = (db: Db, pid: string): TestCase[] => {
  const p = db.prepare(`SELECT approved_json FROM plan_proposals WHERE project_id = ? AND state = 'approved' ORDER BY approved_at DESC LIMIT 1`).get(pid) as { approved_json: string } | undefined;
  return p ? JSON.parse(p.approved_json) as TestCase[] : [];
};

const changes = (c: TestCase) => (c.resources ?? []).some((r) => r.access === 'change') || c.steps.some((s) => s.op === 'click' || s.op === 'fill' || s.op === 'select');
/** Provisional minimum share of checkable requirements before a paid credit is used (founder decision pending). */
export const MIN_COVERAGE_DEFAULT = 25;
export type ReqState = 'ready' | 'no_check' | 'needs_access' | 'needs_person' | 'website_check';
export interface ReqReadiness { id: string; n: number; statement: string; source: string; method: string; roles: string[]; proposed: number; approved: number; state: ReqState }
export interface Disclosure { approved: number; supported: number; executable: number; blocked: number; manual: number; uncertain: number; noCheck: number; missingCritical: number }
export interface Readiness { disclosure: Disclosure; freePreview: boolean; coveragePct: number; minCoverage: number; belowMinimum: boolean; signedIn: number; reqs: ReqReadiness[]; ready: number; total: number; ai: { available: boolean; why: string | null }; accountsNeeded: string[]; paid: boolean; product: string; chargeable: boolean; partial: boolean }

/** What an inspection of this project can deliver right now, per approved requirement (nothing is charged here). */
export function readiness(db: Db, cfg: Ctx['cfg'], p: { id: string; org_id: string; origin: string }, grant: ScopeGrant | null): Readiness {
  const reqs = projectRequirements(db, cfg, p.id);
  const si: Partial<ReturnType<typeof signedInFor>> & { access: ReturnType<typeof signedInFor>['access'] } = grant ? signedInFor(db, cfg, p, grant) : { access: [] };
  const roles = new Set(si.access.map((a) => a.role));
  const approved = [...aiApprovedCases(db, p.id), ...templateCases(db, p.id, new Set(reqs.map((q) => q.id)))];
  const proposed = [...aiDraftCases(db, p.id), ...rowsOf(db, p.id).filter((r) => r.state === 'proposed').map((r) => JSON.parse(r.case_json) as TestCase)];
  const needed = new Set<string>();
  const out = reqs.map((q, i): ReqReadiness => {
    const mine = approved.filter((c) => c.requirementIds.includes(q.id));
    const caseRoles = [...new Set(mine.map((c) => c.role).filter((r): r is string => !!r))];
    const missing = caseRoles.filter((r) => !roles.has(r)); missing.forEach((r) => needed.add(r));
    const apiLinked = (si.api?.expectations ?? []).some((e) => e.requirementId === q.id);
    const state: ReqState = q.method === 'website' ? 'website_check' : q.method === 'manual' ? 'needs_person' : apiLinked ? 'ready'
      : q.method === 'access' ? (q.accessCheck && roles.has(q.accessCheck.role) ? 'ready' : 'needs_access')
      : q.method === 'api' ? (si.api ? 'ready' : 'needs_access') : q.method === 'source' ? (si.source ? 'ready' : 'needs_access')
      : !mine.length ? 'no_check'
      // a check that changes data needs an approved test-data change (developer-confirmed control) in the permission
      : mine.every((c) => (c.role && !roles.has(c.role)) || (changes(c) && !grant?.writes?.length && !grant?.controls?.length)) ? 'needs_access' : 'ready';
    return { id: q.id, n: i + 1, statement: q.statement, source: q.source.ref ?? q.source.kind, method: q.method, roles: caseRoles, proposed: proposed.filter((c) => c.requirementIds.includes(q.id)).length, approved: mine.length, state };
  });
  const ready = out.filter((r) => r.state === 'ready' || r.state === 'website_check').length;
  const why = agentBlocked(db, cfg.ai, p.org_id, p.id);
  const plan = currentPlan(db, p.org_id, Date.now(), p.id);
  const paid = !!plan.entitlement;
  // a paid credit is only used when at least one buyer requirement has a check that can run
  // minimum coverage for a paid credit (phase 1.6): requirements only a person can judge are outside the denominator.
  // The threshold is a provisional setting (billing_min_coverage_pct, default 25) until the founder sets it.
  const automatable = out.filter((r) => r.state !== 'needs_person').length;
  const coveragePct = automatable ? Math.round((ready / automatable) * 100) : 100;
  const minCoverage = Math.max(0, Math.min(100, Number(setting(db, 'billing_min_coverage_pct') ?? MIN_COVERAGE_DEFAULT) || 0));
  const synthetic = targetApproval(db, p.origin)?.kind === 'synthetic';
  // the full disclosure before any credit (phase 2): both denominators, so a ready share of the checkable part is never
  // read as a share of the whole contract
  const byId = new Map(reqs.map((q) => [q.id, q]));
  const disclosure: Disclosure = { approved: out.length, supported: automatable, executable: ready, blocked: out.filter((r) => r.state === 'needs_access').length, manual: out.filter((r) => r.state === 'needs_person').length,
    uncertain: out.filter((r) => byId.get(r.id)?.unclear).length, noCheck: out.filter((r) => r.state === 'no_check').length,
    missingCritical: out.filter((r) => byId.get(r.id)?.importance === 'critical' && r.state !== 'ready' && r.state !== 'website_check').length };
  return { disclosure, freePreview: !paid && !synthetic, coveragePct, minCoverage, belowMinimum: paid && ready > 0 && automatable > 0 && coveragePct < minCoverage, signedIn: si.access.length, reqs: out, ready, total: out.length, ai: { available: !!cfg.ai && aiFeature(db, 'plan'), why }, accountsNeeded: [...needed], paid, product: plan.product.id,
    chargeable: !out.length || ready > 0, partial: out.length > 0 && ready < out.length };
}

const STATE_TEXT: Record<ReqState, [string, string, string]> = {
  ready: ['Ready: an approved check will run', 'Бэлэн: батлагдсан шалгалт ажиллана', 'ok'],
  website_check: ['Ready: standard website check', 'Бэлэн: вэбсайтын стандарт шалгалт', 'ok'],
  no_check: ['No check yet', 'Шалгалт хараахан алга', 'warn'],
  needs_access: ['Needs test access from your developer', 'Хөгжүүлэгчээс тест эрх хэрэгтэй', 'warn'],
  needs_person: ['Needs a person to judge', 'Хүн шийдэх шаардлагатай', 'muted'],
};
const nextAction = (c: Ctx, r: ReqReadiness, aiOk: boolean) => r.state === 'no_check'
  ? (aiOk ? c.l('Ask the AI to propose checks, then approve them', 'AI-аар шалгалт санал болгуулж, батлана уу') : c.l('Ask your developer or a reviewer to prepare a guided check, then approve it', 'Хөгжүүлэгч эсвэл хянагчаар хөтөчтэй шалгалт бэлтгүүлж, батлана уу'))
  : r.state === 'needs_access' ? c.l(`Ask your developer for test access${r.roles.length ? ` (${r.roles.join(', ')})` : ''} or an approved test-data change (Controls)`, `Хөгжүүлэгчээс тест эрх${r.roles.length ? ` (${r.roles.join(', ')})` : ''} эсвэл батлагдсан тест өгөгдлийн өөрчлөлт (Controls) авна уу`)
  : r.state === 'needs_person' ? c.l('A person checks this outside the automated inspection', 'Үүнийг автомат шалгалтаас гадуур хүн шалгана') : '—';

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
/** What an inspection will and will not cover, with both denominators (phase 2), and how the credit behaves. */
export function disclosureTable(c: Ctx, r: Readiness): string {
  const d = r.disclosure;
  const row = (en: string, mn: string, n: number, tone = '') => `<tr><td>${c.l(en, mn)}</td><td class="${tone}"><strong>${n}</strong></td></tr>`;
  return `<div class="tbl-wrap"><table class="tbl" id="disclosure"><tbody>
${row('Approved requirements', 'Батлагдсан шаардлага', d.approved)}${row('A tool can check them (supported)', 'Багажаар шалгаж болох', d.supported)}${row('Ready to be checked now (executable)', 'Одоо шалгах боломжтой', d.executable, 'ok')}
${row('Need access or an approved test-data change (blocked)', 'Эрх эсвэл батлагдсан тест өгөгдлийн өөрчлөлт хэрэгтэй', d.blocked, d.blocked ? 'warn' : '')}${row('Supported but no check prepared yet', 'Шалгах боломжтой ч шалгалт бэлтгээгүй', d.noCheck, d.noCheck ? 'warn' : '')}
${row('Only a person can judge (manual)', 'Зөвхөн хүн шийднэ', d.manual)}${row('Unclear wording you approved (uncertain)', 'Таны баталсан тодорхойгүй үг хэллэг', d.uncertain, d.uncertain ? 'warn' : '')}${row('Critical requirements that will not be checked', 'Шалгагдахгүй ноцтой шаардлага', d.missingCritical, d.missingCritical ? 'bad' : '')}
</tbody></table></div>
<p><strong>${c.l(`${d.executable} of ${d.approved} approved requirements (${pct(d.executable, d.approved)}%)`, `Батлагдсан ${d.approved}-аас ${d.executable} (${pct(d.executable, d.approved)}%)`)}</strong> · ${c.l(`${d.executable} of ${d.supported} that a tool can check (${pct(d.executable, d.supported)}%)`, `багажаар шалгаж болох ${d.supported}-аас ${d.executable} (${pct(d.executable, d.supported)}%)`)}. ${c.l('The inspection never covers the rest of the contract; those requirements are reported as not checked, with the reason.', 'Шалгалт гэрээний үлдсэн хэсгийг хэзээ ч хамрахгүй; тэдгээрийг шалтгаантайгаар «шалгаагүй» гэж тайлагнана.')}</p>
${d.missingCritical ? `<p class="notice">${c.l(`${d.missingCritical} critical requirement(s) will not be checked by this inspection. Decide whether to accept the software without them, or prepare the missing access and checks first.`, `Энэ шалгалт ${d.missingCritical} ноцтой шаардлагыг шалгахгүй. Тэдгээргүйгээр хүлээн авах эсэхээ шийдэх, эсвэл дутуу эрх, шалгалтаа эхлээд бэлтгэнэ үү.`)}</p>` : ''}
<details><summary>${c.l('How your credit is used', 'Кредит хэрхэн зарцуулагдах вэ')}</summary><ul class="small">
<li>${c.l('A paid credit is used when the inspection starts with at least one ready requirement check (and at least the minimum share of checkable requirements, currently ' + r.minCoverage + '%, a provisional setting). Otherwise the run is the free website preview.', 'Төлбөртэй кредит нь дор хаяж нэг бэлэн шаардлагын шалгалттай (мөн шалгаж болох шаардлагын доод хувь, одоо ' + r.minCoverage + '% — түр тохиргоо) шалгалт эхлэхэд зарцуулагдана. Эс бөгөөс энэ нь үнэгүй вэбсайтын урьдчилсан шалгалт.')}</li>
<li>${c.l('If the inspection fails on our side before any check ran, or no report or evidence could be produced, the credit comes back automatically. This is a restored credit inside Tengvori, not a refund of money; refunds follow the refund policy.', 'Шалгалт ямар ч шалгалт ажиллахаас өмнө манай талд унавал, эсвэл тайлан, нотолгоо гарч чадаагүй бол кредит автоматаар буцна. Энэ нь Tengvori доторх кредит сэргээлт бөгөөд мөнгөн буцаалт биш; мөнгөн буцаалт буцаалтын бодлогын дагуу.')}</li>
<li>${c.l('If it stops on our side or at its time limit after checks ran, the report is delivered and a recovery run is free; it does not use an included retest.', 'Шалгалт ажилласны дараа манай талд эсвэл хугацааны хязгаарт зогсвол тайлан гарч, сэргээх шалгалт үнэгүй; багцад орсон дахин шалгалтыг зарцуулахгүй.')}</li>
<li>${c.l('Included retests repeat the same checks after a fix. Requirements that cannot be checked are not a reason to restore a credit; they are reported as not checked.', 'Багцад орсон дахин шалгалт засварын дараа ижил шалгалтыг давтана. Шалгах боломжгүй шаардлага кредит буцаах шалтгаан биш; «шалгаагүй» гэж тайлагнана.')}</li>
<li>${c.l('Stopping an inspection before it starts gives the credit back; after checks ran, the credit stays used.', 'Шалгалтыг эхлэхээс өмнө зогсоовол кредит буцна; шалгалт ажилласны дараа кредит зарцуулагдсан хэвээр.')}</li>
<li>${c.l('Monitoring includes 4 scheduled runs a month: a weekly schedule skips the fifth week of a month and continues by itself. When the subscription lapses, monitoring pauses and your data stays.', 'Тогтмол хяналтад сард 4 төлөвлөсөн шалгалт багтана: долоо хоног бүрийн хуваарь сарын тав дахь долоо хоногийг алгасаад өөрөө үргэлжилнэ. Захиалга дуусахад хяналт зогсч, өгөгдөл тань хэвээр үлдэнэ.')}</li>
</ul></details>`;
}
/** The readiness summary shown on the run step: what will be checked, what will not, and why (EN/MN). */
export function readinessCard(c: Ctx, r: Readiness, pid: string): string {
  if (!r.total) return r.signedIn && r.paid
    ? `<p class="notice">${c.l('No approved requirements yet: only general website and signed-in checks run, which is not an acceptance check of your contract. This uses one inspection credit. Add your requirements first to check what was promised.', 'Батлагдсан шаардлага алга: зөвхөн ерөнхий вэбсайт болон нэвтэрсэн шалгалт ажиллах бөгөөд энэ нь гэрээний хүлээн авах шалгалт биш. Нэг шалгалтын кредит зарцуулна. Амласан зүйлийг шалгахын тулд эхлээд шаардлагаа нэмнэ үү.')}</p>`
    : `<p class="notice">${c.l('No approved requirements yet: this inspection is a website preview only and never an acceptance check. No inspection credit is used.', 'Батлагдсан шаардлага алга: энэ шалгалт зөвхөн вэбсайтын урьдчилсан шалгалт бөгөөд хүлээн авах шалгалт биш. Шалгалтын кредит зарцуулахгүй.')}</p>`;
  const counts = (s: ReqState) => r.reqs.filter((x) => x.state === s).length;
  return `<section class="card" id="readiness"><h3>${c.l('Inspection readiness', 'Шалгалтын бэлэн байдал')}</h3>
<p><strong>${r.ready} / ${r.total}</strong> ${c.l('of your approved requirements can be checked now.', 'батлагдсан шаардлага одоо шалгагдах боломжтой.')}</p>
${disclosureTable(c, r)}
<ul class="ticks">${counts('no_check') ? `<li>${c.l(`${counts('no_check')} requirement(s) have no check yet`, `${counts('no_check')} шаардлагад шалгалт хараахан алга`)}</li>` : ''}${counts('needs_access') ? `<li>${c.l(`${counts('needs_access')} need test access from your developer`, `${counts('needs_access')} нь хөгжүүлэгчийн тест эрх шаардана`)}${r.accountsNeeded.length ? ` (${h(r.accountsNeeded.join(', '))})` : ''}</li>` : ''}${counts('needs_person') ? `<li>${c.l(`${counts('needs_person')} need a person to judge`, `${counts('needs_person')} нь хүний шийдвэр шаардана`)}</li>` : ''}
<li>${r.ai.available ? c.l('AI proposals are available for this project.', 'Энэ төсөлд AI санал ашиглах боломжтой.') : c.l('AI is not available right now: checks come from guided templates your developer or a reviewer prepares.', 'AI одоогоор боломжгүй: шалгалтыг хөгжүүлэгч эсвэл хянагчийн бэлтгэсэн загвараас үүсгэнэ.')}</li></ul>
${r.freePreview && r.ready ? `<p class="notice">${c.l(`${r.ready} requirement check(s) are ready, and checking your requirements is part of the paid inspections. Without a paid plan this run is the free website preview: the requirement checks are held back and no credit is used.`, `${r.ready} шаардлагын шалгалт бэлэн. Шаардлагыг шалгах нь төлбөртэй шалгалтад багтдаг. Төлбөртэй багцгүй үед энэ нь үнэгүй вэбсайтын урьдчилсан шалгалт: шаардлагын шалгалтыг түр хойшлуулж, кредит зарцуулахгүй.`)} <a href="/plan">${c.l('See plans', 'Багцууд')}</a></p>` : ''}
${r.belowMinimum ? `<p class="notice">${c.l(`Only ${r.coveragePct}% of the requirements a tool can check have a ready check; a paid inspection needs at least ${r.minCoverage}%. Prepare more checks (or ask your developer for the missing access) before starting. Nothing is charged.`, `Багажаар шалгаж болох шаардлагын зөвхөн ${r.coveragePct}% нь бэлэн шалгалттай; төлбөртэй шалгалтад дор хаяж ${r.minCoverage}% шаардлагатай. Эхлүүлэхээс өмнө нэмэлт шалгалт бэлтгэнэ үү (эсвэл хөгжүүлэгчээс дутуу эрхээ авна уу). Төлбөр хасахгүй.`)}</p>` : ''}
${r.paid && !r.chargeable ? `<p class="notice">${c.l('None of your requirements has a check that can run yet. If you start now, only public website checks run and <strong>no inspection credit is used</strong>.', 'Таны шаардлагуудын аль нь ч ажиллах шалгалтгүй байна. Одоо эхлүүлбэл зөвхөн нийтийн вэбсайтын шалгалт ажиллаж, <strong>шалгалтын кредит зарцуулахгүй</strong>.')}</p>` : ''}
<p><a class="btn ghost small" href="/p/${h(pid)}/coverage">${c.l('See every requirement', 'Шаардлага бүрийг харах')}</a></p></section>`;
}

/** A verdict reason without internal ids ("R-1a2b3c.1", "by T9x#1"): the buyer reads the words, the report keeps the detail. */
const plainReason = (s: string) => s.replace(/\s*by [\w-]+#\d+/g, '').replace(/\b(?:R|RA)-[0-9a-f]{6}(?:-[a-z]+)?(?:\.\d+)?:?\s*/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
/** Latest report of the project, for the matrix. */
const lastReport = (db: Db, pid: string) => { const j = db.prepare(`SELECT id, report_json FROM jobs WHERE project_id = ? AND parent_job_id IS NULL AND report_json IS NOT NULL ORDER BY finished_at DESC LIMIT 1`).get(pid) as { id: string; report_json: string } | undefined; return j ? { id: j.id, r: JSON.parse(j.report_json) as ReportModel } : null; };
/** Obligation register (phase 4.6): states, next actions and trends, from the last five reports of the project. */
const REG: Record<RegisterState, [string, string, string]> = {
  verified: ['Verified', 'Баталгаажсан', 'ok'], confirmed_failure: ['Confirmed failure', 'Батлагдсан алдаа', 'bad'], human_review: ['A person decides', 'Хүн шийдэнэ', 'warn'],
  blocked: ['Blocked', 'Хаалттай', 'warn'], not_found: ['Not found by the inspection', 'Шалгалт олсонгүй', 'warn'], possible_gap: ['Possible gap', 'Дутуу байж магадгүй', 'warn'],
  untested: ['Not tested', 'Шалгаагүй', 'muted'], out_of_scope: ['Out of scope', 'Хамрах хүрээнээс гадуур', 'muted'],
};
const NEXT: Record<NextAction, [string, string]> = {
  none: ['', ''], fix_and_retest: ['Send to your developer; retest after the fix', 'Хөгжүүлэгчид илгээж, засварын дараа дахин шалгана'], review_finding: ['Review the finding: confirm it or reject it', 'Олдворыг хянаж батлах эсвэл татгалзана'],
  give_access: ['Ask your developer for test access or an approved test-data change', 'Хөгжүүлэгчээс тест эрх эсвэл батлагдсан тест өгөгдлийн өөрчлөлт авна'], recovery_run: ['Run it again: free after a stop on our side', 'Дахин ажиллуулна: манай талын зогсолтын дараа үнэгүй'],
  locate_feature: ['Ask your developer where it is: not a failure until a check shows it', 'Хаана байгааг хөгжүүлэгчээс асууна: шалгалт харуулах хүртэл алдаа биш'], add_check: ['Prepare and approve a check for it', 'Шалгалт бэлтгэж батална'],
  run_inspection: ['Run an inspection', 'Шалгалт ажиллуулна'], person_judges: ['A person checks it outside the automated inspection', 'Автомат шалгалтаас гадуур хүн шалгана'],
  decide_inclusion: ['Include it or leave it out', 'Оруулах эсвэл хасна'], clarify: ['Say what it means in checkable words', 'Шалгаж болох үгээр тодорхой болгоно'],
};
const TREND: Record<NonNullable<RegisterRow['trend']>, [string, string]> = { fixed: ['fixed since the previous inspection', 'өмнөх шалгалтаас хойш зассан'], regressed: ['broke again since the previous inspection', 'өмнөх шалгалтаас хойш дахин эвдэрсэн'], persistent: ['still failing', 'одоо ч унасан'], new_failure: ['new failure', 'шинэ алдаа'], still_verified: ['still verified', 'баталгаажсан хэвээр'] };
function projectRegister(c: Ctx, pid: string, r: Readiness) {
  const pr = new Map(projectRequirements(c.db, c.cfg, pid).map((q) => [q.id, q]));
  const runs = (c.db.prepare(`SELECT id, finished_at, stop_reason, report_json FROM jobs WHERE project_id = ? AND parent_job_id IS NULL AND report_json IS NOT NULL ORDER BY finished_at DESC LIMIT 5`).all(pid) as { id: string; finished_at: string; stop_reason: string | null; report_json: string }[])
    .map((j) => { const rep = JSON.parse(j.report_json) as ReportModel; return { jobId: j.id, at: j.finished_at, stopReason: j.stop_reason ?? 'completed', requirements: rep.requirements.map((x) => ({ id: x.id, status: x.status, reason: x.reason, ...(x.state ? { state: x.state } : {}), ...(x.label ? { label: x.label } : {}) })) }; });
  const inv = c.db.prepare(`SELECT inventory_json FROM jobs WHERE project_id = ? AND inventory_json IS NOT NULL ORDER BY finished_at DESC LIMIT 1`).get(pid) as { inventory_json: string } | undefined;
  return obligationRegister({ documentItems: documentItems(c.db, c.cfg, pid), requirements: r.reqs.map((q) => ({ id: q.id, statement: q.statement, importance: pr.get(q.id)?.importance ?? 'important', readiness: q.state, ...(pr.get(q.id)?.unclear ? { unclear: true } : {}) })), runs, inventory: inv ? JSON.parse(inv.inventory_json) : null });
}
/** The whole documents behind the requirements: nothing skipped silently; undecided possible requirements are named. */
function docCoverage(c: Ctx, pid: string): string {
  const docs = documentAccount(c.db, c.cfg, pid); if (!docs.length) return '';
  const open = docs.reduce((a, d) => a + d.undecided, 0);
  return `<section class="card"><h2>${c.l('Your documents, sentence by sentence', 'Таны баримт, өгүүлбэр бүрээр')}</h2>${open ? `<p class="notice">${c.l(`${open} sentence(s) in your documents may be requirements and are not decided yet. This coverage is not complete until you include or dismiss them.`, `Таны баримтын ${open} өгүүлбэр шаардлага байж магадгүй бөгөөд хараахан шийдэгдээгүй. Тэдгээрийг оруулах эсвэл хасах хүртэл энэ хамрах хүрээ бүрэн биш.`)}</p>` : ''}
<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${c.l('Document', 'Баримт')}</th><th>${c.l('Sentences', 'Өгүүлбэр')}</th><th>${c.l('Requirements', 'Шаардлага')}</th><th>${c.l('Possible / unclear', 'Боломжит / тодорхойгүй')}</th><th>${c.l('Definitions', 'Тодорхойлолт')}</th><th>${c.l('Not software checks', 'Програмын шалгалт биш')}</th><th>${c.l('Undecided', 'Шийдээгүй')}</th></tr></thead><tbody>${docs.map((d) => `<tr><td><a href="/p/${pid}/d/${d.id}#account">${h(d.filename)}</a></td><td>${d.total}</td><td>${d.counts.requirement ?? 0}</td><td>${(d.counts.potential ?? 0) + (d.counts.ambiguous ?? 0)}</td><td>${d.counts.definition ?? 0}</td><td>${(d.counts.excluded ?? 0) + (d.counts.context ?? 0) + (d.counts.unreadable ?? 0)}</td><td>${d.undecided ? `<span class="pill pill-warn">${d.undecided}</span>` : '0'}</td></tr>`).join('')}</tbody></table></div></section>`;
}
function coveragePage(c: Ctx, p: { id: string; name: string; org_id: string; origin: string }): string {
  const g = activeGrant(c.db, p.id);
  const r = readiness(c.db, c.cfg, p, g?.grant ?? null);
  const last = lastReport(c.db, p.id);
  const rep = new Map((last?.r.requirements ?? []).map((x) => [x.id, x]));
  const verdictOf = (id: string): { key: string; underReview: boolean } => { const x = rep.get(id); return { key: x ? x.status : 'NOT_TESTED', underReview: !!x && x.status === 'FAIL' && (x as { state?: string }).state === 'under_review' }; };
  const reg = projectRegister(c, p.id, r); const regOf = new Map(reg.rows.map((x) => [x.id, x]));
  const stateCell = (x: RegisterRow | undefined) => { if (!x) return '—'; const t = REG[x.state]; const nx = NEXT[x.next];
    return `<span class="pill pill-${t[2]}">${h(c.l(t[0], t[1]))}</span>${x.trend ? ` <span class="muted small">${h(c.l(...TREND[x.trend]))}</span>` : ''}${x.state !== 'verified' && x.reason ? `<div class="muted small">${h(plainReason(c.lang === 'mn' ? reasonMn(x.reason) : x.reason))}</div>` : ''}${nx[0] ? `<div class="small">${h(c.l(nx[0], nx[1]))}</div>` : ''}`; };
  const f = reg.funnel; const docOnly = reg.rows.filter((x) => !r.reqs.some((q) => q.id === x.id));
  const rows = r.reqs.map((q, i) => {
    const vd = verdictOf(q.id);
    const ev = (last?.r.findings ?? []).filter((f) => f.requirementIds.includes(q.id));
    const observed = ev.map((f) => f.observed).filter(Boolean).join('; ').slice(0, 220);
    const s = STATE_TEXT[q.state];
    const next = vd.key === 'FAIL' || vd.underReview ? '—' : nextAction(c, q, r.ai.available);
    return `<tr${regOf.get(q.id)?.importance === 'critical' && regOf.get(q.id)?.state !== 'verified' ? ' class="row-critical"' : ''}><td>${q.n}</td><td>${h(q.statement)}<div class="muted small">${h(q.source)}</div></td><td>${q.roles.length ? h(q.roles.join(', ')) : c.l('visitor', 'зочин')}</td><td>${q.approved} / ${q.proposed + q.approved}</td>
<td><span class="pill pill-${s[2]}">${h(c.l(s[0], s[1]))}</span>${next !== '—' ? `<div class="small">${h(next)}</div>` : ''}</td><td>${stateCell(regOf.get(q.id))}</td>
<td>${observed ? h(observed) : '—'}${ev.length && last ? ` <a href="/p/${p.id}/i/${last.id}/report#issues">${c.l('evidence', 'нотолгоо')}</a>` : ''}</td></td></tr>`;
  }).join('');
  const head = `<header class="rb-pagehead"><p class="rb-eyebrow"><span>${h(p.name)}</span></p><h1>${c.l('Contract coverage', 'Гэрээний хамрах хүрээ')}</h1>
<p class="cv-lead">${c.l('Requirement by requirement: what was promised, what an inspection can check, and what it found. Requirements are counted apart from technical website checks.', 'Шаардлага нэг бүрээр: юу амласан, шалгалт юуг шалгаж чадах, юу олсон. Шаардлагыг вэбсайтын техникийн шалгалтаас тусад нь тоолно.')}</p>
<nav class="rb-actions"><a class="btn small" href="/p/${p.id}/requirements">${c.l('Requirements', 'Шаардлага')}</a><a class="btn ghost small" href="/p/${p.id}/checks">${c.l('Prepare checks', 'Шалгалт бэлтгэх')}</a><a class="btn ghost small" href="/p/${p.id}/review">${c.l('Inspection plan', 'Шалгалтын төлөвлөгөө')}</a></nav></header>`;
  const docs = docCoverage(c, p.id);
  // nothing to cover yet: explain the page instead of a wall of zero counters (B2)
  if (!r.total && !docs && !reg.rows.length) return `<div class="rb rb-page cv">${head}<section class="rb-section cv-empty"><h2>${c.l('Nothing to cover yet', 'Хамрах зүйл хараахан алга')}</h2>
<p>${c.l('No approved requirements yet. Describe what should work or upload your contract.', 'Батлагдсан шаардлага алга. Юу ажиллах ёстойг тайлбарлах эсвэл гэрээгээ оруулна уу.')}</p>
<ol class="cv-how"><li><b>${c.l('Add what was promised', 'Амласан зүйлээ нэмэх')}</b><span>${c.l('Upload the contract or write a few lines. You approve each requirement.', 'Гэрээгээ оруулах эсвэл хэдэн мөр бичих. Шаардлага бүрийг та батална.')}</span></li><li><b>${c.l('Make them checkable', 'Шалгаж болохуйц болгох')}</b><span>${c.l('Test accounts and prepared checks turn requirements into checks that can run.', 'Тест бүртгэл болон бэлтгэсэн шалгалт шаардлагыг ажиллах шалгалт болгоно.')}</span></li><li><b>${c.l('Run and read the proof', 'Ажиллуулж нотолгоог унших')}</b><span>${c.l('Each requirement then shows verified, failed or not checked, with the reason.', 'Дараа нь шаардлага бүр баталгаажсан, унасан эсвэл шалгаагүй гэж шалтгаантай харагдана.')}</span></li></ol>
<p><a class="btn btn-dark" href="/p/${p.id}/requirements">${c.l('Add requirements', 'Шаардлага нэмэх')} →</a></p></section></div>`;
  const stage = (label: string, n: number, note: string) => `<li><span>${label}</span><b>${n}</b><small>${note}</small></li>`;
  const states: RegisterState[] = (Object.keys(REG) as RegisterState[]).filter((k) => k !== 'out_of_scope');
  const segs = reg.rows.filter((x) => x.state !== 'out_of_scope');
  return `<div class="rb rb-page cv">${head}
<section class="rb-section" id="register"><h2>${c.l('From the contract to proof', 'Гэрээнээс нотолгоо хүртэл')}</h2>
<ol class="cv-funnel">${stage(c.l('Found in your documents', 'Баримтаас олдсон'), f.found, c.l('sentences that read as requirements', 'шаардлага шиг өгүүлбэр'))}${stage(c.l('Approved', 'Батлагдсан'), f.approved, c.l('you said they must work', 'ажиллах ёстой гэж та баталсан'))}${stage(c.l('With a check that can run', 'Ажиллах шалгалттай'), f.testable, c.l('access and a check are ready', 'хандалт, шалгалт бэлэн'))}${stage(c.l('Attempted', 'Шалгасан'), f.attempted, c.l('by the last inspections', 'сүүлийн шалгалтуудаар'))}${stage(c.l('Verified', 'Баталгаажсан'), f.proven, c.l('with evidence', 'нотолгоотой'))}</ol>
<p class="muted small">${c.l(`Of ${f.approved} approved requirement(s), ${f.proven} are verified (${pct(f.proven, f.approved)}%). Coverage of the checkable part alone would read ${pct(f.proven, f.testable)}%; both are shown so neither is mistaken for the whole contract.`, `Батлагдсан ${f.approved} шаардлагаас ${f.proven} нь баталгаажсан (${pct(f.proven, f.approved)}%). Зөвхөн шалгаж болох хэсгээр тооцвол ${pct(f.proven, f.testable)}%; аль нэгийг нь бүх гэрээ гэж андуурахгүйн тулд хоёуланг харуулав.`)}</p>
${segs.length ? `<div class="cv-bar" role="img" aria-label="${h(states.filter((k) => reg.byState[k]).map((k) => `${reg.byState[k]} ${c.l(REG[k][0], REG[k][1])}`).join(', '))}">${[...segs].sort((a, b) => states.indexOf(a.state) - states.indexOf(b.state)).map((x) => `<i class="cv-${REG[x.state][2]}"></i>`).join('')}</div>
<ul class="cv-legend">${states.filter((k) => reg.byState[k]).map((k) => `<li class="cv-l-${REG[k][2]}"><b>${reg.byState[k]}</b> ${h(c.l(REG[k][0], REG[k][1]))}</li>`).join('')}</ul>` : ''}
${reg.criticalOpen.length ? `<div class="banner b-bad"><strong>${c.l(`${reg.criticalOpen.length} critical requirement(s) are not verified`, `${reg.criticalOpen.length} ноцтой шаардлага баталгаажаагүй`)}</strong> ${h(reg.criticalOpen.slice(0, 5).map((x) => `${x.statement.slice(0, 80)} (${c.l(REG[x.state][0], REG[x.state][1])})`).join(' · '))}</div>` : ''}</section>
${docs}<p class="muted small">${last ? c.l(`Verdicts from the inspection of ${h((last.r.generatedAt ?? '').slice(0, 10))}.`, `${h((last.r.generatedAt ?? '').slice(0, 10))}-ны шалгалтын дүн.`) : c.l('No inspection yet: every requirement is not tested.', 'Шалгалт хараахан алга: бүх шаардлага шалгагдаагүй.')} ${c.l(`Ready now: ${r.ready} of ${r.total}.`, `Одоо бэлэн: ${r.total}-аас ${r.ready}.`)}</p>
${r.total ? `<section class="rb-section cv-tsec"><h2>${c.l('Every requirement', 'Шаардлага бүр')} <small>${r.total}</small></h2><div class="tbl-wrap"><table class="tbl cv-table"><thead><tr><th>#</th><th>${c.l('Requirement and source', 'Шаардлага, эх сурвалж')}</th><th>${c.l('Role', 'Эрх')}</th><th>${c.l('Checks approved / proposed', 'Шалгалт батлагдсан / санал')}</th><th>${c.l('Readiness and next step', 'Бэлэн байдал, дараагийн алхам')}</th><th>${c.l('State, reason and next action', 'Төлөв, шалтгаан, дараагийн алхам')}</th><th>${c.l('Observed', 'Ажигласан')}</th></tr></thead><tbody>${rows}</tbody></table></div></section>
${docOnly.length ? `<details class="rb-section"><summary>${c.l(`${docOnly.length} more from your documents: not approved (${docOnly.filter((x) => x.state === 'out_of_scope').length} left out, ${docOnly.filter((x) => x.state !== 'out_of_scope').length} undecided)`, `Баримтаас өөр ${docOnly.length}: батлагдаагүй (${docOnly.filter((x) => x.state === 'out_of_scope').length} хасагдсан, ${docOnly.filter((x) => x.state !== 'out_of_scope').length} шийдээгүй)`)}</summary><div class="tbl-wrap"><table class="tbl"><tbody>${docOnly.slice(0, 200).map((x) => `<tr><td>${h(x.statement)}</td><td>${stateCell(x)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}`
    : `<div class="zero"><p>${c.l('No approved requirements yet. Describe what should work or upload your contract.', 'Батлагдсан шаардлага алга. Юу ажиллах ёстойг тайлбарлах эсвэл гэрээгээ оруулна уу.')} <a href="/p/${p.id}/requirements">${c.l('Add requirements', 'Шаардлага нэмэх')}</a></p></div>`}</div>`;
}

function checksPage(c: Ctx, p: { id: string; name: string; org_id: string; origin: string; role: string }): string {
  const reqs = projectRequirements(c.db, c.cfg, p.id).filter((q) => q.method === 'browser');
  const rows = rowsOf(c.db, p.id);
  const can = atLeast(p.role as Parameters<typeof atLeast>[0], 'reviewer'), buyer = atLeast(p.role as Parameters<typeof atLeast>[0], 'admin');
  const opt = TEMPLATES.map((t) => `<option value="${t.id}">${h(c.l(t.title.en, t.title.mn))}</option>`).join('');
  const fields = [...new Map(TEMPLATES.flatMap((t) => t.fields).map((x) => [x.name, x])).values()];
  const list = rows.map((r) => { const t = template(r.template); const vals = JSON.parse(r.values_json) as Record<string, string>; const q = reqs.find((x) => x.id === r.requirement_id);
    return `<tr><td>${h(q ? q.statement.slice(0, 90) : r.requirement_id)}</td><td>${h(t ? c.l(t.title.en, t.title.mn) : r.template)}<div class="muted small">${h(Object.entries(vals).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · '))}</div></td><td><span class="pill pill-${r.state === 'approved' ? 'ok' : r.state === 'rejected' ? 'muted' : 'warn'}">${h(r.state === 'approved' ? c.l('Approved', 'Батлагдсан') : r.state === 'rejected' ? c.l('Rejected', 'Татгалзсан') : c.l('Waiting for your approval', 'Таны батламж хүлээж байна'))}</span></td>
<td>${buyer && r.state === 'proposed' ? `${post(`/p/${p.id}/checks/${r.id}/approve`, c.token, button(c.l('Approve', 'Батлах'), 'btn small'), 'inline')} ${post(`/p/${p.id}/checks/${r.id}/reject`, c.token, button(c.l('Reject', 'Татгалзах'), 'btn small ghost'), 'inline')}` : ''}</td></tr>`; }).join('');
  const pending = rows.filter((r) => r.state === 'proposed').length, ok = rows.filter((r) => r.state === 'approved').length;
  return `<div class="rb rb-page ck"><header class="rb-pagehead"><p class="rb-eyebrow"><span>${h(p.name)}</span></p><h1>${c.l('Prepare checks', 'Шалгалт бэлтгэх')}</h1><ol class="ck-flow"><li class="${rows.length ? 'on' : ''}"><b>1</b>${c.l('Your developer or a reviewer fills a form', 'Хөгжүүлэгч эсвэл хянагч маягт бөглөнө')}</li><li class="${pending ? 'now' : ok ? 'on' : ''}"><b>2</b>${c.l(`You approve each check${pending ? ` (${pending} waiting)` : ''}`, `Шалгалт бүрийг та батална${pending ? ` (${pending} хүлээж байна)` : ''}`)}</li><li class="${ok ? 'on' : ''}"><b>3</b>${c.l(`It runs with the next inspection${ok ? ` (${ok} approved)` : ''}`, `Дараагийн шалгалтад ажиллана${ok ? ` (${ok} батлагдсан)` : ''}`)}</li></ol><p class="cv-lead">${c.l('Guided checks for your approved requirements, without code. Your developer or a reviewer fills a form; you approve each check before it runs. Only safe, approved actions are possible: no scripts, no other websites, no unapproved data changes.', 'Батлагдсан шаардлагад зориулсан хөтөчтэй шалгалт, код бичихгүйгээр. Хөгжүүлэгч эсвэл хянагч маягт бөглөнө; шалгалт бүрийг ажиллахаас өмнө та батална. Зөвхөн аюулгүй, зөвшөөрөгдсөн үйлдэл хийгдэнэ: script, өөр вэбсайт, зөвшөөрөлгүй өгөгдлийн өөрчлөлт байхгүй.')}</p><nav class="rb-actions"><a class="btn small" href="/p/${p.id}/coverage">${c.l('Contract coverage', 'Гэрээний хамрах хүрээ')}</a><a class="btn ghost small" href="/p/${p.id}/review">${c.l('Inspection plan', 'Шалгалтын төлөвлөгөө')}</a></nav></header>
${rows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${c.l('Requirement', 'Шаардлага')}</th><th>${c.l('Check', 'Шалгалт')}</th><th>${c.l('State', 'Төлөв')}</th><th></th></tr></thead><tbody>${list}</tbody></table></div>` : `<p class="muted">${c.l('No guided checks yet.', 'Хөтөчтэй шалгалт хараахан алга.')}</p>`}
${can && reqs.length ? `<section class="card"><h2>${c.l('Add a guided check', 'Хөтөчтэй шалгалт нэмэх')}</h2>${post(`/p/${p.id}/checks`, c.token, `<label class="field"><span>${c.l('Requirement', 'Шаардлага')}</span><select name="requirement">${reqs.map((q) => `<option value="${h(q.id)}">${h(q.statement.slice(0, 120))}</option>`).join('')}</select></label>
<label class="field"><span>${c.l('Kind of check', 'Шалгалтын төрөл')}</span><select name="template">${opt}</select></label>
<details><summary>${c.l('What each kind does', 'Төрөл бүр юу хийх')}</summary><ul class="small">${TEMPLATES.map((t) => `<li><strong>${h(c.l(t.title.en, t.title.mn))}</strong>: ${h(c.l(t.explain.en, t.explain.mn))} ${c.l('Fields', 'Талбар')}: ${t.fields.map((x) => h(x.name)).join(', ')}</li>`).join('')}</ul></details>
${fields.map((x) => `<label class="field"><span>${h(c.l(x.label.en, x.label.mn))} <small class="muted">(${h(x.name)})</small></span><input name="v_${h(x.name)}" maxlength="200"></label>`).join('')}
<p class="muted small">${c.l(`Approved test values you can use: ${Object.keys(SAFE_SYNTHETIC).join(', ')}.`, `Ашиглаж болох тест утгууд: ${Object.keys(SAFE_SYNTHETIC).join(', ')}.`)}</p>${button(c.l('Add check', 'Шалгалт нэмэх'), 'btn btn-dark')}`)}</section>`
    : !reqs.length ? `<p class="notice">${c.l('Approve requirements first.', 'Эхлээд шаардлагаа батална уу.')} <a href="/p/${p.id}/requirements">${c.l('Requirements', 'Шаардлага')}</a></p>` : ''}</div>`;
}

export const CHECK_ROUTES: Route[] = [
  { method: 'GET', path: /^\/p\/([\w-]{16})\/coverage$/, need: 'user', handler: (c) => { const p = projectOf(c, c.params[0]!); return html(page(c.l('Contract coverage', 'Гэрээний хамрах хүрээ'), coveragePage(c, p), c.nav('projects'), c.msg)); } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/checks$/, need: 'user', handler: (c) => { const p = projectOf(c, c.params[0]!); return html(page(c.l('Prepare checks', 'Шалгалт бэлтгэх'), checksPage(c, p), c.nav('projects'), c.msg)); } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/checks$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, c.l('Your role cannot prepare checks.', 'Таны эрх шалгалт бэлтгэх боломжгүй.'));
    const req: Requirement | undefined = projectRequirements(c.db, c.cfg, p.id).find((q) => q.id === first(c.form, 'requirement') && q.method === 'browser');
    if (!req) throw new HttpError(400, c.l('Choose one of your approved requirements.', 'Батлагдсан шаардлагаасаа сонгоно уу.'));
    const g = activeGrant(c.db, p.id); if (!g) throw new HttpError(400, c.l('Confirm permission first.', 'Эхлээд зөвшөөрлөө баталгаажуулна уу.'));
    const vals = Object.fromEntries(Object.keys(c.form.fields).filter((k) => k.startsWith('v_')).map((k) => [k.slice(2), first(c.form, k).trim().slice(0, 200)]));
    const id = newId();
    let tc: TestCase;
    try { tc = compileTemplate(first(c.form, 'template'), vals, `T${id.slice(0, 6)}`, req.id, SAFE_SYNTHETIC); } catch (e) { throw new HttpError(400, (e as Error).message); }
    // the check must pass the same policy as every other check, for the permission in force
    const si = signedInFor(c.db, c.cfg, p, g.grant);
    try { validatePlan({ ...websiteCheckPlan(p.id, 1), requirements: [req], cases: [tc], syntheticValues: SAFE_SYNTHETIC, ...(si.access.length ? { access: si.access } : {}) }, g.grant); }
    catch (e) { throw new HttpError(400, c.l(`This check is not allowed with the permission you gave: ${(e as Error).message}`, `Таны өгсөн зөвшөөрлөөр энэ шалгалт боломжгүй: ${(e as Error).message}`)); }
    c.db.prepare(`INSERT INTO template_checks (id, project_id, org_id, requirement_id, template, values_json, case_json, state, created_by, created_via, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, 'workspace', ?)`)
      .run(id, p.id, p.org_id, req.id, first(c.form, 'template'), JSON.stringify(vals), JSON.stringify(tc), c.user!.id, now());
    audit(c, p.org_id, 'check.proposed', `${id} ${first(c.form, 'template')} for ${req.id}`);
    return redirect(`/p/${p.id}/checks?m=added`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/checks\/([\w-]{16})\/(approve|reject)$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'admin')) throw new HttpError(403, c.l('Only the buyer (workspace admin) approves checks.', 'Шалгалтыг зөвхөн худалдан авагч (workspace админ) батална.'));
    const r = c.db.prepare(`UPDATE template_checks SET state = ?, decided_by = ?, decided_at = ? WHERE id = ? AND project_id = ? AND state = 'proposed'`).run(c.params[2] === 'approve' ? 'approved' : 'rejected', c.user!.id, now(), c.params[1]!, p.id);
    if (!r.changes) throw new HttpError(404, 'There is no such check waiting for a decision.');
    audit(c, p.org_id, `check.${c.params[2]}d`, c.params[1]!);
    return redirect(`/p/${p.id}/checks`);
  } },
];

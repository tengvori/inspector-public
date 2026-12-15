// "Review what we'll check": the AI proposes checks for the buyer's requirements from what the last inspection saw
// (pages, controls, readable text). Every proposal passes the policy before it is shown; nothing runs until the buyer
// approves it; approved checks join the next inspection plan. The AI sees no passwords, keys or session data, and
// is used only when AI is switched on, the workspace consented and the budget allows it.
import type { InspectionPlan, Requirement, ScopeGrant, TestCase } from '@tengvori/core';
import { validatePlan, websiteCheckPlan } from '@tengvori/core';
import { planChecks, understandSite, type BusinessModel } from '@tengvori/agent';
import { type Db, newId, now } from './db.js';
import { HttpError, all, redirect } from './web.js';
import { atLeast } from './auth.js';
import { button, h, post, when } from './views.js';
import { activeGrant, audit, projectOf, type Ctx, type Route } from './app.js';
import { aiFeature } from './aiops.js';
import { approvedRequirements, planRequirements, projectRequirements } from './documents.js';

/** Fixed synthetic values an approved check may type (only in test environments; live systems are read-only). */
export const SAFE_SYNTHETIC: Record<string, string> = { testName: 'Tengvori Test', testEmail: 'inspector-test@example.test', testPhone: '+00 0000 0000', testAddress: '1 Test Street, Testville', testText: 'Tengvori inspection test' };

interface Proposal { id: string; state: 'draft' | 'approved' | 'discarded'; cases_json: string; rejected_json: string; business_json: string | null; approved_json: string | null; created_at: string; cost_micros: number }
const latest = (db: Db, pid: string) => db.prepare(`SELECT * FROM plan_proposals WHERE project_id = ? AND state != 'discarded' ORDER BY created_at DESC LIMIT 1`).get(pid) as Proposal | undefined;
const inventoryOf = (db: Db, pid: string) => db.prepare(`SELECT inventory_json FROM jobs WHERE project_id = ? AND inventory_json IS NOT NULL ORDER BY finished_at DESC LIMIT 1`).get(pid) as { inventory_json: string } | undefined;
const browserReqs = (c: Ctx, pid: string) => projectRequirements(c.db, c.cfg, pid).filter((q) => q.method === 'browser');
const consented = (db: Db, org: string) => !!(db.prepare('SELECT ai_consent_at FROM org_settings WHERE org_id = ?').get(org) as { ai_consent_at: string | null } | undefined)?.ai_consent_at;

/** Approved AI checks for the next plan (only those whose requirements are still approved), with the proposal they came from. */
export function approvedCases(db: Db, pid: string, requirementIds: Set<string>): { cases: TestCase[]; proposalId: string | null } {
  const p = db.prepare(`SELECT id, approved_json FROM plan_proposals WHERE project_id = ? AND state = 'approved' ORDER BY approved_at DESC LIMIT 1`).get(pid) as { id: string; approved_json: string } | undefined;
  return p ? { cases: (JSON.parse(p.approved_json) as TestCase[]).filter((c) => c.requirementIds.every((r) => requirementIds.has(r))), proposalId: p.id } : { cases: [], proposalId: null };
}

const DESCRIBE: Record<string, [string, string]> = { visible: ['shows', 'харагдана'], notVisible: ['does not show', 'харагдахгүй'], textPresent: ['shows the text', 'текст харагдана'], textAbsent: ['does not show the text', 'текст харагдахгүй'], urlPath: ['ends on', 'хуудсанд очно'], httpOk: ['loads', 'ачаалагдана'], noConsoleErrors: ['has no browser errors', 'хөтчийн алдаагүй'], textInRow: ['shows in its row', 'мөрөнд харагдана'], confirmationShown: ['confirms the action', 'үйлдлийг баталгаажуулна'], duplicateRefused: ['refuses the same action again', 'ижил үйлдлийг дахин хийхэд татгалзана'], rowChanged: ['shows the change in the row', 'мөрөнд өөрчлөлт харагдана'] };
const caseLine = (c: Ctx, t: TestCase) => `${h(t.title)}${t.role ? ` <small class="muted">(${c.l('as', 'эрх:')} ${h(t.role)})</small>` : ''}<br><small class="muted">${t.steps.map((s) => s.op === 'navigate' ? `${c.l('open', 'нээх')} ${h(s.path)}` : s.op === 'click' ? `${c.l('press', 'дарах')} “${h('name' in s.target ? s.target.name : 'label' in s.target ? s.target.label : 'text' in s.target ? s.target.text : s.target.testId)}”` : s.op === 'fill' ? `${c.l('type test value', 'тест утга оруулах')} ${h(s.value.synthetic)}` : h(s.op)).join(' → ')} · ${c.l('expect', 'хүлээгдэх')}: ${t.assertions.map((a) => `${c.l(...DESCRIBE[a.kind]!)}${'text' in a ? ` “${h(a.text)}”` : 'equals' in a ? ` ${h(a.equals)}` : ''}`).join(', ')}</small>`;

/** The AI card on the plan review page. */
export function aiPlanCard(c: Ctx, p: { id: string; org_id: string }): string {
  const reqs = browserReqs(c, p.id);
  if (!reqs.length) return '';
  const can = atLeast((projectOf(c, p.id)).role, 'reviewer');
  const available = !!c.cfg.ai && aiFeature(c.db, 'plan'), consent = consented(c.db, p.org_id), inv = !!inventoryOf(c.db, p.id);
  const pr = latest(c.db, p.id);
  const head = `<h2>${c.l('Checks for your requirements', 'Шаардлагын шалгалтууд')}</h2>`;
  if (!available) return `<section class="card">${head}<p class="muted">${c.l(`${reqs.length} requirement(s) need a check written for this website. AI planning is not available yet, so they will be shown as not verified.`, `${reqs.length} шаардлагад энэ сайтад тохирсон шалгалт бичих хэрэгтэй. AI төлөвлөлт одоогоор боломжгүй тул “баталгаажаагүй” гэж харагдана.`)}</p></section>`;
  if (!consent) return `<section class="card">${head}<p>${c.l('Tengvori can propose checks with AI. Allow AI in <a href="/account">Settings</a> first; you will see exactly what is sent.', 'Tengvori AI-аар шалгалт санал болгож чадна. Эхлээд <a href="/account">Тохиргоо</a>-нд AI-г зөвшөөрнө үү; юу илгээгдэхийг яг харуулна.')}</p></section>`;
  if (!inv) return `<section class="card">${head}<p class="muted">${c.l('Run one inspection first: the AI plans from the pages Tengvori has seen.', 'Эхлээд нэг шалгалт хийнэ үү: AI нь Tengvori-ийн үзсэн хуудсуудаас төлөвлөнө.')}</p></section>`;
  const propose = can ? post(`/p/${p.id}/ai-plan`, c.token, button(pr ? c.l('Propose again', 'Дахин санал болгох') : c.l('Propose checks with AI', 'AI-аар шалгалт санал болгуулах'), 'btn small ghost')) : '';
  if (!pr) return `<section class="card">${head}<p>${c.l(`The AI reads the pages from your last inspection and proposes a check for each of your ${reqs.length} requirement(s). Page addresses, button names and visible text are sent to Anthropic; passwords and keys are not. You approve each check before it runs.`, `AI сүүлийн шалгалтын хуудсуудыг уншиж, таны ${reqs.length} шаардлага тус бүрд шалгалт санал болгоно. Хуудасны хаяг, товчны нэр, харагдах текстийг Anthropic руу илгээнэ; нууц үг, түлхүүрийг илгээхгүй. Шалгалт бүрийг ажиллахаас өмнө та батална.`)}</p>${propose}</section>`;
  const cases = JSON.parse(pr.cases_json) as TestCase[]; const rejected = JSON.parse(pr.rejected_json) as { reason: string; item: string }[];
  const business = pr.business_json ? JSON.parse(pr.business_json) as BusinessModel : null;
  const approved = pr.approved_json ? new Set((JSON.parse(pr.approved_json) as TestCase[]).map((x) => x.id)) : new Set<string>();
  const uncovered = reqs.filter((q) => !cases.some((x) => x.requirementIds.includes(q.id)));
  return `<section class="card">${head}
${business ? `<p class="muted small">${c.l('What the AI understood (a guess, not a requirement):', 'AI-ийн ойлголт (таамаг, шаардлага биш):')} ${h(business.summary)}</p>` : ''}
${business?.questions.length ? `<div class="notice"><strong>${c.l('Some requirements need more information', 'Зарим шаардлагад нэмэлт мэдээлэл хэрэгтэй')}</strong><ul>${business.questions.map((q) => `<li>${h(q)}</li>`).join('')}</ul></div>` : ''}
${pr.state === 'approved' ? `<p><span class="b b-ok">${c.l('Approved', 'Батлагдсан')}</span> ${c.l(`${approved.size} check(s) will run in the next inspection.`, `Дараагийн шалгалтад ${approved.size} шалгалт ажиллана.`)}</p>` : ''}
${can && pr.state === 'draft' ? post(`/p/${p.id}/ai-plan/approve`, c.token, `<fieldset class="choices"><legend>${c.l('Review what we\'ll check', 'Юуг шалгахыг хянах')}</legend>${cases.map((t) => `<label class="check"><input type="checkbox" name="case" value="${h(t.id)}" checked> <span>${caseLine(c, t)}</span></label>`).join('') || `<p class="muted">${c.l('No check could be proposed.', 'Шалгалт санал болгож чадсангүй.')}</p>`}</fieldset>${cases.length ? button(c.l('Approve selected checks', 'Сонгосон шалгалтыг батлах'), 'btn small') : ''}`) : pr.state === 'approved' ? `<ul class="ticks">${cases.filter((t) => approved.has(t.id)).map((t) => `<li>${caseLine(c, t)}</li>`).join('')}</ul>` : ''}
${uncovered.length ? `<p class="muted small">${c.l('No check was proposed for:', 'Шалгалт санал болгоогүй шаардлага:')} ${uncovered.map((q) => h(q.statement)).join('; ')}</p>` : ''}
${rejected.length ? `<p class="muted small">${c.l(`${rejected.length} proposal(s) were refused by the safety policy and will not run.`, `Аюулгүй байдлын бодлого ${rejected.length} саналыг татгалзсан; тэдгээр ажиллахгүй.`)}</p>` : ''}
<p class="muted small">${c.l(`Proposed ${when(pr.created_at)} · AI cost $${(pr.cost_micros / 1e6).toFixed(4)}`, `${when(pr.created_at)}-нд санал болгосон · AI зардал $${(pr.cost_micros / 1e6).toFixed(4)}`)}</p>${propose}</section>`;
}

const withSteps = (g: ScopeGrant): ScopeGrant => (g.maxSteps >= 60 ? g : { ...g, maxSteps: 60 });

export const AIPLAN_ROUTES: Route[] = [
  { method: 'POST', path: /^\/p\/([\w-]{16})\/ai-plan$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const ai = c.cfg.ai; if (!ai || !aiFeature(c.db, 'plan')) throw new HttpError(409, c.l('AI planning is not available yet.', 'AI төлөвлөлт одоогоор боломжгүй.'));
    if (!consented(c.db, p.org_id)) throw new HttpError(409, c.l('Allow AI in Settings first.', 'Эхлээд Тохиргоонд AI-г зөвшөөрнө үү.'));
    const inv = inventoryOf(c.db, p.id); if (!inv) throw new HttpError(409, c.l('Run one inspection first.', 'Эхлээд нэг шалгалт хийнэ үү.'));
    const g = activeGrant(c.db, p.id); if (!g) throw new HttpError(400, 'Confirm permission first.');
    const reqs = browserReqs(c, p.id); if (!reqs.length) return redirect(`/p/${p.id}/review`);
    const inventory = JSON.parse(inv.inventory_json);
    const base: InspectionPlan = { ...websiteCheckPlan(p.id, 1), requirements: reqs as Requirement[], syntheticValues: SAFE_SYNTHETIC };
    inventory.syntheticValues = Object.keys(SAFE_SYNTHETIC);
    const d = { gateway: ai.gateway, models: { understand: ai.routes.explain_findings, plan: ai.routes.propose_cases }, orgId: p.org_id, jobId: null };
    const u = await understandSite(d, inventory);
    // proposals are checked against the grant the buyer would approve: the same scope with room for check steps
    const r = await planChecks(d, inventory, u.business, reqs, withSteps(g.grant as ScopeGrant), base);
    if (r.error && !r.cases.length) throw new HttpError(502, c.l(`The AI could not propose checks: ${r.error}`, `AI шалгалт санал болгож чадсангүй: ${r.error}`));
    c.db.prepare(`UPDATE plan_proposals SET state = 'discarded' WHERE project_id = ? AND state = 'draft'`).run(p.id);
    c.db.prepare(`INSERT INTO plan_proposals (id, org_id, project_id, state, cases_json, rejected_json, business_json, cost_micros, created_by, created_at) VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`)
      .run(newId(), p.org_id, p.id, JSON.stringify(r.cases), JSON.stringify(r.rejected), u.business ? JSON.stringify(u.business) : null, u.costMicros + r.costMicros, c.user!.id, now());
    audit(c, p.org_id, 'ai.plan.proposed', `${r.cases.length} proposed, ${r.rejected.length} refused`);
    return redirect(`/p/${p.id}/review`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/ai-plan\/approve$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const pr = latest(c.db, p.id); if (!pr || pr.state !== 'draft') throw new HttpError(409, 'There is no proposal to approve.');
    const g = activeGrant(c.db, p.id); if (!g) throw new HttpError(400, 'Confirm permission first.');
    const chosen = new Set(all(c.form, 'case'));
    const cases = (JSON.parse(pr.cases_json) as TestCase[]).filter((t) => chosen.has(t.id));
    // checked again against today's grant before it is recorded as approved
    const grant = withSteps(g.grant as ScopeGrant);
    validatePlan({ ...websiteCheckPlan(p.id, 1), requirements: browserReqs(c, p.id) as Requirement[], cases, syntheticValues: SAFE_SYNTHETIC }, grant);
    // approving checks is the buyer's permission for their steps: a new grant version, same scope and action class
    if (grant.maxSteps !== g.grant.maxSteps) { const ng = { ...grant, version: g.grant.version + 1 }; c.db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(ng.id, ng.version, p.org_id, p.id, JSON.stringify(ng), 'owner-or-permitted; approved checks (same scope and action class)', c.user!.id, now()); audit(c, p.org_id, 'grant.checks', `v${ng.version}`); }
    c.db.prepare(`UPDATE plan_proposals SET state = 'approved', approved_json = ?, approved_by = ?, approved_at = ? WHERE id = ?`).run(JSON.stringify(cases), c.user!.id, now(), pr.id);
    audit(c, p.org_id, 'ai.plan.approved', `${cases.length} check(s)`);
    return redirect(`/p/${p.id}/review`);
  } },
];

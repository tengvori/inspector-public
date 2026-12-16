// Deterministic verifier: the only place a PASS or FAIL is decided (ADR-007). It reads recorded observations and the
// approved plan; it never trusts a model's opinion, and missing evidence is never counted as a pass.
import { businessResult } from './apiexpect.js';
import { apiResult } from './api.js';
import { obligationCoverage, oracleValues } from './obligations.js';
import { assertionOwners, requirementFailure, type AssertionOwner } from './isolation.js';
import { uncoveredPromises } from './promises.js';
import { stateConflicts, stateDoubt, type StateConflict } from './state.js';
import { controlDoubt } from './controls.js';
import { sourceResult } from './source.js';
import type { AccessObservation, CaseObservation, Finding, Locator, InspectionPlan, Observations, PageObservation, Requirement, RequirementResult, Result, Severity, TestCase } from './types.js';

const RANK: Record<Result, number> = { FAIL: 7, ERROR: 6, BLOCKED_ACCESS: 5, INCONCLUSIVE: 4, MANUAL_REQUIRED: 3, NOT_TESTED: 2, CANCELLED: 2, NOT_APPLICABLE: 0, PASS: 1 };
const worst = (rs: Result[]): Result => rs.reduce<Result>((a, b) => (RANK[b] > RANK[a] ? b : a), 'NOT_APPLICABLE');
const describe = (c: TestCase, i: number) => {
  const a = c.assertions[i]!;
  switch (a.kind) {
    case 'visible': return `${locText(a.target)} is shown`;
    case 'notVisible': return `${locText(a.target)} is not shown`;
    case 'textPresent': return `the page says "${a.text}"`;
    case 'textAbsent': return `the page does not say "${a.text}"`;
    case 'textInRow': return `the row for "${a.row}" says "${a.text}"`;
    case 'urlPath': return `the browser is on ${a.equals}`;
    case 'httpOk': return 'the page loads without an HTTP error';
    case 'noConsoleErrors': return 'the browser reports no JavaScript errors';
    case 'confirmationShown': return 'the application confirms the action right after it';
    case 'duplicateRefused': return 'doing the same action again does not create a second record (counted in the approved record list)';
    case 'duplicateWarningShown': return 'doing the same action again shows a message that it is already taken';
    case 'rowChanged': return `the row for "${a.row}" shows the change after the action`;
  }
};
const describeMn = (c: TestCase, i: number) => {
  const a = c.assertions[i]!;
  switch (a.kind) {
    case 'visible': return `${locTextMn(a.target)} харагдана`;
    case 'notVisible': return `${locTextMn(a.target)} харагдахгүй`;
    case 'textPresent': return `хуудсанд "${a.text}" гэж бичигдсэн байна`;
    case 'textAbsent': return `хуудсанд "${a.text}" гэж бичигдээгүй байна`;
    case 'textInRow': return `"${a.row}" мөрөнд "${a.text}" гэж бичигдсэн байна`;
    case 'urlPath': return `хөтөч ${a.equals} хуудсан дээр байна`;
    case 'httpOk': return 'хуудас HTTP алдаагүй нээгдэнэ';
    case 'noConsoleErrors': return 'хөтөч JavaScript алдаа мэдээлэхгүй';
    case 'confirmationShown': return 'үйлдлийн дараа программ баталгаажуулалт харуулна';
    case 'duplicateRefused': return 'ижил үйлдлийг дахин хийхэд хоёр дахь бүртгэл үүсэхгүй (батлагдсан бүртгэлийн жагсаалтаар тоолсон)';
    case 'duplicateWarningShown': return 'ижил үйлдлийг дахин хийхэд аль хэдийн байгаа гэсэн мэдэгдэл харагдана';
    case 'rowChanged': return `"${a.row}" мөр үйлдлийн дараа өөрчлөлтийг харуулна`;
  }
};
const locTextMn = (l: Locator) => ('role' in l ? `"${l.name}" ${l.role === 'button' ? 'товч' : l.role === 'link' ? 'холбоос' : 'элемент'}` : 'label' in l ? `"${l.label}" талбар` : 'testId' in l ? `${l.testId} элемент` : `"${l.text}" бичиг`);
/** Plain steps to repeat a case (English, Mongolian). Synthetic values are named, never real data. */
export function caseSteps(c: TestCase): { en: string[]; mn: string[] } {
  const en: string[] = c.role ? [`Sign in as the ${c.role} test account`] : []; const mn: string[] = c.role ? [`${c.role} тест бүртгэлээр нэвтэрнэ`] : [];
  for (const st of c.steps) {
    switch (st.op) {
      case 'navigate': en.push(`Open ${st.path}`); mn.push(`${st.path} хуудсыг нээнэ`); break;
      case 'click': en.push(`Press ${locText(st.target)}`); mn.push(`${locTextMn(st.target)}-ийг дарна`); break;
      case 'fill': en.push(`Fill ${locText(st.target)} with test data (${st.value.synthetic})`); mn.push(`${locTextMn(st.target)}-д тест өгөгдөл оруулна (${st.value.synthetic})`); break;
      case 'select': en.push(`Choose "${st.option}" in ${locText(st.target)}`); mn.push(`${locTextMn(st.target)}-оос "${st.option}"-г сонгоно`); break;
      case 'waitFor': en.push(`Wait until ${locText(st.target)} appears`); mn.push(`${locTextMn(st.target)} гарч иртэл хүлээнэ`); break;
      case 'capture': break;
    }
  }
  if ((c.repeat?.times ?? 1) > 1) { en.push(`Repeat the steps above ${c.repeat!.times} times in total`); mn.push(`Дээрх алхмуудыг нийт ${c.repeat!.times} удаа давтана`); }
  return { en, mn };
}
const locText = (l: Locator) => ('role' in l ? `the ${l.role} "${l.name}"` : 'label' in l ? `the field "${l.label}"` : 'testId' in l ? `element ${l.testId}` : `the text "${l.text}"`);

/** Verdict of one case from all its attempts. A failure must reproduce on a re-run before it is reported as FAIL. */
export function caseResult(c: TestCase, attempts: CaseObservation[], obs: Observations, conflicts: StateConflict[] = [], plan?: InspectionPlan): { status: Result; reason: string; failed: number[]; attempt?: CaseObservation } {
  // a result obtained from a starting state another case changed (or that was not as required) says nothing about the software
  const doubt = attempts.length && plan ? stateDoubt(c, attempts[0], plan, conflicts) : null;
  if (doubt) return { status: 'INCONCLUSIVE', reason: doubt, failed: [], attempt: attempts[0] };
  const refused = attempts.map(controlDoubt).find(Boolean);
  if (refused) return { status: 'INCONCLUSIVE', reason: refused, failed: [], attempt: attempts[0] };
  if (!attempts.length) {
    const blocked = obs.stopReason.startsWith('blocked') || obs.stopReason.startsWith('grant');
    return { status: blocked ? 'BLOCKED_ACCESS' : 'NOT_TESTED', reason: blocked ? obs.stopReason : 'not executed', failed: [] };
  }
  const verdict = (a: CaseObservation): Result => {
    if (!a.completed) return /outside the authorised scope|blocked/.test(a.error ?? '') ? 'BLOCKED_ACCESS' : 'ERROR';
    if (a.assertions.length !== c.assertions.length) return 'INCONCLUSIVE';
    if (a.assertions.some((x) => x.observed === false)) return 'FAIL';
    if (a.assertions.some((x) => x.observed === null)) return 'INCONCLUSIVE';
    return 'PASS';
  };
  // a case that asserts nothing checked nothing: it can never be evidence that the requirement works (held-out false passes)
  if (!c.assertions.length) return { status: 'INCONCLUSIVE', reason: 'the check had no expected outcome, so it could not show the requirement works', failed: [], attempt: attempts[0] };
  const vs = attempts.map(verdict);
  const first = attempts[0]!;
  if (vs[0] === 'FAIL') {
    if (vs.length > 1 && vs.slice(1).some((v) => v === 'PASS')) return { status: 'INCONCLUSIVE', reason: 'failed once, passed on an identical re-run (flaky)', failed: [], attempt: first };
    // the expected outcome was assumed, not stated by the requirement: a contradiction of an assumption is no defect
    if (c.assumption) return { status: 'INCONCLUSIVE', reason: c.assumptionKind === 'discoverability' ? `did not match the wording or place assumed for an outcome the requirement states; the application's own signal was not found (${c.assumption})` : `did not match an assumed outcome that needs the buyer's confirmation (${c.assumption})`, failed: [], attempt: first };
    const failed = first.assertions.filter((x) => x.observed === false).map((x) => x.index);
    // two business records counted through the approved record view are the defect itself, whatever page came last
    const byRecords = first.assertions.some((x) => x.observed === false && x.basis === 'records');
    // landing on a "not found" page shows the steps went to a wrong address, not that the business rule failed in the
    // claimed way — unless the check is about the page being available
    if (!byRecords && first.finalStatus !== null && [404, 405, 410].includes(first.finalStatus) && !failed.some((i) => ['httpOk', 'urlPath'].includes(c.assertions[i]!.kind)))
      return { status: 'INCONCLUSIVE', reason: `the steps ended on an error page (HTTP ${first.finalStatus}); that alone does not show the requirement fails`, failed: [], attempt: first };
    // a server error is a transport or availability problem, reported apart from business failures: it decides a
    // requirement only when the check is about the page being available (directive 2026-12-13 §2)
    if (!byRecords && first.finalStatus !== null && first.finalStatus >= 500 && !failed.some((i) => ['httpOk', 'urlPath'].includes(c.assertions[i]!.kind)))
      return { status: 'INCONCLUSIVE', reason: `the steps ended on a server error (HTTP ${first.finalStatus}); that is a transport or availability problem, not evidence about the business rule`, failed: [], attempt: first };
    // a failure without any recorded evidence (no screenshot, no page text) is not reported as a defect
    if (!first.assertions.some((x) => x.observed === false && x.evidence) && !first.pageText)
      return { status: 'INCONCLUSIVE', reason: 'a check did not hold, but no evidence of it was recorded', failed: [], attempt: first };
    return { status: 'FAIL', reason: vs.length > 1 ? 'failed and reproduced on an identical re-run' : first.reproduction ? `failed (${first.reproduction})` : 'failed (not re-run)', failed, attempt: first };
  }
  // a pass judged by an assumed outcome (or a check that covers the requirement only partly) is not adequate evidence
  if (vs[0] === 'PASS' && c.assumption) return { status: 'INCONCLUSIVE', reason: c.assumptionKind === 'discoverability' ? `passed only on wording or a place assumed for the outcome, not confirmed by what the application showed (${c.assumption})` : `passed only under an assumption that needs the buyer's confirmation (${c.assumption})`, failed: [], attempt: first };
  // run 3: an undecided check says why ("a status label is not a confirmation; a person should decide"), so the buyer
  // report, the register and monitoring carry the reason instead of a generic "incomplete observation"
  const undecided = first.assertions.find((x) => x.observed === null && x.detail)?.detail;
  return { status: vs[0]!, reason: vs[0] === 'PASS' ? 'all assertions observed' : first.error ?? undecided ?? 'incomplete observation', failed: [], attempt: first };
}

/** Who an early stop is attributable to. Only 'target' and 'assertion' can speak about the inspected software. */
export type FailureClass = 'none' | 'target' | 'worker' | 'policy' | 'credential' | 'timeout' | 'provider' | 'assertion' | 'cancelled';
export function classifyStop(stopReason: string): FailureClass {
  const r = stopReason.toLowerCase();
  if (r === 'completed') return 'none';
  if (r === 'stopped by user') return 'cancelled';
  if (/inspection network|broker|proxy|tengvori error|refused the connection/.test(r)) return 'policy';
  if (/^blocked|^grant|outside the authorised scope/.test(r)) return 'policy';
  if (/sign-in|credential|password|test account/.test(r)) return 'credential';
  if (/budget exhausted|time budget|timed? ?out/.test(r)) return 'timeout';
  if (/model|provider|credits|anthropic/.test(r)) return 'provider';
  return 'worker';
}
/** Failures on Tengvori's side that can distort what was observed (a cancellation stops the run but leaves earlier
 *  observations intact); none of them can by itself establish a defect in the inspected software. */
export const OUR_SIDE: ReadonlySet<FailureClass> = new Set(['worker', 'policy', 'provider']);

const SEV: Record<Requirement['importance'], Severity> ={ critical: 'critical', important: 'high', nice: 'medium' };

export interface Verified { requirements: RequirementResult[]; findings: Finding[]; cases: { caseId: string; status: Result; reason: string }[] }

export function verify(plan: InspectionPlan, obs: Observations): Verified {
  const findings: Finding[] = [];
  const caseRes = new Map<string, { status: Result; reason: string; failed: number[] }>();
  const conflicts = stateConflicts(plan.cases);
  const values = oracleValues(plan);
  // which requirement each assertion speaks for (isolation.ts): a failure counts only against the requirement it shows
  const owners = new Map<string, AssertionOwner[]>(plan.cases.filter((x) => !x.explore).map((c) => [c.id, assertionOwners(plan, c, values)]));
  for (const c of plan.cases.filter((x) => !x.explore)) {   // exploration never decides anything
    const attempts = obs.cases.filter((x) => x.caseId === c.id).sort((a, b) => a.attempt - b.attempt);
    const r = caseResult(c, attempts, obs, conflicts, plan);
    caseRes.set(c.id, r);
    const hit = r.status === 'FAIL' ? c.requirementIds.filter((id) => requirementFailure(owners.get(c.id)!, r.failed, id, c).against.length) : [];
    if (r.status === 'FAIL' && r.attempt && hit.length) {
      const req = plan.requirements.filter((q) => hit.includes(q.id));
      const sev = req.map((q) => SEV[q.importance]).sort((a, b) => ['critical', 'high', 'medium', 'low', 'info'].indexOf(a) - ['critical', 'high', 'medium', 'low', 'info'].indexOf(b))[0] ?? 'medium';
      findings.push({ id: `F-${c.id}`, title: req[0]?.statement ?? c.title, severity: sev, status: 'FAIL', requirementIds: hit, caseId: c.id,
        expected: r.failed.map((i) => describe(c, i)).join('; '), observed: r.attempt.assertions.filter((x) => x.observed === false).map((x) => x.detail).join('; '),
        where: r.attempt.finalUrl, evidence: r.attempt.assertions.map((x) => x.evidence).filter((x): x is string => !!x), category: 'functional', confidence: 'deterministic',
        steps: caseSteps(c).en, remediation: 'Make the behaviour match the requirement, then ask for a retest.',
        mn: { title: req[0]?.statement ?? c.title, expected: r.failed.map((i) => describeMn(c, i)).join('; '), observed: r.attempt.assertions.filter((x) => x.observed === false).map((x) => x.detail).join('; '), steps: caseSteps(c).mn, remediation: 'Ажиллагааг шаардлагад нийцүүлж засаад дахин шалгуулах.' } });
    }
  }
  // after a stop on our side, page-level problems (HTTP status, file and script errors) may be our own network at work
  const ours = OUR_SIDE.has(classifyStop(obs.stopReason));
  const web = plan.websiteCheck.enabled && !ours ? groupFindings(websiteFindings(obs.pages)) : [];
  const WEB_MATCH: Record<string, (f: Finding) => boolean> = {
    availability: (f) => f.id.startsWith('W-HTTP'), errors: (f) => f.id.startsWith('W-JS') || f.id.startsWith('W-ASSET'),
    mobile: (f) => f.id.startsWith('W-LAYOUT'), accessibility: (f) => f.category === 'accessibility',
  };
  // a case's verdict for one requirement: a failure only on checks another requirement owns says nothing about this one
  const statusFor = (q: Requirement, c: TestCase): { status: Result; reason: string } => {
    const r = caseRes.get(c.id)!;
    if (r.status !== 'FAIL') return r;
    const f = requirementFailure(owners.get(c.id)!, r.failed, q.id, c);
    return f.against.length ? r : { status: 'INCONCLUSIVE', reason: `${c.id} failed only on checks that are not about ${q.id} (${f.elsewhere})` };
  };
  const requirements: RequirementResult[] = plan.requirements.map((q) => withApi(q, inner(q)));
  function inner(q: Requirement): RequirementResult {
    if (q.method === 'website') {
      if (ours && obs.pages.length) return { requirementId: q.id, status: 'INCONCLUSIVE', caseIds: [], reason: `not confirmed: the inspection stopped on Tengvori's side (${obs.stopReason})` };
      if (!plan.websiteCheck.enabled || !obs.pages.length) return { requirementId: q.id, status: obs.stopReason === 'completed' ? 'NOT_TESTED' : 'INCONCLUSIVE', caseIds: [], reason: 'no pages were inspected' };
      const hit = web.filter(WEB_MATCH[q.check ?? ''] ?? (() => false));
      for (const f of hit) if (!f.requirementIds.includes(q.id)) f.requirementIds.push(q.id);
      return { requirementId: q.id, status: hit.length ? 'FAIL' : 'PASS', caseIds: [], reason: hit.length ? `${hit.length} issue(s) on visited pages` : `no issue on ${obs.pages.length} visited page(s)` };
    }
    if (q.method === 'access') return accessResult(q, plan, obs, findings);
    if (q.method === 'source' && q.sourceCheck) return sourceResult(q, obs.source, findings);
    // business assertions on API responses: their own verdict, separate from the technical (status/schema) verdict
    const apiPaths = new Map((plan.api?.checks ?? []).map((c) => [c.id, c.path]));
    if (q.method === 'api' && q.apiExpectations?.length) return businessResult(q, plan.api?.expectations ?? [], obs.api, findings, plan.api?.base ?? '', apiPaths);
    if (q.method === 'api' && q.apiChecks?.length) return apiResult(q, plan.api?.checks ?? [], obs.api, obs.stopReason, findings, plan.api?.base ?? '');
    const cs = plan.cases.filter((c) => !c.explore && c.requirementIds.includes(q.id));
    if (q.method === 'manual') return { requirementId: q.id, status: 'MANUAL_REQUIRED', caseIds: [], reason: 'needs a person to check' };
    if (q.method === 'source' && obs.source?.repos.some((r) => !r.error)) return { requirementId: q.id, status: 'MANUAL_REQUIRED', caseIds: [], reason: 'needs a person to compare with the code' };
    // an API requirement from a document is not linked to API operations: with API checks in the plan that is "not
    // tested", not missing access (the truth audit found the access message shown although access had been given)
    if (q.method === 'api' && q.source.kind !== 'developer_handover' && plan.api?.checks.length) return { requirementId: q.id, status: 'NOT_TESTED', caseIds: [], reason: 'no approved API check is linked to this requirement' };
    if (q.method === 'source' || q.method === 'api') return { requirementId: q.id, status: 'BLOCKED_ACCESS', caseIds: [], reason: q.method === 'source' ? 'no repository access was provided' : 'no API access was provided' };
    if (!cs.length) return { requirementId: q.id, status: 'NOT_TESTED', caseIds: [], reason: 'no approved check covers it' };
    const st = cs.map((c) => statusFor(q, c).status);
    // with compiled obligations, one passing case may show the requirement even if another case for it was inconclusive
    const compiled = (plan.obligations ?? []).some((o) => o.requirementId === q.id);
    const status = st.includes('FAIL') ? 'FAIL' : st.every((s) => s === 'PASS') || (compiled && st.includes('PASS')) ? 'PASS' : worst(st);
    const reason = cs.map((c) => statusFor(q, c).reason).join('; ');
    if (compiled) {
      const cov = obligationCoverage(q, plan, new Map([...caseRes].map(([k, v]) => [k, v.status])), values);
      const missing = cov.filter((o) => o.mandatory && !o.covered);
      if (status === 'PASS' && missing.length) return { requirementId: q.id, status: 'INCONCLUSIVE', caseIds: cs.map((c) => c.id), obligations: cov,
        reason: `the checks passed but ${missing.length} of ${cov.filter((o) => o.mandatory).length} promised part(s) were not shown: ${missing.map((o) => `${o.id} "${o.text}" (${o.why})`).join('; ')}` };
      return { requirementId: q.id, status, caseIds: cs.map((c) => c.id), reason: status === 'PASS' ? `every promised part was shown: ${cov.map((o) => `${o.id} by ${o.by}`).join(', ')}` : reason, obligations: cov };
    }
    if (status === 'PASS') {
      // every observable promise in the requirement needs an assertion that looks for it; proving the easy half of a
      // sentence ("the booking was stored") is not evidence for the half it does not check ("and sees a confirmation")
      const missing = uncoveredPromises(q.statement, cs.flatMap((c) => c.assertions));
      if (missing.length) return { requirementId: q.id, status: 'INCONCLUSIVE', caseIds: cs.map((c) => c.id),
        reason: `the checks passed but none of them looks for ${missing.map((m) => `"${m.word}"`).join(', ')}, which the requirement promises` };
    }
    return { requirementId: q.id, status, caseIds: cs.map((c) => c.id), reason };
  }
  // UI-to-API consistency (phase 1.6): a buyer requirement shown in the browser AND linked to API expectations passes only
  // when both show it with the same independent value; either failure fails it
  function withApi(q: Requirement, r: RequirementResult): RequirementResult {
    if (q.method === 'api' || !q.apiExpectations?.length) return r;
    const b = businessResult(q, plan.api?.expectations ?? [], obs.api, findings, plan.api?.base ?? '', new Map((plan.api?.checks ?? []).map((c) => [c.id, c.path])));
    if (r.status === 'NOT_TESTED' && !r.caseIds.length) return { ...b, reason: `API: ${b.reason}` };
    const fail = [r, b].filter((x) => x.status === 'FAIL');
    if (fail.length) return { ...r, status: 'FAIL', reason: [r.status === 'FAIL' ? `browser: ${r.reason}` : '', b.status === 'FAIL' ? `API: ${b.reason}` : ''].filter(Boolean).join(' · ') };
    if (r.status === 'PASS' && b.status === 'PASS') return { ...r, reason: `browser and API agree: ${b.reason}` };
    const other = r.status === 'PASS' ? b : r;
    return { ...r, status: other.status === 'PASS' ? 'PASS' : 'INCONCLUSIVE', reason: `browser: ${r.reason} · API: ${b.reason}` };
  }
  // a stop by the buyer is a cancellation, not a missing check
  if (obs.stopReason === 'stopped by user') for (const r of requirements) if (r.status === 'NOT_TESTED' || r.status === 'INCONCLUSIVE') { r.status = 'CANCELLED'; r.reason = `cancelled before it was checked (${r.reason})`; }
  findings.push(...web);
  return { requirements, findings, cases: plan.cases.filter((c) => !c.explore).map((c) => ({ caseId: c.id, ...caseRes.get(c.id)! })) };
}

const SIGNIN_BLOCK: Record<string, string> = {
  wrong_credentials: 'the test account could not sign in; check its user name and password',
  second_step_required: 'sign-in asks for a second step (a code); a person has to help with an assisted sign-in',
  captcha: 'sign-in shows a CAPTCHA; a person has to help with an assisted sign-in',
  no_login_form: 'no sign-in form was found on the sign-in page',
};
/** Signed-in checks. An access failure must reproduce on a second attempt; sign-in problems are access limits, not defects. */
function accessResult(q: Requirement, plan: InspectionPlan, obs: Observations, findings: Finding[]): RequirementResult {
  const ac = q.accessCheck!; const role = plan.access?.find((a) => a.role === ac.role);
  const si = obs.signIns?.find((s) => s.role === ac.role);
  const res = (status: Result, reason: string): RequirementResult => ({ requirementId: q.id, status, caseIds: [], reason });
  if (!role) return res('NOT_TESTED', 'no test role');
  if (!si) return res(obs.stopReason === 'completed' ? 'NOT_TESTED' : 'INCONCLUSIVE', `sign-in as ${ac.role} was not attempted`);
  if (si.outcome === 'error') return res('ERROR', si.detail);
  if (si.outcome !== 'signed_in') return res('BLOCKED_ACCESS', SIGNIN_BLOCK[si.outcome] ?? si.detail);
  if (ac.kind === 'signin') return res('PASS', `signed in; landed on ${safePath(si.landedOn)}`);
  const paths = ac.kind === 'allowed' ? role.allowed : role.denied;
  if (!paths.length) return res('NOT_APPLICABLE', 'no pages were listed');
  const bad = (o: AccessObservation) => {
    const toLogin = safePath(o.finalUrl) === role.loginPath;
    const opened = o.status !== null && o.status < 400 && !toLogin && !o.denialSignal;
    return ac.kind === 'allowed' ? !opened : opened;
  };
  const failed: string[] = []; const flaky: string[] = []; const missing: string[] = [];
  for (const p of paths) {
    const tries = (obs.access ?? []).filter((o) => o.role === ac.role && o.path === p && o.expectation === ac.kind).sort((a, b) => a.attempt - b.attempt);
    if (!tries.length) { missing.push(p); continue; }
    if (!bad(tries[0]!)) continue;
    if (tries.length > 1 && !bad(tries[1]!)) { flaky.push(p); continue; }
    failed.push(p);
    const o = tries[0]!;
    const whatMn = o.status === null ? 'нээгдсэнгүй' : safePath(o.finalUrl) === role.loginPath ? 'нэвтрэх хуудас руу шилжүүлсэн' : o.denialSignal ? `хуудсанд "${o.denialSignal}" гэж гарсан` : `хуудас нээгдсэн (HTTP ${o.status})`;
    const what = o.status === null ? 'did not load' : safePath(o.finalUrl) === role.loginPath ? 'redirected to the sign-in page' : o.denialSignal ? `the page says "${o.denialSignal}"` : `the page opened (HTTP ${o.status})`;
    findings.push(ac.kind === 'denied'
      ? { id: `A-${ac.role}-denied-${p}`, title: `A ${ac.role} account can open ${p}`, severity: 'high', status: 'FAIL', requirementIds: [q.id], expected: `Access to ${p} is refused for ${ac.role}`, observed: what, where: o.finalUrl, evidence: o.evidence ? [o.evidence] : [], category: 'access', confidence: 'deterministic',
          steps: [`Sign in as the ${ac.role} test account on ${role.loginPath}`, `Open ${p}`], remediation: `Restrict ${p} to the roles that need it, and enforce it on the server rather than only hiding links.`,
          mn: { title: `${ac.role} бүртгэл ${p} хуудсыг нээж чадаж байна`, expected: `${ac.role}-д ${p} хуудсанд хандах эрх олгогдохгүй`, observed: whatMn, steps: [`${role.loginPath} хуудсанд ${ac.role} тест бүртгэлээр нэвтэрнэ`, `${p} хуудсыг нээнэ`], remediation: `${p} хуудсыг зөвхөн шаардлагатай эрхтэй хэрэглэгчдэд зөвшөөрч, холбоосыг нуухаар бус сервер талд хориглох.` } }
      : { id: `A-${ac.role}-allowed-${p}`, title: `${ac.role} cannot open ${p}`, severity: 'high', status: 'FAIL', requirementIds: [q.id], expected: `${p} opens for ${ac.role}`, observed: what, where: o.finalUrl, evidence: o.evidence ? [o.evidence] : [], category: 'access', confidence: 'deterministic',
          steps: [`Sign in as the ${ac.role} test account on ${role.loginPath}`, `Open ${p}`], remediation: `Check the permissions and the page for ${ac.role}; it should open without an error.`,
          mn: { title: `${ac.role} ${p} хуудсыг нээж чадахгүй байна`, expected: `${p} хуудас ${ac.role}-д нээгдэнэ`, observed: whatMn, steps: [`${role.loginPath} хуудсанд ${ac.role} тест бүртгэлээр нэвтэрнэ`, `${p} хуудсыг нээнэ`], remediation: `${ac.role}-ийн эрх болон хуудсыг шалгаж, алдаагүй нээгддэг болгох.` } });
  }
  if (failed.length) return res('FAIL', `${failed.length} of ${paths.length} page(s) ${ac.kind === 'allowed' ? 'did not open' : 'opened although they should not'}, reproduced on a second attempt`);
  if (flaky.length) return res('INCONCLUSIVE', `result changed between attempts on ${flaky.join(', ')}`);
  if (missing.length) return res(obs.stopReason === 'completed' ? 'NOT_TESTED' : 'INCONCLUSIVE', `${missing.length} page(s) were not checked (${obs.stopReason})`);
  return res('PASS', `${paths.length} page(s) ${ac.kind === 'allowed' ? 'opened' : 'refused access'} as expected`);
}
const safePath = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };

/** Level A observations. These are facts about visited pages, labelled by category; security items are observations,
 *  not vulnerabilities. Every finding carries plain steps to see it again, a recommendation, and a Mongolian version. */
/** Plain-language titles for common automated accessibility rules (what a visitor experiences, not the rule text). */
const A11Y_PLAIN: Record<string, { en: string; mn: string }> = {
  'color-contrast': { en: 'Some text is hard to read against its background', mn: 'Зарим текст дэвсгэртэйгээ ялгарахгүй, уншихад хүндрэлтэй байна' },
  'image-alt': { en: 'Some images have no text description for screen readers', mn: 'Зарим зурагт дэлгэц уншигчид зориулсан тайлбар байхгүй' },
  'link-name': { en: 'Some links have no readable name', mn: 'Зарим холбоос уншигдах нэргүй байна' },
  'button-name': { en: 'Some buttons have no readable name', mn: 'Зарим товч уншигдах нэргүй байна' },
  'label': { en: 'Some form fields have no label', mn: 'Маягтын зарим талбарт нэр (label) байхгүй' },
  'html-has-lang': { en: 'The page does not declare its language', mn: 'Хуудас ямар хэл дээр байгаагаа заагаагүй' },
  'document-title': { en: 'The page has no title', mn: 'Хуудас гарчиггүй байна' },
  'aria-required-children': { en: 'Some interactive elements are built in a way screen readers cannot follow', mn: 'Зарим интерактив элементийн бүтцийг дэлгэц уншигч ойлгож чадахгүй' },
  'aria-required-parent': { en: 'Some interactive elements are built in a way screen readers cannot follow', mn: 'Зарим интерактив элементийн бүтцийг дэлгэц уншигч ойлгож чадахгүй' },
  'definition-list': { en: 'Some lists are structured incorrectly for screen readers', mn: 'Зарим жагсаалтын бүтэц дэлгэц уншигчид буруу харагдана' },
  'list': { en: 'Some lists are structured incorrectly for screen readers', mn: 'Зарим жагсаалтын бүтэц дэлгэц уншигчид буруу харагдана' },
  'listitem': { en: 'Some lists are structured incorrectly for screen readers', mn: 'Зарим жагсаалтын бүтэц дэлгэц уншигчид буруу харагдана' },
  'meta-viewport': { en: 'Zooming in is blocked on phones', mn: 'Гар утсан дээр томруулж харах боломжийг хаасан' },
  'duplicate-id-aria': { en: 'Some labels point to the wrong element', mn: 'Зарим тайлбар буруу элемент рүү заасан' },
  'select-name': { en: 'Some drop-down lists have no label', mn: 'Зарим сонголтын жагсаалтад нэр байхгүй' },
  'frame-title': { en: 'Some embedded frames have no title', mn: 'Зарим суулгасан хүрээ (iframe) гарчиггүй' },
};

export function websiteFindings(pages: PageObservation[]): Finding[] {
  const out: Finding[] = [];
  const add = (f: Omit<Finding, 'status' | 'requirementIds' | 'confidence'>) => out.push({ ...f, status: 'FAIL', requirementIds: [], confidence: 'deterministic' });
  for (const p of pages) {
    const path = new URL(p.url).pathname;
    const as = p.role ? ` (signed in as ${p.role})` : '', asMn = p.role ? ` (${p.role} эрхээр нэвтэрсэн)` : '';
    const open = p.role ? [`Sign in as the ${p.role} test account`, `Open ${p.url}`] : [`Open ${p.url}`];
    const openMn = p.role ? [`${p.role} тест бүртгэлээр нэвтэрнэ`, `${p.url} хаягийг нээнэ`] : [`${p.url} хаягийг нээнэ`];
    if (p.status === null || p.status >= 400) add({ id: `W-HTTP-${path}`, title: `Page ${path} does not load${as}`, severity: 'high', expected: 'The page loads (HTTP 2xx/3xx)', observed: p.status === null ? 'No response' : `HTTP ${p.status}`, where: p.url, evidence: p.evidence, category: 'website',
      steps: open, remediation: 'Fix the page, or remove it and every link to it.',
      mn: { title: `${path} хуудас нээгдэхгүй байна${asMn}`, expected: 'Хуудас алдаагүй нээгдэнэ', observed: p.status === null ? 'Хариу ирээгүй' : `HTTP ${p.status} алдаа`, steps: openMn, remediation: 'Хуудсыг засах эсвэл хуудас болон түүн рүү орох бүх холбоосыг устгах.' } });
    for (const e of p.consoleErrors.slice(0, 3)) add({ id: `W-JS-${path}-${out.length}`, title: `JavaScript error on ${path}${as}`, severity: 'medium', expected: 'No browser errors', observed: e.slice(0, 240), where: p.url, evidence: p.evidence, category: 'website',
      steps: [...open, 'Open the browser developer console'], remediation: 'Fix the script error shown in the browser console.',
      mn: { title: `${path} хуудсанд JavaScript алдаа гарч байна${asMn}`, expected: 'Хөтөч дээр алдаа гарахгүй', observed: e.slice(0, 240), steps: [...openMn, 'Хөтчийн developer console-ийг нээнэ'], remediation: 'Console дээр гарсан script-ийн алдааг засах.' } });
    for (const r of p.failedRequests.slice(0, 5)) add({ id: `W-ASSET-${path}-${out.length}`, title: `A file on ${path} fails to load${as}`, severity: 'medium', expected: 'All page resources load', observed: `${r.url} → ${r.status ?? r.reason}`, where: p.url, evidence: p.evidence, category: 'website',
      steps: open, remediation: 'Fix the file address or remove the reference to the missing file.',
      mn: { title: `${path} хуудасны нэг файл ачаалагдахгүй байна${asMn}`, expected: 'Хуудасны бүх файл ачаалагдана', observed: `${r.url} → ${r.status ?? r.reason}`, steps: openMn, remediation: 'Файлын хаягийг засах эсвэл байхгүй файлын холбоосыг устгах.' } });
    for (const o of p.overflow) add({ id: `W-LAYOUT-${path}-${o.viewport}`, title: `Page ${path} is wider than a ${o.viewport} screen${as}`, severity: 'medium', expected: `Content fits ${o.width}px without sideways scrolling`, observed: `Content is ${o.scrollWidth}px wide`, where: p.url, evidence: p.evidence, category: 'website',
      steps: [...open, `Make the window ${o.width} px wide (or open it on a ${o.viewport})`], remediation: 'Make the content fit narrow screens: no fixed widths wider than the screen; let tables scroll inside their own box.',
      mn: { title: `${path} хуудас ${o.viewport === 'phone' ? 'гар утасны' : 'таблетын'} дэлгэцнээс өргөн байна${asMn}`, expected: `Агуулга ${o.width}px өргөнд хажуу тийш гүйлгэхгүйгээр багтана`, observed: `Агуулгын өргөн ${o.scrollWidth}px`, steps: [...openMn, `Цонхны өргөнийг ${o.width}px болгоно`], remediation: 'Агуулгыг нарийн дэлгэцэнд багтаах: дэлгэцээс өргөн тогтмол хэмжээ хэрэглэхгүй, хүснэгтийг өөрийн хүрээнд гүйлгэдэг болгох.' } });
    for (const a of p.axe.filter((x) => x.impact === 'critical' || x.impact === 'serious')) {
      // buyers read what a visitor experiences; the scanner's rule text is kept for the developer under Advanced
      const plain = A11Y_PLAIN[a.id] ?? { en: 'Some content may be hard to use with assistive technology', mn: 'Зарим агуулгыг туслах технологиор ашиглахад хүндрэлтэй байж магадгүй' };
      add({ id: `W-A11Y-${path}-${a.id}`, rule: a.id, technical: `axe ${a.id} (${a.impact}): ${a.help}`, title: `${plain.en}${as}`, severity: a.impact === 'critical' ? 'high' : 'medium', expected: 'Automated accessibility rule passes', observed: `${a.nodes} element(s) fail rule ${a.id}`, where: p.url, evidence: p.evidence, category: 'accessibility',
        severityReason: { en: `Impact "${a.impact}" as rated by the automated accessibility rule; not tied to any requirement you approved, so it does not by itself block acceptance`, mn: `Автомат хүртээмжийн дүрмийн өөрийн үнэлгээ ("${a.impact}"); таны баталсан шаардлагатай холбоогүй тул дангаараа хүлээн авалтыг зогсоохгүй` },
        steps: [...open, `Check the elements named by rule ${a.id} with an accessibility checker`], remediation: `Follow the guidance of accessibility rule ${a.id}: ${a.help}.`,
        mn: { title: `${plain.mn}${asMn}`, expected: 'Хүртээмжийн автомат дүрэм хангагдана', observed: `${a.nodes} элемент ${a.id} дүрмийг хангахгүй байна`, steps: [...openMn, `${a.id} дүрмийн заасан элементүүдийг хүртээмжийн хэрэгслээр шалгана`], remediation: `${a.id} дүрмийн зааврын дагуу засах: ${a.help}.` } });
    }
    if (p.url.startsWith('https:') && p.mixedContent?.length) add({ id: `W-MIXED-${path}`, title: `Insecure (http) files requested by the secure page ${path}`, severity: 'info', expected: 'A secure (https) page loads only secure files', observed: p.mixedContent.slice(0, 5).join(', '), where: p.url, evidence: [], category: 'security_observation',
      steps: [`Open ${p.url}`, 'Open the browser console and look for "Mixed Content" messages'], remediation: 'Load every file over https.',
      mn: { title: `${path} аюулгүй (https) хуудас аюулгүй бус (http) файл хүссэн`, expected: 'Аюулгүй (https) хуудас зөвхөн аюулгүй файл ачаална', observed: p.mixedContent.slice(0, 5).join(', '), steps: [`${p.url}-г нээнэ`, 'Хөтчийн console-оос "Mixed Content" мессеж хайна'], remediation: 'Бүх файлыг https-ээр ачаална уу.' } });
    if (p.url.startsWith('https:')) {
      const h = p.headers;
      const missing = [!h['strict-transport-security'] && 'Strict-Transport-Security', !h['content-security-policy'] && 'Content-Security-Policy', !h['x-content-type-options'] && 'X-Content-Type-Options'].filter(Boolean) as string[];
      if (missing.length) add({ id: `W-HDR-${path}`, title: `Recommended security headers not observed on ${path}`, severity: 'info', expected: 'Common protective headers are sent', observed: `Not observed: ${missing.join(', ')}`, where: p.url, evidence: [], category: 'security_observation',
        remediation: 'Configure the web server to send these headers.',
        mn: { title: `${path} хуудсанд зөвлөмжит хамгаалалтын header илрээгүй`, expected: 'Түгээмэл хамгаалалтын header-ууд илгээгдэнэ', observed: `Илрээгүй: ${missing.join(', ')}`, remediation: 'Вэб серверийг эдгээр header-ийг илгээдэг болгож тохируулах.' } });
    }
  }
  return out;
}

/** The same rule failing on several pages is one finding with every affected page listed (buyers read issues, not rows). */
export function groupFindings(fs: Finding[]): Finding[] {
  // the full rule id: grouping by the id's last word mixed different rules ("aria-required-children" vs "…-children")
  const key = (f: Finding) => (f.category === 'accessibility' ? `a11y:${f.rule ?? f.id}` : f.category === 'security_observation' ? 'hdr' : f.id.startsWith('W-JS') ? `js:${f.observed}` : f.id.startsWith('W-ASSET') ? `asset:${f.observed}` : f.id);
  const groups = new Map<string, Finding[]>();
  for (const f of fs) { const k = key(f); groups.set(k, [...(groups.get(k) ?? []), f]); }
  return [...groups.values()].map((g) => {
    const f = g[0]!;
    if (g.length === 1) return f;
    const paths = [...new Set(g.map((x) => new URL(x.where).pathname))];
    if (paths.length === 1) return { ...f, evidence: g.flatMap((x) => x.evidence).slice(0, 6) };
    const hdr = f.category === 'security_observation';
    return { ...f, id: f.id.replace(/-\/[^-]*-/, '-*-'), title: hdr ? 'Recommended security headers not observed' : `${f.title} (${paths.length} pages)`, where: `${g[0]!.where} and ${paths.length - 1} more: ${paths.slice(1).join(', ')}`, evidence: g.flatMap((x) => x.evidence).slice(0, 6),
      ...(f.mn ? { mn: { ...f.mn, title: hdr ? 'Зөвлөмжит хамгаалалтын header илрээгүй' : `${f.mn.title} (${paths.length} хуудас)` } } : {}) };
  });
}

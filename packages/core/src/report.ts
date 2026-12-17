// Buyer report: built only from verified results; every number is recomputed from the approved requirement list.
// Layout follows the founder's reference (summary banner, verified / failed / not verified / total, coverage, issues).
// Page counts, automated checks and requirement counts are separate numbers and are never mixed. The report renders in
// English or Mongolian from one model; requirement text written by the buyer is shown as written.
import type { Dispute, Finding, FindingState, InspectionPlan, ItemReview, Observations, Result, ScopeGrant } from './types.js';
import { classifyStop, OUR_SIDE, type FailureClass, type Verified } from './verifier.js';
import { traceability, type TraceRow } from './trace.js';

const STOP_OWNER: Record<FailureClass, { en: string; mn: string }> = {
  none: { en: 'completed', mn: 'дууссан' },
  target: { en: 'the inspected software', mn: 'шалгасан програм' },
  assertion: { en: 'a check did not hold', mn: 'шалгалт хангагдаагүй' },
  worker: { en: 'a Tengvori error, not the software', mn: 'Tengvori-ийн алдаа, програмынх биш' },
  policy: { en: 'Tengvori network rules, not the software', mn: 'Tengvori-ийн сүлжээний дүрэм, програмынх биш' },
  credential: { en: 'test access', mn: 'тест хандалт' },
  timeout: { en: 'time or request limit', mn: 'хугацаа эсвэл хүсэлтийн хязгаар' },
  provider: { en: 'AI service unavailable', mn: 'AI үйлчилгээ ажиллаагүй' },
  cancelled: { en: 'stopped by you', mn: 'та зогсоосон' },
};

export type Lang = 'en' | 'mn';
/** AI-assisted pilot. `aiCaseIds` is trusted provenance recorded by the server when AI-proposed checks joined the plan; a
 *  check's id or title never decides it. `reviewed` is true only when every AI-assisted item has a final decision. */
export interface AssistedMeta { reviewed: boolean; reviewedAt?: string; aiCaseIds?: string[]; progress?: { decided: number; total: number } }
type T = { en: string; mn: string };
export type CoverageKey = 'functional' | 'contract' | 'signed_in' | 'website' | 'mobile' | 'accessibility' | 'source' | 'security';
export type Coverage = { key?: CoverageKey; area: string; state: 'action_required' | 'verified' | 'partial' | 'pending' | 'not_connected' | 'limited' | 'not_provided'; label: string; note: string; noteMn?: string };
export interface ReportModel {
  /** appended corrections (never stored inside the original report; added when it is shown) */
  corrections?: { at: string; kind: 'withdrawn' | 'corrected'; reason: string; reasonMn?: string; supersededBy?: string }[];
  schema: 'tengvori.report/1' | 'tengvori.report/2';
  project: { name: string; release: string; example: boolean;
    /** AI-assisted pilot inspection: findings and results need a person's review; no automatic acceptance recommendation */
    assisted?: AssistedMeta };
  generatedAt: string; startedAt?: string; environment: string; actionClass?: string; scopeOrigins: string[]; planDigest: string; jobId: string; browser: string;
  softwareVersion?: string | null;
  decision: { state: 'action_required' | 'issues_found' | 'incomplete' | 'ready_for_review' | 'preview' | 'not_conclusive' | 'assisted_review' | 'under_review'; headline: string; detail: string };
  /** every plan requirement including generic website checks (kept for comparisons); buyers see buyerCounts and websiteChecks */
  counts: { verified: number; failed: number; notVerified: number; total: number;
    /** machine failures a person still has to decide (disputed or AI-proposed); never in `failed` */
    underReview?: number };
  /** website_preview: no requirement of the buyer was checked, only generic public-page checks; never a software acceptance */
  kind?: 'website_preview' | 'acceptance';
  /** requirements the buyer approved (contract, answers, developer handover), never generic checks */
  buyerCounts?: { approved: number; verified: number; failed: number; notVerified: number; underReview?: number };
  /** generic public-page check categories (availability, browser errors, mobile layout, automated accessibility) */
  websiteChecks?: { total: number; passed: number; withIssues: number; notChecked: number };
  pages?: { discovered: number; inspected: number; signedIn: number };
  checksRun?: number;
  coverage: Coverage[];
  requirements: { id: string; statement: string; statementMn?: string; importance: string; status: Result; reason: string; source?: string;
    /** AI-assisted inspections: verified (deterministic, with evidence), observed (an AI-proposed check failed; a person has to
     *  confirm it), suggested (the outcome rests on an AI assumption) or unverified */
    label?: 'verified' | 'observed' | 'suggested' | 'unverified';
    /** AI-assisted inspections: the result rests on an AI-proposed check (server-side provenance, never the check's id) */
    ai?: boolean;
    /** evidence of the checks behind this requirement (AI-assisted inspections, for the reviewer) */
    evidence?: string[];
    review?: ItemReview;
    /** customer-facing state of a machine failure (`status` stays the machine verdict) */
    state?: FindingState; dispute?: Dispute }[];
  findings: Finding[];
  visited: string[]; notVisited: string[]; blocked: string[]; thirdParty: string[];
  /** navigations that landed outside the authorised scope (not inspected) */
  redirectedOut?: { from: string; to: string }[];
  signIns?: { role: string; outcome: string }[];
  writesBlocked?: number;
  sideEffects?: { method: string; url: string; at: string }[];
  accessLimits?: T[];
  retest?: { previousJobId: string; previousAt: string; fixed: string[]; newFailures: string[]; stillFailing: string[]; underReview?: string[] };
  /** requirement-to-evidence traceability per promise across browser, API, source and human evidence */
  traceability?: TraceRow[];
  /** AI-written plain-language notes per finding; they never change a result */
  aiNotes?: Record<string, { plain: string; developerAction: string }>;
  limitations: string[];
}

const SEV_ORDER = ['critical', 'high', 'medium', 'low', 'info'];
const COVERAGE_LABEL: Record<Coverage['state'], T> = {
  action_required: { en: 'Action required', mn: 'Засвар шаардлагатай' }, verified: { en: 'Verified within scope', mn: 'Хүрээнд баталгаажсан' },
  partial: { en: 'Partially verified', mn: 'Хэсэгчлэн баталгаажсан' }, pending: { en: 'Not yet verified', mn: 'Хараахан баталгаажаагүй' },
  not_connected: { en: 'Not connected', mn: 'Холбогдоогүй' }, limited: { en: 'Limited scope', mn: 'Хязгаарлагдмал хүрээ' }, not_provided: { en: 'Not provided', mn: 'Өгөгдөөгүй' },
};
const AREA: Record<CoverageKey, T> = {
  functional: { en: 'Functional requirements', mn: 'Функциональ шаардлага' }, contract: { en: 'Contract requirements', mn: 'Гэрээний шаардлага' },
  signed_in: { en: 'Signed-in features', mn: 'Нэвтэрсэн хэсгийн ажиллагаа' }, website: { en: 'Website quality', mn: 'Вэбсайтын чанар' },
  mobile: { en: 'Mobile responsiveness', mn: 'Гар утас, таблетад тохирох байдал' }, accessibility: { en: 'Accessibility (automated rules)', mn: 'Хүртээмж (автомат дүрэм)' },
  source: { en: 'Source code review', mn: 'Эх кодын хяналт' }, security: { en: 'Security assessment', mn: 'Аюулгүй байдлын үнэлгээ' },
};
export const DECISION: Record<ReportModel['decision']['state'], { headline: T; detail: T }> = {
  action_required: { headline: { en: 'Action required before acceptance', mn: 'Хүлээн авахаас өмнө засвар шаардлагатай' }, detail: { en: 'Some important requirements failed during the inspection.', mn: 'Чухал шаардлагуудын зарим нь шалгалтаар унасан байна.' } },
  issues_found: { headline: { en: 'Review before acceptance', mn: 'Хүлээн авахаас өмнө хянана уу' }, detail: { en: 'Some lower-priority checks failed. Review them with your developer.', mn: 'Бага ач холбогдолтой зарим шалгалт амжилтгүй болсон. Хөгжүүлэгчтэйгээ хамт хянана уу.' } },
  incomplete: { headline: { en: 'Inspection incomplete — {n} requirement(s) remain unverified', mn: 'Шалгалт дутуу — {n} шаардлага баталгаажаагүй' }, detail: { en: 'Do not treat an unverified requirement as accepted. Provide the missing access or evidence and retest.', mn: 'Баталгаажаагүй шаардлагыг хүлээн авсан гэж үзэж болохгүй. Дутуу хандалт эсвэл нотолгоог өгөөд дахин шалгуулна уу.' } },
  preview: { headline: { en: 'Website preview — not a software acceptance inspection', mn: 'Вэбсайтын урьдчилсан шалгалт — програм хангамжийн хүлээн авалт биш' }, detail: { en: 'Only public pages were checked with generic checks. None of your requirements, signed-in features, business workflows, API or source code were checked. Add what you paid for and test access to inspect the software itself.', mn: 'Зөвхөн нийтийн хуудсуудыг ерөнхий шалгалтаар шалгасан. Таны шаардлага, нэвтэрсэн хэсэг, бизнесийн урсгал, API, эх кодыг шалгаагүй. Програмыг өөрийг нь шалгуулахын тулд юуны төлөө төлснөө болон тест хандалтаа нэмнэ үү.' } },
  not_conclusive: { headline: { en: 'Inspection did not complete — no recommendation', mn: 'Шалгалт гүйцээгүй — зөвлөмж өгөхгүй' }, detail: { en: 'The inspection stopped because of a problem on Tengvori\'s side, not in your software. Nothing here should be used for an acceptance decision. Run it again.', mn: 'Шалгалт таны програмын биш, Tengvori-ийн талын асуудлаас болж зогссон. Үүнийг хүлээн авах шийдвэрт бүү ашигла. Дахин ажиллуулна уу.' } },
  assisted_review: { headline: { en: 'AI-assisted inspection — human review required', mn: 'AI-тай хийсэн шалгалт — хүний хяналт шаардлагатай' }, detail: { en: 'This inspection may not identify every issue. Review the evidence and unverified requirements before accepting software delivery.', mn: 'Энэ шалгалт бүх асуудлыг илрүүлж чадахгүй байж болно. Програмыг хүлээн авахаас өмнө нотолгоо болон баталгаажаагүй шаардлагуудыг хянана уу.' } },
  under_review: { headline: { en: 'Failures under review — no recommendation yet', mn: 'Олдвор хянагдаж байна — зөвлөмж хараахан өгөхгүй' }, detail: { en: 'Some checks failed, but their evidence is disputed or rests on an AI-proposed check. A person decides each one; until then they are not confirmed defects and no acceptance recommendation is made.', mn: 'Зарим шалгалт унасан боловч нотолгоо нь маргаантай эсвэл AI-ийн санал болгосон шалгалтад тулгуурласан. Хүн тус бүрийг шийднэ; тэр болтол батлагдсан алдаа биш бөгөөд хүлээн авах зөвлөмж өгөхгүй.' } },
  ready_for_review: { headline: { en: 'No problems found within the inspected scope', mn: 'Шалгасан хүрээнд асуудал олдсонгүй' }, detail: { en: 'Every requirement in this plan was checked and passed. This covers only what is listed below; the acceptance decision is yours.', mn: 'Энэ төлөвлөгөөний бүх шаардлагыг шалгаж, бүгд амжилттай. Энэ нь зөвхөн доор жагсаасан зүйлийг хамарна; хүлээн авах шийдвэрийг та гаргана.' } },
};
export const STATUS_TEXT: Record<Result, T> = {
  PASS: { en: 'Verified', mn: 'Баталгаажсан' }, FAIL: { en: 'Failed', mn: 'Шаардлага хангаагүй' }, BLOCKED_ACCESS: { en: 'Blocked access', mn: 'Хандах эрх дутуу' },
  NOT_TESTED: { en: 'Not tested', mn: 'Шалгаагүй' }, MANUAL_REQUIRED: { en: 'Manual review required', mn: 'Хүнээр шалгуулах шаардлагатай' },
  INCONCLUSIVE: { en: 'Inconclusive', mn: 'Дүгнэхэд мэдээлэл хангалтгүй' }, ERROR: { en: 'Could not run', mn: 'Ажиллуулж чадаагүй' },
  CANCELLED: { en: 'Cancelled', mn: 'Цуцалсан' }, NOT_APPLICABLE: { en: 'Not applicable', mn: 'Хамааралгүй' },
};
export const SEVERITY: Record<string, T> = { critical: { en: 'Critical', mn: 'Ноцтой' }, high: { en: 'High', mn: 'Өндөр' }, medium: { en: 'Medium', mn: 'Дунд' }, low: { en: 'Low', mn: 'Бага' }, info: { en: 'Info', mn: 'Мэдээлэл' } };
const LIMITATIONS: T[] = [
  { en: 'This report covers only the checks listed here, run in the stated environment at the stated time.', mn: 'Энэ тайлан зөвхөн энд жагсаасан шалгалтуудыг, заасан орчинд, заасан цагт хамарна.' },
  { en: 'Pages that were not visited, signed-in features without test access, and backend behaviour without API access were not tested.', mn: 'Нээгээгүй хуудас, тест бүртгэлгүй нэвтэрсэн хэсэг, API хандалтгүй сервер талын ажиллагааг шалгаагүй.' },
  { en: 'It is not a security certification, legal opinion or guarantee of software quality. The acceptance decision is yours.', mn: 'Энэ нь аюулгүй байдлын гэрчилгээ, хуулийн дүгнэлт эсвэл чанарын баталгаа биш. Хүлээн авах шийдвэрийг та гаргана.' },
];
const L: Record<string, T> = {
  report: { en: 'Software acceptance report', mn: 'Програм хангамж хүлээн авах тайлан' }, example: { en: 'Example · synthetic test application', mn: 'Жишээ · туршилтын зохиомол програм' },
  verified: { en: 'Verified', mn: 'Баталгаажсан' }, failed: { en: 'Failed', mn: 'Шаардлага хангаагүй' }, notVerified: { en: 'Not verified', mn: 'Баталгаажаагүй' }, total: { en: 'Total requirements', mn: 'Нийт шаардлага' },
  pages: { en: 'Pages', mn: 'Хуудас' }, discovered: { en: 'found', mn: 'илэрсэн' }, inspected: { en: 'inspected', mn: 'шалгасан' }, signedIn: { en: 'page views after sign-in', mn: 'нэвтэрсний дараах хуудас үзэлт' },
  checks: { en: 'Automated checks run', mn: 'Хийгдсэн автомат шалгалт' }, coverage: { en: 'Inspection coverage', mn: 'Шалгалтын хамрах хүрээ' },
  issues: { en: 'Issues requiring attention', mn: 'Анхаарах асуудлууд' }, none: { en: 'No issues were found by the selected checks.', mn: 'Сонгосон шалгалтаар асуудал илрээгүй.' },
  expected: { en: 'Expected', mn: 'Хүлээгдэж буй ажиллагаа' }, observed: { en: 'Observed', mn: 'Бодитоор илэрсэн ажиллагаа' }, where: { en: 'Where', mn: 'Хаана' }, evidence: { en: 'Evidence', mn: 'Нотолгоо' },
  steps: { en: 'Steps to see it', mn: 'Давтан шалгах алхам' }, fix: { en: 'Recommendation', mn: 'Зөвлөмж' }, ai: { en: 'In plain words (written by AI; it does not change the result)', mn: 'Энгийн үгээр (AI бичсэн; үр дүнг өөрчлөхгүй)' },
  requirements: { en: 'Software requirements', mn: 'Программд тавигдах шаардлага' }, fromDoc: { en: 'From your document', mn: 'Таны баримтаас' },
  observations: { en: 'Observations', mn: 'Ажиглалт' }, developer: { en: 'What to send to your developer', mn: 'Хөгжүүлэгчид илгээх жагсаалт' },
  access: { en: 'Access limitations', mn: 'Хандалтын хязгаарлалт' }, retest: { en: 'Retest history', mn: 'Дахин шалгалтын түүх' },
  fixedSince: { en: 'Fixed since the previous inspection', mn: 'Өмнөх шалгалтаас хойш засагдсан' }, newFail: { en: 'New failures', mn: 'Шинээр илэрсэн' }, still: { en: 'Still failing', mn: 'Засагдаагүй хэвээр' }, underReview: { en: 'Under review (not compared)', mn: 'Хянагдаж буй (харьцуулаагүй)' },
  scope: { en: 'Scope and limitations', mn: 'Хүрээ ба хязгаарлалт' }, sideEffects: { en: 'Changes made in your test environment (for clean-up)', mn: 'Таны тест орчинд хийгдсэн өөрчлөлт (цэвэрлэхэд)' },
  version: { en: 'Software version', mn: 'Програмын хувилбар' }, notDeclared: { en: 'not declared', mn: 'заагаагүй' }, inspection: { en: 'Inspection', mn: 'Шалгалт' },
};
const ENV: Record<string, T> = { public: { en: 'public website', mn: 'нийтийн вэбсайт' }, staging: { en: 'test environment', mn: 'тест орчин' }, production: { en: 'live system (read-only checks)', mn: 'ажиллаж буй систем (зөвхөн уншиж шалгасан)' }, local_fixture: { en: 'synthetic test environment', mn: 'туршилтын зохиомол орчин' } };
const SIGNIN_OUTCOME: Record<string, T> = {
  wrong_credentials: { en: 'could not sign in with the test account (check its user name and password)', mn: 'тест бүртгэлээр нэвтэрч чадсангүй (нэр, нууц үгийг шалгана уу)' },
  second_step_required: { en: 'sign-in asks for a second step; a person must help (assisted sign-in)', mn: 'нэвтрэхэд хоёр дахь алхам (код) шаардсан; хүн туслах шаардлагатай' },
  captcha: { en: 'sign-in shows a CAPTCHA; a person must help (assisted sign-in)', mn: 'нэвтрэхэд CAPTCHA гарсан; хүн туслах шаардлагатай' },
  no_login_form: { en: 'no sign-in form was found', mn: 'нэвтрэх форм олдсонгүй' }, error: { en: 'sign-in could not be completed', mn: 'нэвтрэлтийг гүйцээж чадсангүй' },
};

export const LABEL_TEXT: Record<NonNullable<ReportModel['requirements'][number]['label']>, T> = {
  verified: { en: 'Verified by a deterministic check', mn: 'Детерминист шалгалтаар баталгаажсан' }, observed: { en: 'Observed by an AI-proposed check — a person must confirm', mn: 'AI-ийн санал болгосон шалгалтаар ажиглагдсан — хүн баталгаажуулна' },
  suggested: { en: 'Suggested by AI — not verified', mn: 'AI-ийн санал — баталгаажаагүй' }, unverified: { en: 'Not verified', mn: 'Баталгаажаагүй' },
};
const REVIEW_TEXT: Record<ItemReview['decision'], T> = {
  confirmed: { en: 'Confirmed by a reviewer', mn: 'Хянагч баталгаажуулсан' }, rejected: { en: 'Rejected by a reviewer', mn: 'Хянагч татгалзсан' },
  needs_evidence: { en: 'A reviewer asked for more evidence', mn: 'Хянагч нэмэлт нотолгоо хүссэн' },
};
/** Customer-facing wording of a failure's state (directive 2026-12-14 §2). */
export const STATE_TEXT: Record<FindingState, T> = {
  confirmed: { en: 'Confirmed issue', mn: 'Батлагдсан алдаа' }, under_review: { en: 'Under review', mn: 'Хянагдаж байна' },
  rejected: { en: 'Rejected after review', mn: 'Хянаад татгалзсан' }, needs_evidence: { en: 'Needs additional evidence', mn: 'Нэмэлт нотолгоо шаардлагатай' },
  not_verified: { en: 'Not verified', mn: 'Баталгаажаагүй' },
};
/** A failure only counts when its state is confirmed; reports written before states existed count every FAIL. */
export const confirmedFailure = (x: { status: Result; state?: FindingState }): boolean => x.status === 'FAIL' && (x.state ?? 'confirmed') === 'confirmed';
/** A machine failure a person still has to decide. */
export const pendingFailure = (x: { status: Result; state?: FindingState }): boolean => x.status === 'FAIL' && (x.state === 'under_review' || x.state === 'needs_evidence');
const NOT_INDEPENDENT: T ={ en: 'reviewer belongs to this workspace, not an independent review', mn: 'хянагч энэ workspace-ийн гишүүн тул хараат бус хяналт биш' };
export function buildReport(plan: InspectionPlan, grant: ScopeGrant, obs: Observations, v: Verified, meta: { name: string; release: string; example: boolean; assisted?: AssistedMeta; disputes?: Dispute[] }, previous?: ReportModel | null, softwareVersion?: string | null): ReportModel {
  // AI-assisted pilot: a pass or failure of an AI-proposed check is an observation until a person confirms it with evidence;
  // an outcome that rests on an AI assumption is a suggestion; only deterministic checks are "verified". Which checks are
  // AI-proposed comes from the server's provenance record, never from a check's id. The stored report is always the draft:
  // reviews are applied when it is shown.
  const aiIds = new Set(meta.assisted?.aiCaseIds ?? []);
  const aiCase = (id: string) => aiIds.has(id);
  const labelOf = (r: Verified['requirements'][number]): ReportModel['requirements'][number]['label'] => (r.status === 'PASS' || r.status === 'FAIL') ? (r.caseIds.some(aiCase) ? 'observed' : 'verified')
    : /assum|AI hypothesis/i.test(r.reason) ? 'suggested' : 'unverified';
  // the machine verdict never changes; what the buyer sees as a failure is separate (directive 2026-12-14 §2). A failure
  // rests with a person when every failed check behind it is disputed by the evidence review or AI-proposed (assisted)
  const disputes = new Map((meta.disputes ?? []).map((d) => [d.caseId, d]));
  const pending = (caseId: string) => disputes.has(caseId) || (!!meta.assisted && aiCase(caseId));
  const failedCases = (r: Verified['requirements'][number]) => r.caseIds.filter((id) => v.cases.find((c) => c.caseId === id)?.status === 'FAIL');
  const stateOf = (r: Verified['requirements'][number]): FindingState | undefined => {
    if (r.status !== 'FAIL') return undefined;
    const f = failedCases(r);
    return f.length && f.every(pending) ? 'under_review' : 'confirmed';
  };
  const disputeOf = (r: Verified['requirements'][number]) => failedCases(r).map((id) => disputes.get(id)).find(Boolean);
  const evidenceOf = (r: Verified['requirements'][number]) => [...new Set(obs.cases.filter((c) => r.caseIds.includes(c.caseId)).flatMap((c) => c.assertions.map((a) => a.evidence).filter((e): e is string => !!e)))].slice(0, 12);
  const req = plan.requirements.map((q) => { const r = v.requirements.find((x) => x.requirementId === q.id)!; return { id: q.id, statement: q.statement, ...(q.statementMn ? { statementMn: q.statementMn } : {}), importance: q.importance, status: r.status, reason: r.reason, ...(q.source.kind === 'document' && q.source.ref ? { source: q.source.ref } : {}),
    ...(meta.assisted ? { label: labelOf(r), ...(r.caseIds.some(aiCase) ? { ai: true, evidence: evidenceOf(r) } : {}) } : {}),
    ...(stateOf(r) ? { state: stateOf(r)! } : {}), ...(disputeOf(r) ? { dispute: disputeOf(r)! } : {}) }; });
  const counts = { verified: req.filter((r) => r.status === 'PASS').length, failed: req.filter(confirmedFailure).length, notVerified: req.filter((r) => r.status !== 'PASS' && r.status !== 'FAIL').length, total: req.length, ...(req.some(pendingFailure) ? { underReview: req.filter(pendingFailure).length } : {}) };
  const method = (id: string) => plan.requirements.find((q) => q.id === id)!.method;
  const fn = req.filter((r) => method(r.id) === 'browser');
  const acc = req.filter((r) => method(r.id) === 'access');
  const doc = plan.requirements.filter((q) => q.source.kind === 'document');
  const area = (rows: typeof req): Coverage['state'] => !rows.length ? 'not_provided' : rows.some(confirmedFailure) ? 'action_required' : rows.every((r) => r.status === 'PASS') ? 'verified' : rows.some((r) => r.status === 'PASS') ? 'partial' : 'pending';
  // findings carry the same state: a failure of a disputed or AI-proposed check waits for a person
  const stated = v.findings.map((f): Finding => f.status !== 'FAIL' ? f : f.caseId && pending(f.caseId)
    ? { ...f, state: 'under_review', ...(disputes.get(f.caseId) ? { dispute: disputes.get(f.caseId)! } : {}) } : { ...f, state: 'confirmed' });
  const confirmedFindings = stated.filter((f) => f.status !== 'FAIL' || confirmedFailure(f));
  const web = v.findings.filter((f) => f.category === 'website');
  const phoneOverflow = web.some((f) => f.id.startsWith('W-LAYOUT') && /phone/.test(f.id));
  const a11y = v.findings.filter((f) => f.category === 'accessibility');
  const signedInPages = obs.pages.filter((p) => p.role).length;
  const uniqueInspected = new Set(obs.pages.map((p) => p.url)).size;
  const roles = plan.access?.length ?? 0, signedIn = (obs.signIns ?? []).filter((s) => s.outcome === 'signed_in').length;
  const cov = (key: CoverageKey, state: Coverage['state'], note: T): Coverage => ({ key, area: AREA[key].en, state, label: COVERAGE_LABEL[state].en, note: note.en, noteMn: note.mn });
  const nfn = fn.filter((r) => r.status === 'PASS').length;
  const coverage: Coverage[] = [
    cov('functional', fn.length ? area(fn) : 'not_provided', fn.length ? { en: `${nfn} of ${fn.length} verified in the browser`, mn: `${fn.length}-аас ${nfn} нь хөтөч дээр баталгаажсан` } : { en: 'No business flows were defined; add requirements and test access to check them', mn: 'Бизнесийн урсгал тодорхойлоогүй; шалгуулахын тулд шаардлага болон тест хандалт нэмнэ үү' }),
    cov('contract', doc.length ? area(req.filter((r) => doc.some((d) => d.id === r.id))) : 'not_provided', doc.length ? { en: `${doc.length} requirements from the supplied document`, mn: `Өгсөн баримтаас ${doc.length} шаардлага` } : { en: 'No contract or statement of work was supplied', mn: 'Гэрээ эсвэл ажлын даалгавар өгөөгүй' }),
    cov('signed_in', roles ? area(acc) : 'not_provided', roles ? { en: `${roles} test role(s); ${signedIn} signed in; ${signedInPages} signed-in page(s) checked`, mn: `${roles} тест эрх; ${signedIn} нь нэвтэрсэн; нэвтэрсний дараах ${signedInPages} хуудас шалгасан` } : { en: 'No test accounts were provided; only public pages were checked', mn: 'Тест бүртгэл өгөөгүй; зөвхөн нийтийн хуудсыг шалгасан' }),
    cov('website', !plan.websiteCheck.enabled ? 'not_provided' : web.some((f) => f.severity === 'high' || f.severity === 'critical') ? 'action_required' : web.length ? 'partial' : 'verified', { en: `${uniqueInspected} page(s) inspected; ${web.length} issue(s)`, mn: `${uniqueInspected} хуудас шалгасан; ${web.length} асуудал` }),
    cov('mobile', !plan.websiteCheck.enabled ? 'not_provided' : phoneOverflow ? 'action_required' : 'verified', { en: 'Layout checked at phone (390 px) and tablet (768 px) widths only', mn: 'Зөвхөн гар утас (390 px), таблет (768 px) өргөнд шалгасан' }),
    cov('accessibility', !plan.websiteCheck.enabled ? 'not_provided' : a11y.length ? 'partial' : 'verified', { en: 'Automated rules find some problems only; not a WCAG compliance statement', mn: 'Автомат дүрэм зарим асуудлыг л илрүүлдэг; WCAG нийцлийн дүгнэлт биш' }),
    (() => {
      const repos = (obs.source?.repos ?? []).filter((r) => !r.error), src = req.filter((r) => method(r.id) === 'source');
      if (!repos.length) return cov('source', 'not_connected', obs.source?.repos.length ? { en: 'The repository could not be read', mn: 'Кодын санг уншиж чадсангүй' } : { en: 'No read-only repository access was provided', mn: 'Кодын санд унших хандалт өгөөгүй' });
      const at = repos.map((r) => `${r.repo}@${r.sha.slice(0, 12)}`).join(', ');
      return cov('source', area(src), { en: `Static review of ${at}; nothing was run or built; the deployed version is ${obs.source!.deployed.state === 'declared' ? 'declared by the developer, not verified' : 'not tied to a commit'}`, mn: `${at}-ийг статикаар шалгасан; юу ч ажиллуулаагүй, build хийгээгүй; ажиллаж буй хувилбар ${obs.source!.deployed.state === 'declared' ? 'хөгжүүлэгчийн мэдэгдсэн, баталгаажаагүй' : 'commit-тэй холбогдоогүй'}` });
    })(),
    cov('security', 'limited', { en: 'Passive observations of visited pages only; no security testing was performed', mn: 'Зөвхөн нээсэн хуудсуудын ажиглалт; аюулгүй байдлын туршилт хийгээгүй' }),
  ];
  // generic checks (website availability, browser errors, layout, automated accessibility) are not what the buyer paid for:
  // they never decide acceptance (pilot review 2026-12-12: an ARIA rule produced "Action required before acceptance")
  const generic = (id: string) => plan.requirements.find((q) => q.id === id)!.source.kind === 'default_check';
  const buyer = req.filter((r) => !generic(r.id)), checks = req.filter((r) => generic(r.id));
  const buyerIds = new Set(buyer.map((r) => r.id));
  const buyerCounts = { approved: buyer.length, verified: buyer.filter((r) => r.status === 'PASS').length, failed: buyer.filter(confirmedFailure).length, notVerified: buyer.filter((r) => r.status !== 'PASS' && r.status !== 'FAIL' && r.status !== 'NOT_APPLICABLE').length, ...(buyer.some(pendingFailure) ? { underReview: buyer.filter(pendingFailure).length } : {}) };
  const websiteChecks = { total: checks.length, passed: checks.filter((r) => r.status === 'PASS').length, withIssues: checks.filter((r) => r.status === 'FAIL').length, notChecked: checks.filter((r) => r.status !== 'PASS' && r.status !== 'FAIL').length };
  const kind: ReportModel['kind'] = buyer.length ? 'acceptance' : 'website_preview';
  // only confirmed failures decide: a disputed or unreviewed failure never produces "action required" on its own
  const criticalFail = buyer.some((r) => confirmedFailure(r) && (r.importance === 'critical' || r.importance === 'important'))
    || confirmedFindings.some((f) => (f.severity === 'critical' || f.severity === 'high') && f.requirementIds.some((id) => buyerIds.has(id)));
  // order: our-side stop; confirmed blocking failures; a preview; required checks not verified; then lower findings
  const requiredOpen = buyer.filter((r) => r.status !== 'PASS' && r.status !== 'FAIL' && r.status !== 'NOT_APPLICABLE' && (r.importance === 'critical' || r.importance === 'important')).length;
  const computed: ReportModel['decision']['state'] = OUR_SIDE.has(classifyStop(obs.stopReason)) ? 'not_conclusive' : criticalFail ? 'action_required' : kind === 'website_preview' ? 'preview'
    : (buyerCounts.underReview ?? 0) > 0 ? 'under_review'
    : requiredOpen > 0 ? 'incomplete' : buyerCounts.failed > 0 || confirmedFindings.some((f) => f.severity !== 'info') ? 'issues_found' : buyerCounts.notVerified > 0 ? 'incomplete' : 'ready_for_review';
  // the assisted pilot never makes an automatic acceptance recommendation (reviewed or not)
  const state: ReportModel['decision']['state'] = meta.assisted && computed !== 'not_conclusive' && kind !== 'website_preview' ? 'assisted_review' : computed;
  const unverified = buyerCounts.notVerified;
  const findings = [...stated].sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity))
    .map((f) => (meta.assisted && f.caseId && aiCase(f.caseId) ? { ...f, confidence: 'ai_assisted' as const } : f));
  const discovered = new Set([...obs.pages.map((p) => p.url), ...obs.notVisited]).size;
  const checksRun = obs.pages.length * 4 + new Set((obs.access ?? []).map((a) => `${a.role} ${a.path} ${a.expectation}`)).size + (obs.signIns?.length ?? 0) + new Set(obs.cases.map((c) => c.caseId)).size;
  // what could not be inspected, in plain words
  const limits: T[] = [];
  for (const s of obs.signIns ?? []) if (s.outcome !== 'signed_in') limits.push({ en: `${s.role}: ${SIGNIN_OUTCOME[s.outcome]?.en ?? s.detail}`, mn: `${s.role}: ${SIGNIN_OUTCOME[s.outcome]?.mn ?? s.detail}` });
  if (obs.notVisited.length) limits.push({ en: `${obs.notVisited.length} page(s) were found but not inspected (page limit of this inspection)`, mn: `${obs.notVisited.length} хуудас илэрсэн боловч шалгалтын хязгаараас болж шалгаагүй` });
  if (obs.environmentProof?.state === 'failed') limits.push({ en: `The test environment did not prove it is the approved test environment (${obs.environmentProof.detail}); no data was changed, so checks that need a change were not verified`, mn: `Тест орчин батлагдсан тест орчин гэдгээ нотолсонгүй (${obs.environmentProof.detail}); өгөгдөл өөрчлөөгүй тул өөрчлөлт шаардсан шалгалт баталгаажаагүй` });
  // the proof token is an authorisation signal, not proof of isolation (directive 2026-12-14b §3)
  if (obs.environmentProof?.state === 'verified') {
    const said = [...new Set([...(grant.writes ?? []), ...(grant.controls ?? [])].map((g) => g.isolation?.statement).filter((x): x is string => !!x))].join('; ').slice(0, 300);
    limits.push({ en: `The test environment proved that its operators approved this inspection (its proof address carries this project's token). That is an authorisation signal only: it does not show that its database, payments and mail are separate from production. That rests on the developer's confirmation${said ? ` ("${said}")` : ''}`,
      mn: `Тест орчин энэ шалгалтыг зөвшөөрснөө нотолсон (баталгаажуулах хаяг нь төслийн токеныг агуулж байна). Энэ нь зөвхөн зөвшөөрлийн дохио: өгөгдлийн сан, төлбөр, имэйл нь production-оос тусдаа гэдгийг нотлохгүй. Энэ нь хөгжүүлэгчийн баталгаанд тулгуурлана${said ? ` ("${said}")` : ''}` });
  }
  const changed = obs.cases.filter((c) => c.stateChanged).map((c) => c.caseId);
  if (changed.length) limits.push({ en: `${new Set(changed).size} check(s) that should have changed nothing left different data behind (a GET request or another channel changed it): ${[...new Set(changed)].join(', ')}; their results are not used`,
    mn: `Юу ч өөрчлөх ёсгүй ${new Set(changed).size} шалгалтын дараа өгөгдөл өөрчлөгдсөн байсан (GET хүсэлт эсвэл өөр суваг өөрчилсөн): ${[...new Set(changed)].join(', ')}; тэдгээрийн үр дүнг ашиглаагүй` });
  if (obs.writesBlocked?.length) limits.push(grant.actionClass === 'synthetic_staging'
    ? { en: `${obs.writesBlocked.length} request(s) that would have changed data were refused because no approved data change covered them; checks that needed them are not verified`, mn: `Өгөгдөл өөрчлөх ${obs.writesBlocked.length} хүсэлтийг зөвшөөрөгдсөн өөрчлөлтөд хамаарахгүй тул татгалзсан; тэдгээрийг шаардсан шалгалт баталгаажаагүй` }
    : { en: `${obs.writesBlocked.length} request(s) that would have changed data were stopped (read-only inspection); pages that rely on them may look incomplete`, mn: `Өгөгдөл өөрчлөх ${obs.writesBlocked.length} хүсэлтийг зогсоосон (зөвхөн уншиж шалгасан); тэдгээрээс хамаардаг хуудас дутуу харагдаж болно` });
  for (const r of req) if (r.status === 'BLOCKED_ACCESS' && method(r.id) !== 'access') limits.push({ en: `${r.statement}: ${r.reason}`, mn: `${r.statement}: ${r.reason}` });
  if (obs.stopReason !== 'completed') {
    const who = STOP_OWNER[classifyStop(obs.stopReason)];
    limits.push({ en: `The inspection stopped early (${who.en}): ${obs.stopReason}`, mn: `Шалгалт эрт зогссон (${who.mn}): ${obs.stopReason}` });
  }
  let retest: ReportModel['retest'];
  if (previous) {
    // only confirmed failures are compared; a failure under review is listed apart, never as fixed or as new
    const prevFailed = new Set(previous.requirements.filter(confirmedFailure).map((r) => r.id));
    const name = (id: string) => req.find((r) => r.id === id)?.statement ?? id;
    retest = { previousJobId: previous.jobId, previousAt: previous.generatedAt,
      fixed: req.filter((r) => prevFailed.has(r.id) && r.status === 'PASS').map((r) => name(r.id)),
      newFailures: req.filter((r) => confirmedFailure(r) && !prevFailed.has(r.id)).map((r) => name(r.id)),
      stillFailing: req.filter((r) => confirmedFailure(r) && prevFailed.has(r.id)).map((r) => name(r.id)),
      underReview: req.filter(pendingFailure).map((r) => name(r.id)) };
  }
  return {
    schema: 'tengvori.report/2', project: meta, traceability: traceability(plan, obs, v), generatedAt: obs.finishedAt, startedAt: obs.startedAt, environment: grant.environment, actionClass: grant.actionClass, scopeOrigins: grant.origins, planDigest: obs.planDigest, jobId: obs.jobId, browser: obs.browser,
    softwareVersion: softwareVersion ?? null,
    decision: { state, headline: DECISION[state].headline.en.replace('{n}', String(unverified)), detail: DECISION[state].detail.en }, counts, kind, buyerCounts, websiteChecks,
    pages: { discovered, inspected: uniqueInspected, signedIn: signedInPages }, checksRun, coverage, requirements: req, findings,
    visited: obs.pages.map((p) => p.url), notVisited: obs.notVisited, blocked: [...new Set(obs.pages.flatMap((p) => p.blockedRequests))], thirdParty: [...new Set(obs.pages.flatMap((p) => p.thirdPartyOrigins ?? []))].sort(),
    ...(obs.outOfScope?.length ? { redirectedOut: obs.outOfScope } : {}),
    ...(obs.signIns?.length ? { signIns: obs.signIns.map((s) => ({ role: s.role, outcome: s.outcome })) } : {}),
    ...(obs.writesBlocked?.length ? { writesBlocked: obs.writesBlocked.length } : {}),
    ...(obs.sideEffects?.length ? { sideEffects: obs.sideEffects } : {}),
    ...(limits.length ? { accessLimits: limits } : {}), ...(retest ? { retest } : {}),
    limitations: LIMITATIONS.map((l) => l.en),
  };
}

/** Plain-text action list for the developer (what failed, where, how to see it, what to do). */
export function developerActions(m: ReportModel, lang: Lang = 'en'): string {
  const t = (x: T) => x[lang];
  const items = m.findings.filter((f) => f.severity !== 'info' && f.state !== 'rejected');
  const lines = [`${t(L.report!)} — ${m.project.name}`, `${t(L.inspection!)} ${m.jobId} · ${m.generatedAt.slice(0, 16).replace('T', ' ')} UTC · ${m.scopeOrigins.join(', ')}`, ''];
  items.forEach((f, i) => {
    const x = lang === 'mn' && f.mn ? f.mn : f;
    const st = f.state && f.state !== 'confirmed' ? ` (${t(STATE_TEXT[f.state])}${f.state === 'under_review' ? `: ${t({ en: 'not a confirmed defect yet', mn: 'хараахан батлагдсан алдаа биш' })}` : ''})` : '';
    lines.push(`${i + 1}. [${t(SEVERITY[f.severity] ?? SEVERITY.info!)}] ${x.title}${st}`, `   ${t(L.expected!)}: ${x.expected}`, `   ${t(L.observed!)}: ${x.observed}`, `   ${t(L.where!)}: ${f.where}`);
    const steps = x.steps ?? f.steps; if (steps?.length) lines.push(`   ${t(L.steps!)}:`, ...steps.map((s, j) => `     ${j + 1}) ${s}`));
    const fix = x.remediation ?? f.remediation; if (fix) lines.push(`   ${t(L.fix!)}: ${fix}`);
    lines.push('');
  });
  if (!items.length) lines.push(t(L.none!));
  return lines.join('\n');
}

export const REPORT_CSS = `.expired{border:1px solid #C8A24A;border-radius:8px;padding:10px 14px;margin:0 0 16px;background:#FFF8E6;color:#5A4300}:root{--ink:#17171B;--t2:#62626E;--b:#E5E5EA;--app:#FAFAFB;--ok:#16734B;--okb:#EAF8EF;--warn:#875514;--warnb:#FFF5E5;--bad:#B42335;--badb:#FFF0F1;--acc:#5B45D9}
*{box-sizing:border-box}body{margin:0;background:var(--app);color:#303037;font:15px/1.55 ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif}
.w{max-width:860px;margin:0 auto;padding:28px 16px}.card{background:#fff;border:1px solid var(--b);border-radius:14px;padding:24px;margin-bottom:16px}
.eb{font-size:12px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:var(--t2);display:flex;justify-content:space-between;gap:10px}.tag{border:1px solid var(--b);border-radius:6px;padding:1px 8px;letter-spacing:0;text-transform:none}
h1{font-size:28px;margin:8px 0 2px;color:var(--ink);letter-spacing:-.02em}h2{font-size:17px;margin:0 0 12px;color:var(--ink)}.sub{color:var(--t2);font-size:14px}
.banner{border-radius:10px;padding:12px 16px;margin:18px 0}.banner b{display:block}.b-action_required{background:var(--badb);color:var(--bad)}.b-incomplete,.b-issues_found{background:var(--warnb);color:var(--warn)}.b-ready_for_review{background:var(--okb);color:var(--ok)}.b-preview,.b-not_conclusive{background:var(--sub,#F5F5F7);color:var(--ink,#17171B)}.b-assisted_review,.b-under_review{background:var(--warnb);color:var(--warn)}.lbl-state{color:var(--warn);font-weight:650}.lbl{display:block;margin-top:4px;font-size:11px;color:var(--t2,#62626E)}.lbl-observed{color:var(--warn)}.lbl-review{color:var(--ink,#17171B)}.lbl-suggested{font-style:italic}details.adv{margin:8px 0 0;font-size:13px}details.adv summary{cursor:pointer;color:var(--t2,#62626E)}details.adv code{display:block;margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere}
.counts{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.counts div{border:1px solid var(--b);border-radius:10px;padding:12px 14px}.counts span{display:block;font-size:13px;color:var(--t2)}.counts b{font-size:26px;color:var(--ink)}.counts .ok b{color:var(--ok)}.counts .bad b{color:var(--bad)}.counts .warn b{color:var(--warn)}
.meta{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:12px;font-size:13px;color:var(--t2)}.meta b{color:var(--ink);font-weight:650}
.row{display:flex;justify-content:space-between;gap:12px;padding:11px 0;border-top:1px solid var(--b)}.row:first-of-type{border-top:0}.row small{display:block;color:var(--t2);font-size:12.5px}
.c-ok{color:var(--ok)}.c-bad{color:var(--bad)}.c-warn{color:var(--warn)}.c-muted{color:var(--t2)}.row .r{font-size:13px;font-weight:600;white-space:nowrap}
.f{border:1px solid var(--b);border-radius:10px;padding:14px 16px;margin-bottom:10px}.sev{font-size:12px;font-weight:700}.sev-critical,.sev-high{color:var(--bad)}.sev-medium{color:var(--warn)}.sev-low,.sev-info{color:var(--t2)}
.f h3{margin:2px 0 8px;font-size:15.5px;color:var(--ink)}.f dl{display:grid;grid-template-columns:150px 1fr;gap:4px 10px;margin:0;font-size:13.5px}.f dt{color:var(--t2)}.f dd{margin:0;overflow-wrap:anywhere}.f ol{margin:0;padding-left:18px}
.ai{margin-top:10px;padding:8px 12px;border-left:3px solid var(--acc);background:#F6F4FF;border-radius:0 8px 8px 0;font-size:13.5px}.ai small{display:block;color:var(--t2)}
.s{font-size:12px;font-weight:650;border-radius:99px;padding:2px 9px;white-space:nowrap}.s-ok{background:var(--okb);color:var(--ok)}.s-bad{background:var(--badb);color:var(--bad)}.s-warn{background:var(--warnb);color:var(--warn)}
table{width:100%;border-collapse:collapse;font-size:13.5px}td{border-top:1px solid var(--b);padding:8px 6px;vertical-align:top}ul,ol{margin:0;padding-left:18px}.fine{font-size:12.5px;color:var(--t2);overflow-wrap:anywhere}
@media(max-width:600px){.counts{grid-template-columns:repeat(2,1fr)}.f dl{grid-template-columns:1fr}.f dt{margin-top:6px}}

.toc{position:sticky;top:0;z-index:5;display:flex;gap:6px;overflow-x:auto;margin:0 0 14px;padding:10px 0;background:var(--app)}.toc a{flex:none;padding:7px 12px;border:1px solid var(--b);border-radius:999px;background:#fff;color:var(--ink);font-size:13px;font-weight:600;text-decoration:none}.toc a:hover{border-color:var(--ink)}.card[id]{scroll-margin-top:64px}@media print{.toc{display:none}}`;
const IMPORTANCE_MN: Record<string, string> = { critical: 'ноцтой', important: 'чухал', nice: 'байвал зохилтой' };
const IMPORTANCE_EN: Record<string, string> = { critical: 'Critical', important: 'Important', nice: 'Nice to have' };
/** Mongolian for the fixed reasons the verifier writes; anything else is shown as recorded. */
export function reasonMn(r: string): string {
  const rules: [RegExp, (m: RegExpMatchArray) => string][] = [
    [/^no issue on (\d+) visited page\(s\)$/, (m) => `нээсэн ${m[1]} хуудсанд асуудал илрээгүй`],
    [/^(\d+) issue\(s\) on visited pages$/, (m) => `нээсэн хуудсуудад ${m[1]} асуудал`],
    [/^no pages were inspected$/, () => 'хуудас шалгагдаагүй'],
    [/^no approved check covers it$/, () => 'батлагдсан шалгалт хамаардаггүй'],
    [/^needs a person to check$/, () => 'хүнээр шалгуулах шаардлагатай'],
    [/^no repository access was provided$/, () => 'кодын санд хандах эрх өгөөгүй'],
    [/^no API access was provided$/, () => 'API хандалт өгөөгүй'],
    [/^business value wrong \(reproduced on a second request\): (.*)$/, (m) => `бизнесийн утга буруу (хоёр дахь хүсэлтээр давтагдсан): ${m[1]}`],
    [/^the API returned the expected value\(s\): (.*)$/, (m) => `API хүлээгдэж буй утгыг буцаасан: ${m[1]}`],
    [/^the API request needs a test key that has not been provided \(or was revoked\)$/, () => 'API хүсэлтэд тест түлхүүр хэрэгтэй (өгөөгүй эсвэл цуцлагдсан)'],
    [/^browser and API agree: (.*)$/, (m) => `хөтөч ба API нийцэж байна: ${m[1]}`],
    [/^(\d+) observation\(s\) listed with file and line for a person to review \(not confirmed defects\)$/, (m) => `${m[1]} ажиглалтыг файл, мөрөөр нь жагсаасан; хүн хянана (батлагдсан алдаа биш)`],
    [/^no unfinished-work markers in (\d+) scanned file\(s\)$/, (m) => `шалгасан ${m[1]} файлд дуусаагүй ажлын тэмдэглэгээ алга`],
    [/^no deployment instructions found/, () => 'байршуулах заавар олдсонгүй (DEPLOY.md, INSTALL.md эсвэл docs/…deploy…)'],
    [/^no \.env\.example \(or similar\) documents the settings the software needs$/, () => 'програмд хэрэгтэй тохиргоог тайлбарласан .env.example (ижил төстэй) файл алга'],
    [/^no build configuration found$/, () => 'build хийх тохиргоо олдсонгүй'],
    [/^no approved check covers it$/, () => 'батлагдсан шалгалт хамаардаггүй'],
    [/^the value is not in the response$/, () => 'утга хариунд алга'],
    [/^the result changed on a second request$/, () => 'хоёр дахь хүсэлтээр үр дүн өөрчлөгдсөн'],
    [/^no approved API check is linked to this requirement$/, () => 'Энэ шаардлагад холбогдсон батлагдсан API шалгалт алга'],
    [/^the API refused the test key \(HTTP (\d+)\).*$/, (m) => `API тест түлхүүрийг хүлээж авсангүй (HTTP ${m[1]}): хугацаа нь дууссан эсвэл цуцлагдсан байж магадгүй; хөгжүүлэгчээс ажиллах тест түлхүүр авна уу`],
    [/^the check had no expected outcome, so it could not show the requirement works$/, () => 'шалгалтад хүлээгдэж буй үр дүн байгаагүй тул шаардлага ажиллаж байгааг харуулж чадаагүй'],
    [/^all assertions observed$/, () => 'бүх шалгуур биелсэн'],
    [/^signed in; landed on (.+)$/, (m) => `нэвтэрсэн; ${m[1]} хуудсанд орсон`],
    [/^(\d+) page\(s\) opened as expected$/, (m) => `${m[1]} хуудас хүлээгдсэний дагуу нээгдсэн`],
    [/^(\d+) page\(s\) refused access as expected$/, (m) => `${m[1]} хуудас хүлээгдсэний дагуу хандалтыг хориглосон`],
    [/^(\d+) of (\d+) page\(s\) did not open, reproduced on a second attempt$/, (m) => `${m[2]}-аас ${m[1]} хуудас нээгдээгүй, дахин оролдоход мөн адил`],
    [/^(\d+) of (\d+) page\(s\) opened although they should not, reproduced on a second attempt$/, (m) => `${m[2]}-аас ${m[1]} хуудас нээгдэх ёсгүй байтал нээгдсэн, дахин оролдоход мөн адил`],
    [/^failed and reproduced on an identical re-run$/, () => 'амжилтгүй, ижил давталтаар дахин батлагдсан'],
    [/^failed once, passed on an identical re-run \(flaky\)$/, () => 'нэг удаа амжилтгүй, давталтаар амжилттай (тогтворгүй)'],
    [/^not executed$/, () => 'ажиллуулаагүй'],
  ];
  for (const [re, f] of rules) { const m = r.match(re); if (m) return f(m); }
  return r;
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Wording of a correction shown above the original verdict (the stored report itself never changes). */
export function correctionText(x: NonNullable<ReportModel['corrections']>[number], lang: Lang): { title: string; body: string; tone: 'bad' | 'warn' } {
  const mn = lang === 'mn', date = x.at.slice(0, 10), reason = mn && x.reasonMn ? x.reasonMn : x.reason;
  const next = x.supersededBy ? (mn ? ` Шинэ тайлан: ${x.supersededBy}.` : ` A newer report replaces it: ${x.supersededBy}.`) : '';
  return x.kind === 'withdrawn'
    ? { tone: 'bad', title: mn ? `Энэ тайланг хүчингүй болгосон (${date})` : `This report was withdrawn (${date})`, body: `${reason} ${mn ? 'Үүний олдворт бүү найд.' : 'Do not rely on its findings.'}${next}` }
    : { tone: 'warn', title: mn ? `Энэ тайлангийн дүгнэлтийг зассан (${date})` : `This report was corrected (${date})`, body: `${reason} ${mn ? 'Доорх ажиглалтууд өөрчлөгдөөгүй; шийдвэр гаргахаасаа өмнө энэ засварыг уншина уу.' : 'The observations below are unchanged; read this correction before deciding.'}${next}` };
}

/** The summary tiles: buyer requirements and generic website checks are never added together (older reports keep their counts). */
export function summaryCounts(m: ReportModel): { tone: string; label: T; value: number }[] {
  if (!m.buyerCounts || !m.websiteChecks) return [{ tone: 'ok', label: L.verified!, value: m.counts.verified }, { tone: 'bad', label: L.failed!, value: m.counts.failed }, { tone: 'warn', label: L.notVerified!, value: m.counts.notVerified }, { tone: '', label: L.total!, value: m.counts.total }];
  const b = m.buyerCounts, w = m.websiteChecks;
  const tiles = [{ tone: '', label: { en: 'Your requirements', mn: 'Таны шаардлага' }, value: b.approved }];
  if (b.approved) tiles.push({ tone: 'ok', label: L.verified!, value: b.verified }, { tone: 'bad', label: L.failed!, value: b.failed }, { tone: 'warn', label: L.notVerified!, value: b.notVerified });
  if (b.underReview) tiles.push({ tone: 'warn', label: STATE_TEXT.under_review, value: b.underReview });
  if (w.total) tiles.push({ tone: 'muted', label: { en: `Website checks passed (of ${w.total})`, mn: `Вэбсайтын шалгалт амжилттай (${w.total}-аас)` }, value: w.passed });
  return tiles;
}

/** Self-contained HTML (no scripts, no external requests). `evidenceHref` maps an evidence id to a relative file. */
const TRACE_STATUS: Record<TraceRow['status'], T> = { shown: { en: 'shown', mn: 'харагдсан' }, contradicted: { en: 'contradicted', mn: 'зөрсөн' }, not_shown: { en: 'not shown', mn: 'харагдаагүй' }, unavailable: { en: 'evidence not available', mn: 'нотолгоо алга' } };
const CHANNEL: Record<TraceRow['evidence'][number]['channel'], T> = { browser: { en: 'browser', mn: 'хөтөч' }, api: { en: 'API', mn: 'API' }, source: { en: 'source (static)', mn: 'эх код (статик)' }, human: { en: 'person', mn: 'хүн' } };
/** How each promise was checked: the evidence behind every verdict, per channel (collapsed; for developers and reviewers). */
function traceHtml(m: ReportModel, t: (x: T) => string): string {
  const rows = m.traceability ?? [];
  if (!rows.length) return '';
  return `<div class="card"><details class="adv"><summary>${esc(t({ en: 'How each promise was checked', mn: 'Амлалт бүрийг хэрхэн шалгасан' }))}</summary><table>${rows.map((r) => `<tr><td>${esc(r.promise)}<div class="fine">${esc(r.obligationId ?? r.requirementId)}${r.mandatory ? '' : ` · ${esc(t({ en: 'optional', mn: 'сонголтот' }))}`}${r.obligationId ? '' : ` · ${esc(t({ en: 'requirement level: its individual promises were not checked one by one', mn: 'шаардлагын түвшинд: доторх амлалт бүрийг тус тусад нь шалгаагүй' }))}`}</div></td><td>${esc(t(TRACE_STATUS[r.status]))}<div class="fine">${r.evidence.map((e) => `${esc(t(CHANNEL[e.channel]))}: ${esc(e.ref)} — ${esc(e.says)}${e.deployed ? ` (${esc(t({ en: 'deployed version', mn: 'ажиллаж буй хувилбар' }))}: ${esc(e.deployed)})` : ''}`).join('<br>')}</div></td></tr>`).join('')}</table></details></div>`;
}
export function renderReportHtml(m: ReportModel, evidenceHref: (id: string) => string | null = () => null, opts: { cssHref?: string; lang?: Lang } = {}): string {
  const lang: Lang = opts.lang ?? 'en'; const t = (x: T) => x[lang];
  const tone = (s: Coverage['state']) => (s === 'action_required' ? 'bad' : s === 'verified' ? 'ok' : s === 'partial' || s === 'limited' || s === 'pending' ? 'warn' : 'muted');
  const st = (r: Result, state?: FindingState) => state && state !== 'confirmed' ? `<span class="s s-warn">${esc(t(STATE_TEXT[state]))}</span>` : `<span class="s s-${r === 'PASS' ? 'ok' : r === 'FAIL' ? 'bad' : 'warn'}">${esc(t(STATUS_TEXT[r]))}</span>`;
  const dsp = (d?: Dispute) => (d ? `<span class="lbl">${esc(t({ en: 'The evidence review disputed this failure; the check result is kept as recorded until a person decides', mn: 'Нотолгооны хяналт энэ алдааг маргасан; хүн шийдэх хүртэл шалгалтын үр дүнг бүртгэснээр нь хадгална' }))}: ${esc(d.why)}</span>` : '');
  const lbl = (l?: ReportModel['requirements'][number]['label']) => (l ? `<span class="lbl lbl-${l}">${esc(t(LABEL_TEXT[l]))}</span>` : '');
  const rv = (r?: ItemReview) => (r ? `<span class="lbl lbl-review">${esc(t(REVIEW_TEXT[r.decision]))} (${esc(r.at.slice(0, 10))})${r.independent ? '' : ` · ${esc(t(NOT_INDEPENDENT))}`}: ${esc(r.reason)}</span>` : '');
  const ev = (ids: string[]) => ids.map((id) => evidenceHref(id)).filter(Boolean).map((h, i) => `<a href="${esc(h)}">${esc(t(L.evidence!))} ${i + 1}</a>`).join(' · ');
  const dec = DECISION[m.decision.state];
  const issues = m.findings.filter((f) => f.severity !== 'info' && f.state !== 'rejected');
  const finding = (f: Finding) => {
    const x = lang === 'mn' && f.mn ? f.mn : f; const steps = x.steps ?? f.steps; const fix = x.remediation ?? f.remediation; const note = m.aiNotes?.[f.id];
    return `<div class="f" id="${esc(f.id)}"><span class="sev sev-${f.severity}">${esc(t(SEVERITY[f.severity] ?? SEVERITY.info!))}</span>${f.state && f.state !== 'confirmed' ? ` <span class="lbl-state">· ${esc(t(STATE_TEXT[f.state]))}</span>` : ''}<h3>${esc(x.title)}</h3><dl><dt>${esc(t(L.expected!))}</dt><dd>${esc(x.expected)}</dd><dt>${esc(t(L.observed!))}</dt><dd>${esc(x.observed)}</dd><dt>${esc(t(L.where!))}</dt><dd>${esc(f.where)}</dd>${steps?.length ? `<dt>${esc(t(L.steps!))}</dt><dd><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></dd>` : ''}${fix ? `<dt>${esc(t(L.fix!))}</dt><dd>${esc(fix)}</dd>` : ''}${ev(f.evidence) ? `<dt>${esc(t(L.evidence!))}</dt><dd>${ev(f.evidence)}</dd>` : ''}</dl>${dsp(f.dispute)}${f.confidence === 'ai_assisted' ? (f.review ? rv(f.review) : lbl('observed')) : ''}${note ? `<div class="ai"><small>${esc(t(L.ai!))}</small>${esc(note.plain)}</div>` : ''}${f.severityReason ? `<p class="fine">${esc(t(f.severityReason))}</p>` : ''}${f.technical ? `<details class="adv"><summary>${esc(t({ en: 'Advanced details', mn: 'Техникийн дэлгэрэнгүй' }))}</summary><code>${esc(f.technical)}</code></details>` : ''}</div>`;
  };
  const covArea = (c: Coverage) => (c.key ? t(AREA[c.key]) : c.area), covNote = (c: Coverage) => (lang === 'mn' && c.noteMn ? c.noteMn : c.note), covLabel = (c: Coverage) => t(COVERAGE_LABEL[c.state]);
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t(L.report!))} — ${esc(m.project.name)}</title>
${opts.cssHref ? `<link rel="stylesheet" href="${esc(opts.cssHref)}">` : `<style>${REPORT_CSS}</style>`}</head><body><div class="w">
<div class="card"><p class="eb"><span>${esc(t(L.report!))}</span>${m.project.example ? `<span class="tag">${esc(t(L.example!))}</span>` : ''}</p>
<h1>${esc(m.project.name)}</h1><p class="sub">${esc(m.project.release)} · ${esc(ENV[m.environment] ? t(ENV[m.environment]!) : m.environment)} · ${esc(m.generatedAt.slice(0, 16).replace('T', ' '))} UTC</p>
${(m.corrections ?? []).map((x) => { const k = correctionText(x, lang); return `<div class="banner b-${k.tone === 'bad' ? 'action_required' : 'incomplete'}"><b>${esc(k.title)}</b>${esc(k.body)}</div>`; }).join('')}
<div class="banner b-${m.decision.state}"><b>${esc(t(dec.headline).replace('{n}', String(m.buyerCounts?.notVerified ?? m.counts.notVerified)))}</b>${esc(t(dec.detail))}${m.project.assisted ? `<br><small>${esc(assistedNote(m, t))}</small>` : ''}</div>
<div class="counts">${summaryCounts(m).map((x) => `<div class="${x.tone}"><span>${esc(t(x.label))}</span><b>${x.value}</b></div>`).join('')}</div>
${m.pages ? `<p class="meta"><span>${esc(t(L.pages!))}: <b>${m.pages.discovered}</b> ${esc(t(L.discovered!))} · <b>${m.pages.inspected}</b> ${esc(t(L.inspected!))}${m.pages.signedIn ? ` (${m.pages.signedIn} ${esc(t(L.signedIn!))})` : ''}</span><span>${esc(t(L.checks!))}: <b>${m.checksRun ?? 0}</b></span><span>${esc(t(L.version!))}: <b>${esc(m.softwareVersion || t(L.notDeclared!))}</b></span><span>${esc(t(L.inspection!))}: <b>${esc(m.jobId)}</b></span></p>` : ''}</div>
${toc(m, issues.length, t)}
<div class="card" id="coverage"><h2>${esc(t(L.coverage!))}</h2>${m.coverage.map((c) => `<div class="row"><div>${esc(covArea(c))}<small>${esc(covNote(c))}</small></div><span class="r c-${tone(c.state)}">${esc(covLabel(c))}</span></div>`).join('')}</div>
<div class="card" id="issues"><h2>${esc(t(L.issues!))}</h2>${issues.length ? issues.map(finding).join('') : `<p class="sub">${esc(t(L.none!))}</p>`}</div>
${m.retest ? `<div class="card" id="retest"><h2>${esc(t(L.retest!))}</h2><p class="fine">${esc(m.retest.previousAt.slice(0, 16).replace('T', ' '))} UTC → ${esc(m.generatedAt.slice(0, 16).replace('T', ' '))} UTC</p>${([['fixedSince', m.retest.fixed, 'ok'], ['newFail', m.retest.newFailures, 'bad'], ['still', m.retest.stillFailing, 'warn'], ...(m.retest.underReview?.length ? [['underReview', m.retest.underReview, 'warn']] as const : [])] as const).map(([k, list, c]) => `<div class="row"><div>${esc(t(L[k]!))}<small>${list.length ? list.map(esc).join(' · ') : '—'}</small></div><span class="r c-${c}">${list.length}</span></div>`).join('')}</div>` : ''}
${traceHtml(m, t)}<div class="card" id="requirements"><h2>${esc(t(L.requirements!))}</h2><table>${m.requirements.map((r) => `<tr><td>${esc(lang === 'mn' && r.statementMn ? r.statementMn : r.statement)}<div class="fine">${r.source ? `${esc(t(L.fromDoc!))}: ${esc(r.source)} · ` : ''}${esc(r.id)} · ${esc(lang === 'mn' ? IMPORTANCE_MN[r.importance] ?? r.importance : r.importance)} · ${esc(lang === 'mn' ? reasonMn(r.reason) : r.reason)}</div></td><td>${st(r.status, r.state)}${r.review?.decision === 'confirmed' ? '' : lbl(r.label)}${rv(r.review)}${dsp(r.dispute)}</td></tr>`).join('')}</table></div>
${issues.length ? `<div class="card" id="developer"><h2>${esc(t(L.developer!))}</h2><ol>${issues.map((f) => { const x = lang === 'mn' && f.mn ? f.mn : f; return `<li><strong>${esc(x.title)}</strong>${f.state && f.state !== 'confirmed' ? ` (${esc(t(STATE_TEXT[f.state]))})` : ''}${(x.remediation ?? f.remediation) ? ` — ${esc(x.remediation ?? f.remediation)}` : ''}</li>`; }).join('')}</ol></div>` : ''}
${m.findings.some((f) => f.severity === 'info') ? `<div class="card" id="observations"><h2>${esc(t(L.observations!))}</h2><ul>${m.findings.filter((f) => f.severity === 'info').map((f) => { const x = lang === 'mn' && f.mn ? f.mn : f; return `<li>${esc(x.title)} — ${esc(x.observed)}</li>`; }).join('')}</ul></div>` : ''}
${m.accessLimits?.length ? `<div class="card" id="access"><h2>${esc(t(L.access!))}</h2><ul>${m.accessLimits.map((a) => `<li>${esc(t(a))}</li>`).join('')}</ul></div>` : ''}
${m.sideEffects?.length ? `<div class="card" id="side-effects"><h2>${esc(t(L.sideEffects!))}</h2><ul class="fine">${m.sideEffects.map((s) => `<li>${esc(s.at.slice(11, 19))} ${esc(s.method)} ${esc(s.url)}</li>`).join('')}</ul></div>` : ''}
<div class="card" id="scope"><h2>${esc(t(L.scope!))}</h2><p class="fine">Authorised origins: ${m.scopeOrigins.map(esc).join(', ')} · browser ${esc(m.browser)} · plan ${esc(m.planDigest.slice(0, 23))}… · job ${esc(m.jobId)}</p>
<p class="fine">Visited (${m.visited.length}): ${m.visited.map(esc).join(', ')}</p>${m.notVisited.length ? `<p class="fine">Not visited (limit reached): ${m.notVisited.map(esc).join(', ')}</p>` : ''}${m.blocked.length ? `<p class="fine">Requests outside the authorised scope were blocked: ${m.blocked.map(esc).join(', ')}</p>` : ''}${m.redirectedOut?.length ? `<p class="fine">Redirected outside the authorised scope, so not inspected: ${m.redirectedOut.map((r) => `${esc(r.from)} → ${esc(r.to)}`).join(', ')}</p>` : ''}${m.thirdParty?.length ? `<p class="fine">Pages loaded files from other services (not inspected): ${m.thirdParty.map(esc).join(', ')}</p>` : ''}
<ul class="fine">${LIMITATIONS.map((l) => `<li>${esc(t(l))}</li>`).join('')}</ul></div>
</div></body></html>`;
}

/** The status line of an AI-assisted inspection (draft, in review, or reviewed by a person). */
function assistedNote(m: ReportModel, t: (x: T) => string): string {
  if (!m.project.assisted) return '';
  return t(!m.project.assisted.reviewed && m.project.assisted.progress?.decided ? { en: `In review: a person has decided ${m.project.assisted.progress.decided} of ${m.project.assisted.progress.total} AI-assisted item(s). Items without a decision are not confirmed.`, mn: `Хянагдаж байна: AI-тай холбоотой ${m.project.assisted.progress.total} зүйлээс ${m.project.assisted.progress.decided}-д хүн шийдвэр гаргасан. Шийдвэргүй зүйл батлагдаагүй.` } : m.project.assisted.reviewed ? { en: `Reviewed by a person${m.project.assisted.reviewedAt ? ` on ${m.project.assisted.reviewedAt.slice(0, 10)}` : ''}. No automatic acceptance recommendation is made; the decision is yours.`, mn: `Хүн хянасан${m.project.assisted.reviewedAt ? ` (${m.project.assisted.reviewedAt.slice(0, 10)})` : ''}. Автомат хүлээн авах зөвлөмж өгөхгүй; шийдвэрийг та гаргана.` } : { en: 'Draft: a Tengvori reviewer has not checked these results yet. Findings marked "Observed" are not confirmed defects.', mn: 'Ноорог: Tengvori-ийн хянагч эдгээр үр дүнг хараахан шалгаагүй. "Ажиглагдсан" гэсэн олдвор батлагдсан алдаа биш.' });
}

/** Sticky contents bar of the report (product-experience §7): only the sections this report actually has. */
function toc(m: ReportModel, issues: number, t: (x: { en: string; mn: string }) => string): string {
  const s: [string, keyof typeof L, boolean][] = [['coverage', 'coverage', true], ['issues', 'issues', true], ['retest', 'retest', !!m.retest], ['requirements', 'requirements', true], ['developer', 'developer', issues > 0], ['observations', 'observations', m.findings.some((f) => f.severity === 'info')], ['access', 'access', !!m.accessLimits?.length], ['scope', 'scope', true]];
  return `<nav class="toc" aria-label="${esc(t({ en: 'Report sections', mn: 'Тайлангийн хэсэг' }))}">${s.filter((x) => x[2]).map(([id, k]) => `<a href="#${id}">${esc(t(L[k]!))}</a>`).join('')}</nav>`;
}

/** A note next to a finding (developer response or buyer decision), shown in the report's history; never changes a verdict. */
export interface ReportNote { kind: 'developer_response' | 'buyer_resolution'; state: string; note: string; role: string; at: string }
export interface ReportAppOptions {
  lang?: Lang;
  /** the viewer page of one evidence item, and its image (null when there is no viewer or no stored image) */
  evidenceHref?: (id: string) => string | null; evidenceImage?: (id: string) => string | null;
  notes?: Record<string, ReportNote[]>;
  links?: { findings?: string; compare?: string; export?: string; actions?: string; print?: string; requirements?: string; access?: string };
  /** notes shown at the top (evidence removed, screenshots not kept) */
  notices?: string[];
}
const NOTE_STATE: Record<string, T> = {
  will_fix: { en: 'Will fix', mn: 'Засна' }, fixed_in_build: { en: 'Fixed in a new build', mn: 'Шинэ хувилбарт зассан' }, disagree: { en: 'Disagrees', mn: 'Санал нийлэхгүй' }, needs_information: { en: 'Needs more information', mn: 'Нэмэлт мэдээлэл хэрэгтэй' },
  still_open: { en: 'Still open', mn: 'Нээлттэй хэвээр' }, resolved: { en: 'Resolved (confirm with a retest)', mn: 'Шийдэгдсэн (давтан шалгалтаар баталгаажуулна)' }, accepted_risk: { en: 'Accepted as a known risk', mn: 'Мэдэгдэж буй эрсдэл гэж хүлээн авсан' }, waived: { en: 'Waived', mn: 'Шаардлагаас чөлөөлсөн' },
};
type Group = 'failed' | 'review' | 'open' | 'verified';
const groupOf = (r: ReportModel['requirements'][number]): Group => r.status === 'PASS' ? 'verified' : r.status === 'FAIL' ? (confirmedFailure(r) ? 'failed' : 'review') : 'open';
const GROUP: Record<Group, T> = { failed: { en: 'Failed', mn: 'Унасан' }, review: { en: 'A person decides', mn: 'Хүн шийднэ' }, open: { en: 'Not verified', mn: 'Баталгаажаагүй' }, verified: { en: 'Verified', mn: 'Баталгаажсан' } };
const DECISION_TONE: Record<ReportModel['decision']['state'], string> = { action_required: 'bad', issues_found: 'warn', incomplete: 'warn', preview: 'muted', not_conclusive: 'muted', assisted_review: 'warn', under_review: 'warn', ready_for_review: 'ok' };

function ringCounts(m: ReportModel) {
  const buyer = m.buyerCounts; const preview = m.kind === 'website_preview';
  const ringTotal = preview ? m.websiteChecks?.total ?? 0 : buyer?.approved ?? m.counts.total;
  const ringOk = preview ? m.websiteChecks?.passed ?? 0 : buyer?.verified ?? m.counts.verified;
  const failedN = preview ? m.websiteChecks?.withIssues ?? 0 : buyer?.failed ?? m.counts.failed;
  const openN = preview ? m.websiteChecks?.notChecked ?? 0 : buyer?.notVerified ?? m.counts.notVerified;
  const reviewN = buyer?.underReview ?? m.counts.underReview ?? 0;
  const C = 2 * Math.PI * 52; const seg = (n: number) => (ringTotal ? (n / ringTotal) * C : 0);
  const arcs: [number, string][] = [[ringOk, 'ok'], [failedN, 'bad'], [reviewN, 'warn'], [Math.max(0, openN), 'muted']];
  let off = 0; const ring = arcs.filter(([n]) => n > 0).map(([n, k]) => { const s = `<circle class="rb-arc rb-arc-${k}" r="52" cx="60" cy="60" stroke-dasharray="${seg(n).toFixed(2)} ${(C - seg(n)).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"/>`; off += seg(n); return s; }).join('');
  return { preview, ringTotal, ringOk, failedN, openN, reviewN, ring };
}
/** The coverage ring of a report (Design B): verified, failed, under review and not verified of the buyer's requirements, or
 *  the website checks of a preview, with the legend. Shared by the report and the inspection summary. */
export function reportRingHtml(m: ReportModel, lang: Lang = 'en'): string {
  const t = (x: T) => x[lang]; const L2 = (en: string, m2: string) => (lang === 'mn' ? m2 : en);
  const { preview, ringTotal, ringOk, ring } = ringCounts(m);
  return `<figure class="rb-ring" aria-label="${esc(L2(`${ringOk} of ${ringTotal} ${preview ? 'website checks passed' : 'requirements verified'}`, `${ringTotal}-с ${ringOk} ${preview ? 'вэбсайтын шалгалт амжилттай' : 'шаардлага баталгаажсан'}`))}">
<svg viewBox="0 0 120 120" width="148" height="148" aria-hidden="true"><circle class="rb-track" r="52" cx="60" cy="60"/>${ring}</svg>
<figcaption><b>${ringOk}<small>/${ringTotal}</small></b><span>${esc(preview ? L2('website checks passed', 'вэбсайтын шалгалт') : L2('requirements verified', 'шаардлага баталгаажсан'))}</span></figcaption>
<ul class="rb-legend">${summaryCounts(m).map((x) => `<li class="rb-l-${x.tone}"><b>${x.value}</b> ${esc(t(x.label))}</li>`).join('')}</ul>
</figure>`;
}

/** Run 4 Design B: the inspection report as the product's flagship screen. A decision with its reasoning and a coverage ring,
 *  the next actions, a requirement workbench (filter, search, keyboard selection; every requirement with its reason,
 *  expected vs observed, evidence, steps and the developer/buyer history), a searchable findings explorer, coverage, the
 *  retest comparison and the scope. Server-rendered and complete without script (every detail is an anchored section);
 *  /static/app.js adds filtering, search, selection and the evidence lightbox. Same verdicts and wording as the document. */
export function renderReportApp(m: ReportModel, o: ReportAppOptions = {}): string {
  const lang: Lang = o.lang ?? 'en'; const t = (x: T) => x[lang]; const mn = lang === 'mn';
  const evHref = o.evidenceHref ?? (() => null), evImg = o.evidenceImage ?? (() => null);
  const dec = DECISION[m.decision.state]; const tone = DECISION_TONE[m.decision.state];
  const reqText = (r: ReportModel['requirements'][number]) => (mn && r.statementMn ? r.statementMn : r.statement);
  const reason = (r: string) => (mn ? reasonMn(r) : r);
  const imp = (r: ReportModel['requirements'][number]) => (mn ? IMPORTANCE_MN : IMPORTANCE_EN)[r.importance] ?? r.importance;
  const fx = (f: Finding) => (mn && f.mn ? { ...f, ...f.mn } : f);
  const issues = m.findings.filter((f) => f.severity !== 'info' && f.state !== 'rejected');
  const byReq = new Map<string, Finding[]>(); for (const f of m.findings) for (const id of f.requirementIds) byReq.set(id, [...(byReq.get(id) ?? []), f]);
  const buyer = m.buyerCounts; const preview = m.kind === 'website_preview';
  const { failedN, openN, reviewN } = ringCounts(m);
  const assisted = m.project.assisted ? assistedNote(m, t) : '';
  const L2 = (en: string, m2: string) => (mn ? m2 : en);
  const link = (href: string | undefined, label: string, cls = 'rb-link') => (href ? `<a class="${cls}" href="${esc(href)}">${esc(label)}</a>` : '');
  const resetBtn = (key: 'req' | 'find') => `<button type="button" class="btn ghost small" data-reset="${key}">${esc(L2('Clear search and filters', 'Хайлт, шүүлтүүрийг арилгах'))}</button>`;

  // what to do next, from the verdicts (never a recommendation the report does not support)
  const next: string[] = [];
  if (preview) next.push(`${esc(L2('Add the requirements you paid for and test access, so the software itself is inspected.', 'Програмыг өөрийг нь шалгуулахын тулд төлсөн шаардлага, тест хандалтаа нэмнэ үү.'))} ${link(o.links?.requirements, L2('Add requirements', 'Шаардлага нэмэх'))}`);
  if (failedN > 0 && !preview) next.push(`${esc(L2(`Send the ${failedN} failed requirement(s) to your developer and ask for a fix.`, `Унасан ${failedN} шаардлагыг хөгжүүлэгчдээ илгээж засуулна уу.`))} ${link(o.links?.actions, L2('Send to developer (text)', 'Хөгжүүлэгчид илгээх (текст)'))}`);
  if (issues.length && preview) next.push(`${esc(L2(`${issues.length} website issue(s) to send to your developer.`, `Хөгжүүлэгчид илгээх вэбсайтын ${issues.length} асуудал.`))} ${link(o.links?.actions, L2('Send to developer (text)', 'Хөгжүүлэгчид илгээх (текст)'))}`);
  if (reviewN > 0) next.push(esc(L2(`A person decides ${reviewN} item(s) whose evidence is disputed or rests on an AI-proposed check; until then they are not confirmed defects.`, `Нотолгоо нь маргаантай эсвэл AI-ийн санал болгосон шалгалтад тулгуурласан ${reviewN} зүйлийг хүн шийднэ; тэр хүртэл батлагдсан алдаа биш.`)));
  if (openN > 0 && !preview) next.push(`${esc(L2(`${openN} requirement(s) were not verified. Do not treat them as accepted: give the missing access or evidence and run the checks again.`, `${openN} шаардлага баталгаажаагүй. Тэдгээрийг хүлээн авсан гэж үзэж болохгүй: дутуу хандалт, нотолгоог өгөөд дахин шалгуулна уу.`))} ${link(o.links?.access, L2('Test access', 'Тест хандалт'))}`);
  if (m.decision.state === 'ready_for_review') next.push(esc(L2('Make your acceptance decision for what was checked. Repeat these checks after every new build.', 'Шалгасан зүйлд хүлээн авах шийдвэрээ гаргана уу. Шинэ хувилбар бүрийн дараа эдгээр шалгалтыг давтана уу.')));
  if (issues.length) next.push(`${esc(L2('Record the developer’s responses and your decisions on each finding.', 'Олдвор бүрт хөгжүүлэгчийн хариу, өөрийн шийдвэрийг бүртгэнэ үү.'))} ${link(o.links?.findings, L2('Findings, responses and decisions', 'Олдвор, хариу, шийдвэр'))}`);

  const thumbs = (ids: string[]) => {
    const xs = ids.map((id) => ({ id, href: evHref(id), img: evImg(id) })).filter((x) => x.href);
    return xs.length ? `<div class="rb-ev" role="list">${xs.map((x, i) => `<a class="rb-thumb" role="listitem" href="${esc(x.href!)}"${x.img ? ` data-lightbox="${esc(x.img)}"` : ''}>${x.img ? `<img src="${esc(x.img)}" alt="${esc(`${t(L.evidence!)} ${i + 1}`)}" loading="lazy" width="160" height="100">` : ''}<span>${esc(t(L.evidence!))} ${i + 1}</span></a>`).join('')}</div>` : '';
  };
  const history = (f: Finding) => {
    const ns = o.notes?.[f.id] ?? [];
    if (!ns.length) return '';
    return `<ol class="rb-hist">${ns.map((n) => `<li class="rb-hist-${n.kind === 'developer_response' ? 'dev' : 'buyer'}"><span class="rb-who">${esc(n.kind === 'developer_response' ? L2('Developer', 'Хөгжүүлэгч') : L2('Buyer decision', 'Худалдан авагчийн шийдвэр'))}</span><b>${esc(NOTE_STATE[n.state] ? t(NOTE_STATE[n.state]!) : n.state)}</b>${n.note ? `<q>${esc(n.note)}</q>` : ''}<time>${esc(n.at.slice(0, 16).replace('T', ' '))}</time></li>`).join('')}</ol>`;
  };
  const findingBlock = (f: Finding, inReq: boolean) => {
    const x = fx(f); const fix = x.remediation ?? f.remediation; const steps = x.steps ?? f.steps; const note = m.aiNotes?.[f.id];
    const head = `<span class="sev sev-${f.severity}">${esc(t(SEVERITY[f.severity] ?? SEVERITY.info!))}</span>${f.state && f.state !== 'confirmed' ? `<span class="rb-pill rb-pill-warn">${esc(t(STATE_TEXT[f.state]))}</span>` : ''}<h4>${esc(x.title)}</h4>`;
    // in the explorer a finding is one row that opens; inside a requirement it is shown in full
    const [open, close] = inReq ? [`<section class="rb-find" id="rf-${esc(f.id)}" data-sev="${esc(f.severity)}"><header>${head}</header>`, '</section>']
      : [`<details class="rb-find rb-row" id="${esc(f.id)}" data-sev="${esc(f.severity)}" data-text="${esc(`${x.title} ${x.observed} ${f.where}`.toLowerCase())}"><summary><span class="rb-row-h">${head}</span><span class="rb-row-w">${esc(f.where)}</span></summary>`, '</details>'];
    return `${open}
<div class="rb-eo"><div class="rb-exp"><small>${esc(t(L.expected!))}</small><p>${esc(x.expected)}</p></div><div class="rb-obs"><small>${esc(t(L.observed!))}</small><p>${esc(x.observed)}</p></div></div>
<p class="rb-where"><small>${esc(t(L.where!))}</small> ${esc(f.where)}</p>
${thumbs(f.evidence)}
${steps?.length || fix ? `<details class="rb-more"><summary>${esc(L2('Steps and recommendation', 'Алхам ба зөвлөмж'))}</summary>${steps?.length ? `<p><small>${esc(t(L.steps!))}</small></p><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}${fix ? `<p><small>${esc(t(L.fix!))}</small><br>${esc(fix)}</p>` : ''}</details>` : ''}
${f.dispute ? `<p class="rb-note">${esc(t({ en: 'The evidence review disputed this failure; the check result is kept as recorded until a person decides', mn: 'Нотолгооны хяналт энэ алдааг маргасан; хүн шийдэх хүртэл шалгалтын үр дүнг бүртгэснээр нь хадгална' }))}: ${esc(f.dispute.why)}</p>` : ''}
${f.confidence === 'ai_assisted' ? `<p class="rb-note">${f.review ? `${esc(t(REVIEW_TEXT[f.review.decision]))} (${esc(f.review.at.slice(0, 10))})${f.review.independent ? '' : ` · ${esc(t(NOT_INDEPENDENT))}`}: ${esc(f.review.reason)}` : esc(t(LABEL_TEXT.observed))}</p>` : ''}
${note ? `<p class="rb-ai"><small>${esc(t(L.ai!))}</small>${esc(note.plain)}</p>` : ''}${f.severityReason ? `<p class="rb-fine">${esc(t(f.severityReason))}</p>` : ''}
${history(f)}${o.links?.findings ? `<p class="rb-respond"><a href="${esc(o.links.findings)}#${encodeURIComponent(f.id)}">${esc(L2('Respond or decide', 'Хариу өгөх, шийдэх'))} →</a></p>` : ''}
${close}`;
  };

  const counts = (g: Group) => m.requirements.filter((r) => groupOf(r) === g).length;
  const chips = (['failed', 'review', 'open', 'verified'] as Group[]).filter((g) => counts(g) > 0);
  const reqs = [...m.requirements].sort((a, b) => ['failed', 'review', 'open', 'verified'].indexOf(groupOf(a)) - ['failed', 'review', 'open', 'verified'].indexOf(groupOf(b)));
  const statusPill = (r: ReportModel['requirements'][number]) => r.state && r.state !== 'confirmed' ? `<span class="rb-st rb-st-review">${esc(t(STATE_TEXT[r.state]))}</span>` : `<span class="rb-st rb-st-${groupOf(r)}">${esc(t(STATUS_TEXT[r.status]))}</span>`;
  const list = reqs.map((r, i) => `<li><a href="#req-${esc(r.id)}" class="rb-item" data-group="${groupOf(r)}" data-text="${esc(`${reqText(r)} ${r.id}`.toLowerCase())}"${i === 0 ? ' aria-current="true"' : ''}><span class="rb-dot rb-dot-${groupOf(r)}" aria-hidden="true"></span><span class="rb-item-t">${esc(reqText(r))}</span><span class="rb-item-m">${esc(r.id)} · ${esc(imp(r))}</span></a></li>`).join('');
  const details = reqs.map((r, i) => {
    const fs = (byReq.get(r.id) ?? []).filter((f) => f.state !== 'rejected');
    return `<article class="rb-req" id="req-${esc(r.id)}" data-group="${groupOf(r)}"${i === 0 ? ' data-selected' : ''} tabindex="-1">
<header class="rb-req-h">${statusPill(r)}<span class="rb-imp">${esc(imp(r))}</span>${r.label ? `<span class="rb-pill">${esc(t(LABEL_TEXT[r.label]))}</span>` : ''}${r.review ? `<span class="rb-pill">${esc(t(REVIEW_TEXT[r.review.decision]))} (${esc(r.review.at.slice(0, 10))})</span>` : ''}</header>
<h3>${esc(reqText(r))}</h3>
<p class="rb-src">${r.source ? `${esc(t(L.fromDoc!))}: ${esc(r.source)} · ` : ''}${esc(r.id)}</p>
<div class="rb-why rb-why-${groupOf(r)}"><small>${esc(L2('Why this result', 'Яагаад ийм дүгнэлт'))}</small><p>${esc(reason(r.reason))}</p></div>
${r.dispute ? `<p class="rb-note">${esc(r.dispute.why)}</p>` : ''}
${fs.length ? fs.map((f) => findingBlock(f, true)).join('') : r.evidence?.length ? thumbs(r.evidence) : ''}
</article>`;
  }).join('');

  const sevs = [...new Set(issues.map((f) => f.severity))].sort((a, b) => SEV_ORDER.indexOf(a) - SEV_ORDER.indexOf(b));
  const covTone = (s: Coverage['state']) => (s === 'action_required' ? 'bad' : s === 'verified' ? 'ok' : s === 'partial' || s === 'limited' || s === 'pending' ? 'warn' : 'muted');
  const when = (s: string) => `${s.slice(0, 16).replace('T', ' ')} UTC`;
  const retestCol = (k: keyof typeof L, ids: string[], cls: string) => `<div class="rb-rt rb-rt-${cls}"><b>${ids.length}</b><span>${esc(t(L[k]!))}</span><ul>${ids.slice(0, 12).map((id) => { const r = m.requirements.find((x) => x.id === id); return `<li>${esc(r ? reqText(r) : id)}</li>`; }).join('')}</ul></div>`;

  return `<div class="rb" data-report>
<header class="rb-hero rb-tone-${tone}">
<div class="rb-hero-main">
<p class="rb-eyebrow"><span>${esc(t(L.report!))}</span>${m.project.example ? `<span class="rb-tag">${esc(t(L.example!))}</span>` : ''}</p>
<h1>${esc(m.project.name)}</h1>
<p class="rb-meta">${esc(m.project.release)} · ${esc(ENV[m.environment] ? t(ENV[m.environment]!) : m.environment)} · ${esc(when(m.generatedAt))} · ${esc(t(L.inspection!))} <code>${esc(m.jobId)}</code></p>
${(m.corrections ?? []).map((x) => { const k = correctionText(x, lang); return `<div class="rb-correction rb-tone-${k.tone}"><b>${esc(k.title)}</b> ${esc(k.body)}</div>`; }).join('')}
<div class="rb-verdict"><span class="rb-stamp" aria-hidden="true"></span><div><p class="rb-verdict-h">${esc(t(dec.headline).replace('{n}', String(buyer?.notVerified ?? m.counts.notVerified)))}</p><p class="rb-verdict-d">${esc(t(dec.detail))}</p>${assisted ? `<p class="rb-verdict-a">${esc(assisted)}</p>` : ''}</div></div>
</div>
${reportRingHtml(m, lang)}
<nav class="rb-actions" aria-label="${esc(L2('Report actions', 'Тайлангийн үйлдэл'))}">${link(o.links?.findings, L2('Findings, responses and decisions', 'Олдвор, хариу, шийдвэр'), 'btn small')}${link(o.links?.compare, L2('Compare with the earlier run', 'Өмнөх шалгалттай харьцуулах'), 'btn ghost small')}${link(o.links?.export, L2('Export or share', 'Экспорт, хуваалцах'), 'btn ghost small')}${link(o.links?.actions, L2('Send to developer (text)', 'Хөгжүүлэгчид илгээх (текст)'), 'btn ghost small')}${link(o.links?.print, L2('Printable report', 'Хэвлэх хувилбар'), 'btn ghost small')}</nav>
</header>
${(o.notices ?? []).map((x) => `<p class="rb-notice" role="note">${esc(x)}</p>`).join('')}
${m.pages ? `<p class="rb-facts"><span>${esc(t(L.pages!))} <b>${m.pages.discovered}</b> ${esc(t(L.discovered!))} · <b>${m.pages.inspected}</b> ${esc(t(L.inspected!))}${m.pages.signedIn ? ` (${m.pages.signedIn} ${esc(t(L.signedIn!))})` : ''}</span><span>${esc(t(L.checks!))} <b>${m.checksRun ?? 0}</b></span><span>${esc(t(L.version!))} <b>${esc(m.softwareVersion || t(L.notDeclared!))}</b></span></p>` : ''}
${next.length ? `<section class="rb-next" aria-labelledby="rb-next-h"><h2 id="rb-next-h">${esc(L2('What to do next', 'Дараагийн алхам'))}</h2><ol>${next.map((x) => `<li>${x}</li>`).join('')}</ol></section>` : ''}
<section class="rb-bench" id="requirements" aria-labelledby="rb-req-h">
<div class="rb-bench-head"><h2 id="rb-req-h">${esc(t(L.requirements!))} <small>${m.requirements.length}</small></h2>
<div class="rb-tools"><label class="rb-search"><span class="sr">${esc(L2('Search requirements', 'Шаардлага хайх'))}</span><input type="search" data-filter-input="req" placeholder="${esc(L2('Search requirements', 'Шаардлага хайх'))}" autocomplete="off"></label>
<div class="rb-chips" role="group" aria-label="${esc(L2('Filter by result', 'Үр дүнгээр шүүх'))}"><button type="button" class="rb-chip" data-chip="req" data-value="" aria-pressed="true">${esc(L2('All', 'Бүгд'))} <b>${m.requirements.length}</b></button>${chips.map((g) => `<button type="button" class="rb-chip rb-chip-${g}" data-chip="req" data-value="${g}" aria-pressed="false">${esc(t(GROUP[g]))} <b>${counts(g)}</b></button>`).join('')}</div></div></div>
<div class="rb-panes"><nav class="rb-list" aria-label="${esc(L2('Requirements', 'Шаардлагууд'))}"><ol data-list="req">${list}</ol><div class="rb-empty" data-empty="req" hidden><p>${esc(L2('No requirement matches.', 'Тохирох шаардлага алга.'))}</p>${resetBtn('req')}</div></nav>
<div class="rb-detail" data-detail>${details ? `${details}<div class="rb-detail-empty" data-detail-empty hidden role="status"><b>${esc(L2('No requirement matches your search or filter.', 'Хайлт, шүүлтүүрт тохирох шаардлага алга.'))}</b><p>${esc(L2('Nothing is selected, so no details are shown. Clear the search and filters to see every requirement again.', 'Юу ч сонгогдоогүй тул дэлгэрэнгүй харуулахгүй. Бүх шаардлагыг харахын тулд хайлт, шүүлтүүрээ арилгана уу.'))}</p>${resetBtn('req')}</div>` : `<p class="rb-empty">${esc(L2('This inspection has no requirements yet.', 'Энэ шалгалтад шаардлага алга.'))}</p>`}</div></div>
</section>
<section class="rb-section" id="issues" aria-labelledby="rb-iss-h"><div class="rb-bench-head"><h2 id="rb-iss-h">${esc(t(L.issues!))} <small>${issues.length}</small></h2>
${issues.length ? `<div class="rb-tools"><label class="rb-search"><span class="sr">${esc(L2('Search findings', 'Олдвор хайх'))}</span><input type="search" data-filter-input="find" placeholder="${esc(L2('Search findings', 'Олдвор хайх'))}" autocomplete="off"></label><div class="rb-chips" role="group" aria-label="${esc(L2('Filter by severity', 'Ноцтой байдлаар шүүх'))}"><button type="button" class="rb-chip" data-chip="find" data-value="" aria-pressed="true">${esc(L2('All', 'Бүгд'))} <b>${issues.length}</b></button>${sevs.map((s) => `<button type="button" class="rb-chip" data-chip="find" data-value="${esc(s)}" aria-pressed="false">${esc(t(SEVERITY[s] ?? SEVERITY.info!))} <b>${issues.filter((f) => f.severity === s).length}</b></button>`).join('')}</div></div>` : ''}</div>
${issues.length ? `<div class="rb-finds" data-list="find">${issues.map((f) => findingBlock(f, false)).join('')}</div><div class="rb-empty" data-empty="find" hidden><p>${esc(L2('No finding matches.', 'Тохирох олдвор алга.'))}</p>${resetBtn('find')}</div>` : `<p class="rb-clear">${esc(t(L.none!))}</p>`}
</section>
${m.retest ? `<section class="rb-section" id="retest" aria-labelledby="rb-rt-h"><h2 id="rb-rt-h">${esc(t(L.retest!))}</h2><p class="rb-fine">${esc(when(m.retest.previousAt))} → ${esc(when(m.generatedAt))}</p>
<div class="rb-rts">${retestCol('fixedSince', m.retest.fixed, 'ok')}${retestCol('newFail', m.retest.newFailures, 'bad')}${retestCol('still', m.retest.stillFailing, 'warn')}</div>${link(o.links?.compare, L2('Compare with the earlier run', 'Өмнөх шалгалттай харьцуулах'))}</section>` : ''}
<section class="rb-section" id="coverage" aria-labelledby="rb-cov-h"><h2 id="rb-cov-h">${esc(t(L.coverage!))}</h2><ul class="rb-cov">${m.coverage.map((c) => `<li class="rb-cov-${covTone(c.state)}"><span class="rb-cov-a">${esc(c.key ? t(AREA[c.key]) : c.area)}</span><span class="rb-cov-s">${esc(t(COVERAGE_LABEL[c.state]))}</span><small>${esc(mn && c.noteMn ? c.noteMn : c.note)}</small></li>`).join('')}</ul></section>
${m.findings.some((f) => f.severity === 'info') ? `<section class="rb-section" id="observations"><h2>${esc(t(L.observations!))}</h2><ul class="rb-plain">${m.findings.filter((f) => f.severity === 'info').map((f) => `<li>${esc(fx(f).title)} — ${esc(fx(f).observed)}</li>`).join('')}</ul></section>` : ''}
${m.accessLimits?.length ? `<section class="rb-section" id="access"><h2>${esc(t(L.access!))}</h2><ul class="rb-plain">${m.accessLimits.map((a) => `<li>${esc(t(a))}</li>`).join('')}</ul></section>` : ''}
${m.sideEffects?.length ? `<section class="rb-section" id="side-effects"><h2>${esc(t(L.sideEffects!))}</h2><ul class="rb-plain rb-fine">${m.sideEffects.map((s) => `<li>${esc(s.at.slice(11, 19))} ${esc(s.method)} ${esc(s.url)}</li>`).join('')}</ul></section>` : ''}
<details class="rb-section rb-scope" id="scope"><summary><h2>${esc(t(L.scope!))}</h2></summary>${traceHtml(m, t)}
<p class="rb-fine">Authorised origins: ${m.scopeOrigins.map(esc).join(', ')} · browser ${esc(m.browser)} · plan ${esc(m.planDigest.slice(0, 23))}… · job ${esc(m.jobId)}</p>
<p class="rb-fine">Visited (${m.visited.length}): ${m.visited.map(esc).join(', ')}</p>${m.notVisited.length ? `<p class="rb-fine">Not visited (limit reached): ${m.notVisited.map(esc).join(', ')}</p>` : ''}
<ul class="rb-plain rb-fine">${LIMITATIONS.map((l) => `<li>${esc(t(l))}</li>`).join('')}</ul></details>
<dialog class="rb-lightbox" data-lightbox-dialog aria-label="${esc(t(L.evidence!))}"><form method="dialog"><button class="rb-lb-close" aria-label="${esc(L2('Close', 'Хаах'))}">×</button></form><img alt=""><div class="rb-lb-nav"><button type="button" data-lb="-1" aria-label="${esc(L2('Previous', 'Өмнөх'))}">←</button><a data-lb-open href="#">${esc(L2('Open the evidence page', 'Нотолгооны хуудсыг нээх'))}</a><button type="button" data-lb="1" aria-label="${esc(L2('Next', 'Дараах'))}">→</button></div></dialog>
</div>`;
}

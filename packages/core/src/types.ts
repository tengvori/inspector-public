// Closed schemas for inspections. Nothing here executes code: steps and assertions are data from a fixed vocabulary,
// and verdicts are computed by the deterministic verifier from recorded observations (ADR-007).

export const RESULT = ['PASS', 'FAIL', 'BLOCKED_ACCESS', 'NOT_TESTED', 'MANUAL_REQUIRED', 'INCONCLUSIVE', 'ERROR', 'CANCELLED', 'NOT_APPLICABLE'] as const;
export type Result = typeof RESULT[number];
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type Importance = 'critical' | 'important' | 'nice';

/** Action classes from §7. Anything not listed is prohibited. */
export type ActionClass = 'passive' | 'read_only_authenticated' | 'synthetic_staging';
export type Environment = 'public' | 'staging' | 'production' | 'local_fixture';

/** What the customer (and, where needed, the target owner) authorised. Immutable; changes create a new version. */
export interface ScopeGrant {
  id: string; version: number;
  origins: string[];                 // exact allowed origins, e.g. "https://app.example.com" (scheme + host + port)
  environment: Environment;
  actionClass: ActionClass;
  maxPages: number; maxRequests: number; maxSteps: number; maxMinutes: number;
  expiresAt: string; revoked: boolean;
  /** only for synthetic fixtures on this machine; cloud runs always deny loopback and private ranges */
  allowLoopback?: boolean;
  /** extra origins allowed for static assets only (CDN), never for navigation or form submission */
  assetOrigins?: string[];
  /** passive public checks: page files (scripts, styles, fonts, images) may come from any public origin, as in a
   *  normal visit; navigation stays on the authorised origins and private addresses stay blocked */
  publicAssets?: boolean;
  /** the approving person allowed the plan's state-reset hook (controlled test environments only, never production) */
  stateReset?: boolean;
  /** exact data-changing controls the buyer approved for this test environment (see controls.ts); never set by a model */
  controls?: ControlGrant[];
  /** approved data changes of this test environment (see writes.ts). Without one, no data-changing request is sent. */
  writes?: WriteGrant[];
  /** external test environments: the token the target must publish at /.well-known/tengvori-test-environment before any
   *  approved data change or control is used (technical evidence of control over the environment, checked every run) */
  environmentProof?: { token: string };
}
/** One approved kind of data change in a test environment (directive 2026-12-14 §3–4): method, origin, path, role and the
 *  resources it may touch. Approved by the buyer, confirmed isolated by the developer, never created by a model. */
export interface WriteGrant {
  id: string; environment: Environment; origin: string; role?: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** same-origin path; "*" stands for exactly one path segment (e.g. /orders/* /start) */
  path: string;
  /** plain words: what the change does */
  operation: string;
  /** resource constraints, at least one: created records carry this text; these request fields may only have these
   *  values; "*" path segments may only be these values; or the change touches only the signed-in test account's own data */
  namespace?: string; fields?: Record<string, string[]>; pathValues?: string[]; ownAccount?: boolean;
  /** GraphQL endpoints: the mutations (operation names) this grant allows; any other mutation is refused */
  graphqlOperations?: string[];
  maxCount: number; expiresAt: string;
  approvedBy: string; approvedAt: string;
  isolation: { confirmedAt: string | null; by: 'developer' | 'evaluator' | null; statement: string };
}
/** One approved test-environment operation (directive 2026-12-13 §3). */
export interface ControlGrant {
  id: string; kind: 'order' | 'payment' | 'cancel' | 'other';
  /** plain words: what pressing it does, e.g. "places a test-mode order" */
  operation: string;
  environment: Environment; origin: string; role?: string;
  /** the page (path) on which it is pressed, and the exact control */
  route: string; control: Locator;
  /** the one data-changing request the press may produce */
  request: { method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string };
  /** what the buyer expects to change, and where test data may be written (e.g. records whose names start with "Tengvori Test") */
  sideEffects: string; namespace: string;
  /** approved test values for record fields of the request (e.g. { productId: ["7"] }); a record field not listed is refused */
  fields?: Record<string, string[]>;
  /** the press changes only the signed-in test account's own data (its subscription, its profile); needs a role. A
   *  request field that names another record is still refused */
  ownAccount?: boolean;
  maxCount: number; expiresAt: string;
  approvedBy: string; approvedAt: string;
  isolation: { confirmedAt: string | null; by: 'developer' | null; statement: string; sandboxPayments: boolean };
}

/** Locator vocabulary: accessible role + name, label text, or a test id. No CSS/XPath strings from models. */
export type Locator = { role: string; name: string } | { label: string } | { testId: string } | { text: string };

export type Step =
  | { op: 'navigate'; path: string }
  | { op: 'click'; target: Locator }
  | { op: 'fill'; target: Locator; value: { synthetic: string } }      // value is a named synthetic fixture value
  | { op: 'select'; target: Locator; option: string }
  | { op: 'waitFor'; target: Locator; timeoutMs?: number }
  | { op: 'capture'; label: string };

export type Assertion =
  | { kind: 'visible'; target: Locator }
  | { kind: 'notVisible'; target: Locator }
  | { kind: 'textPresent'; text: string }
  | { kind: 'textAbsent'; text: string }
  /** inside the row, list item or card that mentions `row`, the text `text` is shown (a record-level check) */
  | { kind: 'textInRow'; row: string; text: string }
  | { kind: 'urlPath'; equals: string }
  | { kind: 'httpOk' }
  | { kind: 'noConsoleErrors' }
  /** right after the case's last accepted action, the application confirmed it: a message (status, alert, dialog, live
   *  region, new text or the heading of the page reached) that appeared after that action, is about the acted record and
   *  says the action went through. A status label ("Status: Booked"), a message that does not say so, or text that was
   *  already there is no confirmation (run 3: needs a person instead of passing). Fails only when the action was accepted
   *  and nothing answered it */
  | { kind: 'confirmationShown' }
  /** the case repeats an action; the last attempt must not create a second record (run 4 P0: evidence, not an error code).
   *  It is decided ONLY by the approved read-only record list (`records`), counted before the first action, before the
   *  repeat and after it (re-read for delayed writes): a second matching record FAILS whatever the answer was; no second
   *  record passes only with a business refusal or an idempotent acceptance. Without a readable record list it is never
   *  PASS (run 4 P0-A: a warning on the page is not proof): INCONCLUSIVE, or FAIL when the repeat is accepted and
   *  confirmed again. Authentication, permission, rate-limit, server and network failures are never a refusal, and a
   *  first action that did not succeed leaves no valid prerequisite */
  | { kind: 'duplicateRefused'; records?: RecordWatch }
  /** run 4 P0-A: only that the application WARNED about the repeat (a new message saying the record is already taken),
   *  for a requirement about the warning itself. It never shows that a second record was prevented */
  | { kind: 'duplicateWarningShown' }
  /** the row, list item or card that mentions `row` reads differently after the case's actions than before them, and
   *  (with `toState`) now shows one of the requirement's own words for the promised state that it did not show before.
   *  Fails when a data change was accepted and the row reads exactly as before; a change to some other state is no proof
   *  either way (unconfirmed) */
  | { kind: 'rowChanged'; row: string; toState?: string[] };

/** An approved read-only view of business records in a test environment (same-origin GET answering JSON) and the field
 *  values that identify the acted record (entity, date, time, resource, owner): records matching every value are counted. */
export interface RecordWatch {
  path: string;
  match: Record<string, string>;
  /** the field that names a record (default "id") */
  idField?: string;
}

export interface Requirement {
  id: string; statement: string; importance: Importance;
  /** Mongolian wording for statements Tengvori generated (never set for text the buyer wrote) */
  statementMn?: string;
  source: { kind: 'buyer_answer' | 'document' | 'default_check' | 'developer_handover'; ref?: string };
  method: 'browser' | 'manual' | 'source' | 'api' | 'website' | 'access';
  /** for method 'website': which standard check decides it */
  check?: WebsiteCheck;
  /** for method 'access': which signed-in check of which test role decides it */
  accessCheck?: { role: string; kind: 'signin' | 'allowed' | 'denied' };
  /** for method 'api': the approved API checks that decide it */
  apiChecks?: string[];
  /** offered as unclear wording and approved anyway: counted as uncertain in the coverage disclosure (phase 2) */
  unclear?: boolean;
  /** business assertions on API responses that show this requirement (phase 1.6) */
  apiExpectations?: string[];
  /** for method 'source': which static repository check decides it */
  sourceCheck?: SourceCheck;
}
export type WebsiteCheck = 'availability' | 'errors' | 'mobile' | 'accessibility';

export interface TestCase {
  id: string; requirementIds: string[]; title: string;
  role?: string;                     // test identity role (Level B); none = anonymous visitor
  steps: Step[]; assertions: Assertion[];
  repeat?: { times: number };        // re-run identical steps (e.g. a second identical booking) before asserting
  /** an expected outcome the requirement does not state (AI-proposed cases); a failure then stays unconfirmed */
  assumption?: string;
  /** what is uncertain: only where or in which words the application shows an outcome the requirement does state
   *  ("discoverability": explored, never a question for the buyer), or what correct means ("interpretation") */
  assumptionKind?: 'discoverability' | 'interpretation';
  /** exploration only: reveals pages and controls that appear after an action; never decides a requirement */
  explore?: boolean;
  /** what must already hold before the steps, checked on one page; a miss means the starting state is wrong, not a defect */
  preconditions?: { path: string; assertions: Assertion[] };
  /** records the case reads or changes (e.g. "book Night Garden"); a changed record another case relies on is a state conflict */
  resources?: { name: string; access: 'read' | 'change' }[];
  /** cases that must run (and pass) first */
  dependsOn?: string[];
  /** which assertions show which obligation of the compiled requirement (the verifier checks each link) */
  covers?: { obligation: string; assertions: number[] }[];
}

/** An approved way to bring a controlled test environment back to its seeded starting state. Declared by the buyer or
 *  the developer for staging or a synthetic fixture; never proposed by a model and never allowed on production. */
export interface StateControl {
  /** same-origin path; a POST restores the seeded data (sessions stay signed in) */
  resetPath: string;
  /** same-origin path; a GET after a reset must answer 2xx (starting state and clean-up verification) */
  verifyPath?: string;
  /** header the reset hook requires; its value arrives per job like a credential and is never in the plan */
  tokenHeader?: string;
  /** reset before every case, or only after a case that may have changed data (default) */
  mode?: 'before_every_case' | 'after_changes';
  /** approved content of the seeded state: the verify answer must contain each of these texts (seed facts from the
   *  test-data sheet); a 2xx answer alone does not prove the reset worked */
  verifyExpect?: string[];
  /** or the SHA-256 (hex) of the verify answer for the seeded state */
  verifyDigest?: string;
  /** the reset signs every session out: test accounts sign in again after it (bounded retries, never bypassed) */
  resetEndsSessions?: boolean;
  /** same-origin path prefixes through which cases may change data; any other data-changing request is refused and the
   *  case is unconfirmed (fail closed on unknown mutations) */
  writablePaths?: string[];
}

/** Where an expected value may come from. Never from the page under test. */
export type OracleOperand =
  | { req: string }                  // a literal stated in the requirement itself ("$0.50", "14 days", "10%")
  | { fixture: string }              // an approved fact about the test data (seeded records, prices, dates)
  | { input: string }                // a named synthetic value the case types in
  | { today: true };                 // the run date in the plan's time zone
export type OracleExpr = OracleOperand | { mul: [OracleExpr, OracleExpr] } | { add: [OracleExpr, OracleExpr] } | { sub: [OracleExpr, OracleExpr] }
  | { percentOff: [OracleExpr, OracleExpr] } | { count: string };
/** An independently computed expected value: a date some days after a base date, an amount of money, or a number. */
export type OracleSpec = { type: 'date'; base: OracleExpr; addDays: OracleExpr } | { type: 'money'; expr: OracleExpr } | { type: 'number'; expr: OracleExpr };

export type ObligationKind = 'action' | 'outcome' | 'visible' | 'value' | 'persisted' | 'refusal' | 'permission' | 'message' | 'navigation';
/** One atomic, observable promise inside a requirement. A requirement passes only when every mandatory obligation is
 *  shown by an assertion that passed and that the verifier accepts as evidence for it. */
export interface Obligation {
  id: string;                        // stable: "<requirement id>.<n>"
  requirementId: string;
  /** the requirement's own words this obligation comes from (verbatim, checked) */
  span: string;
  text: string; kind: ObligationKind; mandatory: boolean;
  actor?: string; precondition?: string; trigger?: string; expected?: string;
  /** how the expected value is computed (independent oracle); absent when the obligation states no value */
  oracle?: OracleSpec;
  evidence: 'browser' | 'api' | 'source' | 'manual';
  origin: 'rule' | 'ai' | 'buyer' | 'coverage_review';
}

export interface InspectionPlan {
  schema: 'tengvori.plan/1';
  projectId: string; revision: number;
  requirements: Requirement[];
  cases: TestCase[];
  websiteCheck: { enabled: boolean; viewports: { name: string; width: number; height: number }[] };
  syntheticValues: Record<string, string>;
  /** Level B: signed-in checks per test role. Credentials are never in the plan; the worker gets them per job. */
  access?: RoleAccess[];
  /** read-only API checks under a base path of the authorised origin (credentials are never in the plan) */
  api?: { base: string; checks: ApiCheck[] ; expectations?: ApiExpectation[]; origin?: string };
  /** read-only source review of selected repositories at pinned commits (the access token is never in the plan) */
  source?: { repos: { owner: string; name: string; sha: string }[]; deployedCommit?: string; limits?: { files: number; mb: number } };
  /** approved state-reset hook of a controlled test environment */
  state?: StateControl;
  /** approved facts about the seeded test data (the oracle's inputs; never read from the page under test) */
  fixtureFacts?: Record<string, string | number>;
  /** compiled requirement obligations (the requirement compiler's output, approved with the plan) */
  obligations?: Obligation[];
  /** run date (YYYY-MM-DD) and time zone the oracle uses for date rules; dates are calendar days in that zone */
  oracleDate?: string; timezone?: string;
  /** synthetic values that get a per-case suffix so cases create distinct records */
  uniqueValues?: string[];
}
export interface RoleAccess {
  role: string;                      // e.g. "Patient", "Clinic staff"
  loginPath: string;                 // sign-in page on the authorised origin
  allowed: string[];                 // pages this role should be able to open
  denied: string[];                  // pages this role must not be able to open
  crawl: boolean;                    // also run the website checks on pages reachable after sign-in
}

/** Sign-in and role-access facts for one test role (no secrets). */
export interface SignInObservation { role: string; outcome: 'signed_in' | 'wrong_credentials' | 'second_step_required' | 'captcha' | 'no_login_form' | 'error'; detail: string; landedOn: string; evidence?: string }
export interface AccessObservation { role: string; path: string; expectation: 'allowed' | 'denied'; attempt: number; status: number | null; finalUrl: string; denialSignal: string | null; evidence?: string }

/** What the executor observed. Raw facts only; no verdicts. */
/** A control or heading seen on a page: what a planner may refer to through the locator vocabulary. */
export interface PageControl { role: string; name: string; label?: string; testId?: string; form?: string }

export interface PageObservation {
  url: string; status: number | null; title: string; lang: string;
  consoleErrors: string[]; failedRequests: { url: string; status: number | null; reason: string }[];
  blockedRequests: string[];          // requests stopped by scope policy
  thirdPartyOrigins: string[];        // other origins the page loaded files from (publicAssets grants)
  overflow: { viewport: string; scrollWidth: number; width: number }[];
  axe: { id: string; impact: string; help: string; nodes: number }[];
  headers: Record<string, string>;    // top-document response headers (lower-case), passive observation
  /** insecure (http:) files an https page asked for: passive mixed-content observation (phase 1.6) */
  mixedContent?: string[];
  links: string[];
  evidence: string[];                 // evidence ids (screenshots)
  role?: string;                      // signed in as this test role (absent = anonymous visitor)
  /** visible controls and headings (role + accessible name, labels, test ids) for planning; no free page text */
  controls?: PageControl[];
  /** readable page text (≤1500 characters, hidden and tiny text skipped), untrusted, for planning only */
  visibleText?: string;
}
export interface StepObservation {
  caseId: string; attempt: number; stepIndex: number; op: string; ok: boolean; detail: string; evidence?: string;
  url: string; at: string;
}
export interface CaseObservation {
  caseId: string; attempt: number; completed: boolean; error?: string;
  /** run 4 P0-B: why a failed check was not run a second time (a data-changing case without a verified reset) */
  reproduction?: string;
  /** basis 'records': decided by counting business records through an approved read-only view (run 4), so the page the
   *  steps ended on (an error page) does not weaken it */
  assertions: { index: number; observed: boolean | null; detail: string; evidence?: string; basis?: 'records' }[];
  consoleErrors: string[]; finalUrl: string; finalStatus: number | null;
  /** visible text of the final page when an assertion did not hold (bounded), for the evidence review */
  pageText?: string;
  /** text of the pages captured along the steps (bounded) */
  captures?: { label: string; text: string; path?: string; controls?: { role: string; name: string; testId?: string }[] }[];
  /** the approved reset ran right before this attempt, so no earlier case could change its starting state */
  isolated?: boolean;
  /** the starting state was not as the case requires (precondition miss or failed reset): not a defect */
  startState?: { met: boolean; detail: string };
  /** a granted control's press made a request the grant does not cover: the request was refused and the case stopped */
  controlViolation?: string;
  /** a data-changing request outside the approved write paths was refused (fail closed); the case says nothing */
  unknownWrite?: string;
  /** the approved state check read different data after this attempt although it sent no approved change: something it
   *  did (a GET that acts, or another channel) changed data. GET is never assumed harmless (directive 2026-12-14b §3) */
  stateChanged?: string;
  /** granted controls pressed in this attempt and the request each produced */
  controlsUsed?: { control: string; method: string; url: string }[];
}
export interface EvidenceObject { id: string; kind: 'screenshot'; file: string; sha256: string; url: string; at: string;
  /** set when this capture is not stored as taken: 'omitted' = the evidence allowance was full; 'write_failed' = storing it failed */
  gap?: 'omitted' | 'write_failed' }

export interface Observations {
  jobId: string; grantId: string; grantVersion: number; planDigest: string;
  startedAt: string; finishedAt: string; browser: string; stopReason: string;
  pages: PageObservation[]; notVisited: string[];
  /** navigations that landed outside the grant (e.g. a redirect); those pages were not inspected */
  outOfScope?: { from: string; to: string }[];
  steps: StepObservation[]; cases: CaseObservation[];
  evidence: EvidenceObject[];
  requestCount: number;
  signIns?: SignInObservation[];
  access?: AccessObservation[];
  api?: ApiObservation[];
  source?: SourceObservation;
  /** requests that would (or could) change data and were stopped: read-only inspections, data changes no approved grant
   *  covers, state-changing GET addresses, WebSocket connections and unapproved GraphQL mutations */
  writesBlocked?: { method: string; url: string; why?: string }[];
  /** external test environments: whether the target published this grant's environment token before any data change */
  environmentProof?: { state: 'verified' | 'failed' | 'not_required'; detail: string };
  /** approved data changes actually sent, per write grant (for the developer's clean-up and the count limit) */
  writesUsed?: { grant: string; method: string; url: string; at: string }[];
  /** test-environment inspections: requests that may have changed data (for the developer's clean-up) */
  sideEffects?: { method: string; url: string; at: string }[];
  /** state management: resets performed, failures, and whether the final clean-up was verified */
  state?: { resets: number; failures: string[]; cleanupVerified: boolean | null; reauthentications?: number; unknownWrites?: string[] };
}

export interface Finding {
  id: string; title: string; severity: Severity; status: Result;
  requirementIds: string[]; caseId?: string;
  expected: string; observed: string; where: string; evidence: string[];
  category: 'functional' | 'website' | 'accessibility' | 'security_observation' | 'access';
  /** how to see it again, in plain steps */
  steps?: string[];
  /** what the developer should do, phrased as a recommendation */
  remediation?: string;
  /** Mongolian wording of the generated texts (requirement statements written by the buyer are never translated) */
  mn?: { title: string; expected: string; observed: string; steps?: string[]; remediation?: string };
  confidence: 'deterministic' | 'ai_assisted';
  /** AI-assisted pilot: a person's latest decision on this finding (applied when the report is shown, never stored in it) */
  review?: ItemReview;
  /** the scanner rule behind a generic check (e.g. axe "color-contrast"); groups duplicates, shown under Advanced */
  rule?: string;
  /** raw diagnostic wording for developers (Advanced details), never the primary title */
  technical?: string;
  /** why this severity, in plain words (e.g. an automated rule's own impact, not tied to any buyer requirement) */
  severityReason?: { en: string; mn: string };
  /** customer-facing state of a failure; `status` stays the immutable machine verdict (absent on older reports = confirmed) */
  state?: FindingState;
  /** the evidence review doubted this deterministic failure: it stands as recorded and a person decides */
  dispute?: Dispute;
}

/** The customer-facing state of a failure, kept apart from the machine verdict (directive 2026-12-14 §2). Only "confirmed"
 *  counts as a failure; "under_review" and "needs_evidence" wait for a person; "rejected" never becomes a pass. */
export type FindingState = 'confirmed' | 'under_review' | 'rejected' | 'needs_evidence' | 'not_verified';
/** A model's evidence review disagreed with a failure the deterministic verifier recorded (strong evidence). */
export interface Dispute { caseId: string; verdict: string; reason: string; why: string }

/** A reviewer's decision on one AI-assisted finding or requirement. Only "confirmed" with evidence turns an observation into a
 *  verified result; "rejected" withdraws it; anything else leaves it as an observation. */
export type ReviewDecision = 'confirmed' | 'rejected' | 'needs_evidence';
export interface ItemReview { decision: ReviewDecision; reason: string; at: string; evidence: string[];
  /** false when the reviewer belongs to the inspected workspace (the founder reviewing their own product is not independent) */
  independent: boolean }

export interface RequirementResult { requirementId: string; status: Result; caseIds: string[]; reason: string;
  /** per obligation: whether a passing check showed it, and why (only for compiled requirements) */
  obligations?: { id: string; text: string; mandatory: boolean; covered: boolean; by?: string; why: string; expected?: string }[] }

// ── source review (read-only, nothing is executed) ──
export type SourceCheck = 'build' | 'env_template' | 'deploy_docs' | 'completeness' | 'tests' | 'secrets' | 'lockfile' | 'env_files' | 'readme' | 'deployed';
export interface SourceRepoObservation {
  repo: string; sha: string; files: number; truncated: boolean; error?: string; limitNote?: string;
  manifests: { path: string; kind: string; dependencies: number; installScripts: string[] }[];
  lockfiles: string[]; testFiles: number; readme: boolean; envFiles: string[]; ciFiles: string[];
  /** secret-like values: location and kind only, never the value */
  secrets: { path: string; line: number; kind: string }[];
  scannedFiles: number; scannedBytes: number;
  /** delivery-completeness observations with file and line (phase 1.6): not defects until a person decides */
  markers?: { path: string; line: number; kind: 'todo' | 'placeholder' | 'mock_data' | 'empty_catch' | 'hardcoded_value'; text: string }[];
  /** project structure: build configuration, environment template, deployment notes, test suites */
  structure?: { buildFiles: string[]; envTemplate: string | null; deployDocs: string | null; testDirs: string[] };
}
export interface SourceObservation { repos: SourceRepoObservation[]; deployed: { state: 'declared' | 'unverified'; commit?: string } }

// ── API inspection (read-only) ──
/** The subset of JSON Schema the verifier checks: types, required properties, nested objects and arrays, enums. */
export interface JsonSchema { type?: string | string[]; properties?: Record<string, JsonSchema>; required?: string[]; items?: JsonSchema; enum?: unknown[]; nullable?: boolean }
export interface ApiOperation {
  method: string; path: string; operationId?: string; summary?: string; secured: boolean;
  params: { name: string; in: 'path' | 'query'; required: boolean; example?: string }[];
  responses: { status: string; jsonSchema?: JsonSchema }[];
}
/** An OpenAPI description after parsing in the isolated parser: operations with resolved local schemas. */
export interface ApiSpec {
  title: string; version: string; servers: string[]; operations: ApiOperation[]; truncated: boolean;
  /** what was read; older stored specs have none of the fields below */
  format?: 'openapi3' | 'swagger2' | 'postman2';
  /** authentication schemes named in the description (types only, never values) */
  authTypes?: string[];
  /** what the import left out on purpose, shown in the preview */
  ignored?: { scripts: number; credentials: number; externalRefs: number; unresolvedRefs: number; unresolvedVariables: string[] };
}
/** One read-only API request with its documented expectation. */
/** A business assertion on one value of an API response (phase 1.6). The expected value comes from the linked requirement's
 *  own words or from a declared test fact; never from an observed response. */
export interface ApiExpectation { id: string; checkId: string; requirementId: string; path: string; op: 'equals' | 'not_equals' | 'number_equals' | 'between' | 'contains' | 'not_contains' | 'present' | 'absent' | 'count' | 'every_equals' | 'date_equals'; expected?: string; min?: string; max?: string; tz?: string; source: 'requirement' | 'test_fact'; sourceText: string }
export interface ApiCheck { id: string; requirementIds: string[]; method: 'GET'; path: string; auth: 'with' | 'without'; expectStatus: number[]; schema?: JsonSchema; needsCredential?: boolean }
export interface ApiObservation { checkId: string; attempt: number; status: number | null; contentType: string; schemaErrors: string[]; ms: number; error?: string; values?: Record<string, { values: unknown[] }> }

/** A requirements document after parsing in the isolated parser (no network): text blocks with their location. */
export interface ParsedDocument {
  sha256: string; filename: string; kind: 'pdf' | 'docx' | 'text'; pages: number | null; truncated: boolean;
  blocks: { text: string; page?: number; section?: string }[];
}
export type Access = 'public' | 'test_account' | 'api_credentials' | 'repository' | 'none';
/** One requirement found in a buyer document. The excerpt is verbatim (checked by code); everything else is a proposal
 *  the buyer approves or edits. Acceptance criteria are suggestions and are never attributed to the document. */
/** One sentence or table row of a requirements document and the class it ended in (phase 1.6: nothing is skipped silently). */
export interface AccountedSegment { text: string; kind: 'requirement' | 'potential' | 'ambiguous' | 'definition' | 'context' | 'excluded' | 'unreadable'; reason: string; location: { page?: number; section?: string } }
export interface ExtractedRequirement {
  id: string;                                   // stable: hash of document digest + normalised excerpt
  excerpt: string;
  location: { page?: number; section?: string };
  interpretation: string;
  importance: Importance;
  method: 'browser' | 'api' | 'source' | 'manual';
  access: Access;
  acceptance: string[];
  extractor: 'ai' | 'rule'; model?: string;
  /** a sentence offered for confirmation (phase 1.6): behaviour without "must", or a vague quality; never pre-selected */
  candidate?: 'potential' | 'ambiguous';
  /** what the sentence contains: negative, condition, exception, money, percent, date, calculation, cross_reference */
  flags?: string[];
  /** defined terms and referenced sections it depends on (a change requires re-approval of its checks) */
  dependsOn?: string[];
}

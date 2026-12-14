// Bounded inspection agent. An explicit state machine, not one prompt: discovery -> business model -> planning ->
// policy check -> execution -> investigation -> verification -> report. Models only propose (typed cases in the closed
// step vocabulary); the policy validates every proposal against the plan and the grant; the executor observes; the
// deterministic verifier decides. A model can never add permissions, change scope, mark a result verified or touch
// billing. Every model call goes through the budgeted gateway; loops are bounded by calls, rounds, cases and time.
// The trajectory keeps short decision summaries and evidence references — not hidden reasoning.
import { createHash } from 'node:crypto';
import { todayIn, actedRecord, circularExpectations, failureLinks, finalizeObligations, isolateCases, wordFreeChecks, linkPlausible, oracleValues, orderCases, showsValue, validatePlan, verify, type Dispute, type InspectionPlan, type IsolationChange, type WordFreeAddition, type Obligation, type Observations, type OracleValue, type Requirement, type ScopeGrant, type TestCase, type Verified, type PageObservation, type SignInObservation } from '@tengvori/core';
import { PROMPT_DIGESTS, compileRequirements, parseJsonObject, proposeCases, untrusted, UNTRUSTED_RULES, type AiGateway, type CompileQuestion, type SiteInventory } from '@tengvori/ai';

export type AgentState = 'intake' | 'authorization' | 'discovery' | 'business_model' | 'world_model' | 'compilation' | 'missing_information' | 'planning' | 'approval' | 'execution' | 'investigation' | 'verification' | 'report' | 'cleanup' | 'completion'
  | 'paused' | 'canceled' | 'blocked' | 'budget_exhausted' | 'failed';
export interface TrajectoryEvent { seq: number; at: string; state: AgentState; summary: string; modelCalls?: number; costMicros?: number; proposed?: number; rejected?: { reason: string; item: string }[]; unchecked?: { id: string; why: string }[]; executedCases?: string[]; circular?: string[]; reviews?: ReviewRecord[]; isolation?: IsolationChange[]; wordFree?: WordFreeAddition[] }
export interface BusinessModel {
  domain: string; summary: string; actors: string[]; entities: string[];
  journeys: { name: string; pages: string[] }[]; invariants: string[];
  questions: string[]; confidence: 'low' | 'medium' | 'high';
  /** always true: this is an AI hypothesis, never a requirement */
  hypothesis: true;
}
export interface AgentLimits { maxModelCalls: number; maxCases: number; investigationRounds: number; maxWallMs: number; maxReviews: number }
export const DEFAULT_LIMITS: AgentLimits = { maxModelCalls: 10, maxCases: 30, investigationRounds: 1, maxWallMs: 10 * 60_000, maxReviews: 6 };

/** What the agent knows about the software: observed facts first, model hypotheses labelled as such. Templates and the
 *  business model are starting knowledge, never proof that a feature exists. No hidden reasoning is stored. */
export interface WorldModel {
  roles: { role: string; signedIn: boolean; detail: string }[];
  pages: { path: string; role: string; title: string }[];
  /** forms and buttons seen on pages: what a person can do, where, as whom */
  actions: { path: string; role: string; control: string; kind: 'form' | 'button'; fields: string[]; source: 'observed' }[];
  /** headings and status texts seen: things the software shows */
  outcomes: { path: string; role: string; text: string; source: 'observed' }[];
  entities: { name: string; source: 'observed' | 'hypothesis' }[];
  hypotheses: string[];
  limitations: string[];
  questions: string[];
}
export function buildWorldModel(pages: PageObservation[], signIns: SignInObservation[], business: BusinessModel | null, notVisited: string[] = []): WorldModel {
  const seen = new Set<string>(); const wm: WorldModel = { roles: signIns.map((s) => ({ role: s.role, signedIn: s.outcome === 'signed_in', detail: s.outcome })), pages: [], actions: [], outcomes: [], entities: [], hypotheses: [], limitations: [], questions: [] };
  for (const p of pages) {
    const path = new URL(p.url).pathname, role = p.role ?? 'visitor', k = `${role} ${path}`;
    if (seen.has(k)) continue; seen.add(k);
    wm.pages.push({ path, role, title: p.title.slice(0, 80) });
    const cs = p.controls ?? [];
    const forms = new Map<string, { fields: string[]; buttons: string[] }>();
    for (const c of cs) if (c.form) { const f = forms.get(c.form) ?? { fields: [], buttons: [] }; if (c.role === 'button') f.buttons.push(c.name); else if (c.label) f.fields.push(c.label); forms.set(c.form, f); }
    for (const [, f] of forms) for (const b of f.buttons.slice(0, 12)) wm.actions.push({ path, role, control: b, kind: f.fields.length ? 'form' : 'button', fields: f.fields.slice(0, 8), source: 'observed' });
    for (const c of cs) if (c.role === 'button' && !c.form) wm.actions.push({ path, role, control: c.name, kind: 'button', fields: [], source: 'observed' });
    for (const c of cs) if (['heading', 'status', 'alert'].includes(c.role) && c.name) wm.outcomes.push({ path, role, text: c.name.slice(0, 80), source: 'observed' });
  }
  for (const h of new Set(wm.outcomes.filter((o) => o.path !== '/').map((o) => o.text))) if (wm.entities.length < 20) wm.entities.push({ name: h, source: 'observed' });
  for (const e of business?.entities ?? []) wm.entities.push({ name: e, source: 'hypothesis' });
  wm.hypotheses = [...(business?.invariants ?? [])];
  wm.questions = [...(business?.questions ?? [])];
  for (const s of signIns) if (s.outcome !== 'signed_in') wm.limitations.push(`the ${s.role} test account could not be used (${s.outcome})`);
  if (notVisited.length) wm.limitations.push(`${notVisited.length} page(s) were not visited within the page budget`);
  wm.actions = wm.actions.slice(0, 80); wm.outcomes = wm.outcomes.slice(0, 80);
  return wm;
}
export type RunFn = (plan: InspectionPlan, label: string) => Promise<Observations>;
export interface AgentDeps {
  /** null = no AI (no consent, AI off or no credits): the agent stops after discovery and reports honestly */
  gateway: AiGateway | null;
  models: { understand: string; plan: string; investigate: string };
  orgId: string; jobId: string | null;
  run: RunFn;
  shouldStop?: () => boolean;
  today?: string;
}
export interface AgentInput { grant: ScopeGrant; plan: InspectionPlan; roles: string[]; limits?: Partial<AgentLimits> }
export interface AgentResult {
  state: AgentState; plan: InspectionPlan; revisions: InspectionPlan[]; observations: Observations; verified: Verified;
  business: BusinessModel | null; trajectory: TrajectoryEvent[]; modelCalls: number; costMicros: number;
  world?: WorldModel; questions?: CompileQuestion[];
  /** machine-readable evidence-review decisions: what the model said, why, on which evidence, and what code made of it */
  reviews?: ReviewRecord[];
  /** failures the evidence review disputed against strong deterministic evidence: the machine verdict stays FAIL and the
   *  report shows them under review until a person decides (directive 2026-12-14 §2) */
  disputes?: Dispute[];
}
export interface ReviewRecord { caseId: string; verdict: 'defect' | 'test_problem' | 'unclear' | 'unreadable'; reason: string; evidence: string[]; why: string;
  /** a failed assertion with deterministic evidence against a mandatory obligation (core failureLinks) */
  strong: boolean; outcome: 'kept' | 'withdrawn' | 'disputed' }
const REVIEW_REASONS = new Set(['contradicts_requirement', 'beyond_requirement', 'wrong_text_or_locator', 'unrelated_detail', 'state_or_setup', 'insufficient_evidence', 'other']);

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const strs = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);

/** Site inventory for planning: page paths, titles, controls and a short readable text per page (all untrusted). */
export function buildInventory(pages: PageObservation[], roles: string[], syntheticValues: Record<string, string>): SiteInventory & { texts: Record<string, string> } {
  const seen = new Map<string, PageObservation>();
  for (const p of pages) { const k = `${p.role ?? 'visitor'} ${new URL(p.url).pathname}`; if (!seen.has(k)) seen.set(k, p); }
  const list = [...seen.values()].slice(0, 40);
  return {
    pages: list.map((p) => ({ path: new URL(p.url).pathname + (p.role ? ` (as ${p.role})` : ''), title: p.title.slice(0, 80), controls: (p.controls ?? []).slice(0, 50).map((c) => ({ role: c.role, name: c.name, ...(c.testId ? { testId: c.testId } : {}) })) })),
    roles, syntheticValues: Object.entries(syntheticValues).map(([k, v]) => `${k} = ${JSON.stringify(v)}`),   // synthetic test data, safe to show
    texts: Object.fromEntries(list.map((p) => [new URL(p.url).pathname + (p.role ? ` (as ${p.role})` : ''), (p.visibleText ?? '').slice(0, 700)])),
  };
}

const UNDERSTAND_SYSTEM = `You study a website that a business paid a developer to build and describe what the business does, from the observed pages only.
${UNTRUSTED_RULES}
Answer with one JSON object only: {"domain":"short label","summary":"one sentence","actors":["..."],"entities":["..."],"journeys":[{"name":"...","pages":["/path"]}],"invariants":["business rules a customer would expect, e.g. totals add up"],"questions":["at most 3 plain questions for the buyer, only if the answer changes what to check"],"confidence":"low|medium|high"}
Do not invent pages. This is a hypothesis for planning; it never becomes a requirement.`;

const EXPLORE_SYSTEM = `Some requirements could not be checked because the page or control they need only appears after an action (for example a confirmation after booking, a cancel button on an appointment, a cart after adding an item). Propose at most 3 short exploration paths that reach that state, using only the closed step vocabulary and controls that appear in the site inventory, and end each path with a capture step. Exploration only looks; it decides nothing.
steps: {"op":"navigate","path":"/same-origin/path"} | {"op":"click","target":L} | {"op":"fill","target":L,"value":{"synthetic":"<the name of one listed synthetic test value>"}} | {"op":"select","target":L,"option":"..."} | {"op":"waitFor","target":L} | {"op":"capture","label":"..."}
L: {"role":"...","name":"exact accessible name"} | {"label":"field label"} | {"text":"visible text"}
${UNTRUSTED_RULES}
Never pay, delete, send messages, invite people or change permissions or plans.
Answer with one JSON object only: {"paths":[{"requirementIds":["..."],"role":"<optional test role>","steps":[...]}]}`;

const INVESTIGATE_SYSTEM = `A browser test case could not be completed. Propose ONE corrected case for the same requirement using only controls that appear in the page inventory.
Keep exactly the same assertions in meaning (you may only change locators and steps that reach the same screen). Never weaken or remove an assertion.
${UNTRUSTED_RULES}
Answer with one JSON object only: {"cases":[{"id":"...","requirementIds":["..."],"title":"...","role":"<optional>","steps":[...],"assertions":[...]}]} or {"cases":[]} if no correction is possible.`;

export async function inspect(input: AgentInput, deps: AgentDeps): Promise<AgentResult> {
  const lim = { ...DEFAULT_LIMITS, ...input.limits };
  const t0 = Date.now(); const trajectory: TrajectoryEvent[] = []; let seq = 0; let modelCalls = 0, costMicros = 0;
  const note = (state: AgentState, summary: string, extra: Partial<TrajectoryEvent> = {}) => { trajectory.push({ seq: ++seq, at: new Date().toISOString(), state, summary, ...extra }); };
  // deterministic preparation of proposed cases: requirement isolation (core isolation.ts) takes out an assertion that
  // shows only another requirement's expected value; wording-free checks (core wordfree.ts) check a promised
  // confirmation as the application's own answer and an assumed row wording as a changed row
  const prepared = (p: InspectionPlan, cs: TestCase[]): TestCase[] => {
    const iso = isolateCases({ ...p, cases: cs });
    if (iso.changes.length) note('planning', `requirement isolation: ${iso.changes.reduce((n, x) => n + x.removedAssertions.length, 0)} assertion(s) showing another requirement's expected value removed from ${iso.changes.length} case(s)`, { isolation: iso.changes });
    const all = [...p.cases, ...iso.plan.cases];
    const wf = wordFreeChecks({ ...p, cases: all }, input.grant);
    if (wf.added.length) note('planning', `wording-free checks: ${wf.added.length} case(s) added (${wf.added.map((x) => `${x.caseId} from ${x.from}, ${x.kind}`).join('; ')})`, { wordFree: wf.added });
    return [...iso.plan.cases, ...wf.plan.cases.slice(all.length)];
  };
  const timeLeft = () => Date.now() - t0 < lim.maxWallMs;
  const revisions: InspectionPlan[] = [];
  const stop = (): AgentState | null => (deps.shouldStop?.() ? 'canceled' : !timeLeft() ? 'budget_exhausted' : null);

  // intake + authorization: the plan must already satisfy the grant (the policy, not the model, decides)
  note('intake', `${input.plan.requirements.length} requirement(s), ${input.roles.length} test role(s)`);
  validatePlan(input.plan, input.grant);
  note('authorization', `scope ${input.grant.origins.join(', ')} · ${input.grant.actionClass} · expires ${input.grant.expiresAt}`);

  // discovery: the standard website check, signed in per role when access is provided
  const discovery = await deps.run({ ...input.plan, cases: [] }, 'discovery');
  note('discovery', `${new Set(discovery.pages.map((p) => p.url)).size} page(s), ${(discovery.signIns ?? []).filter((s) => s.outcome === 'signed_in').length} sign-in(s)`, {});
  const inventory = buildInventory(discovery.pages, (discovery.signIns ?? []).filter((s) => s.outcome === 'signed_in').map((s) => s.role), input.plan.syntheticValues);
  let world: WorldModel | undefined; let questions: CompileQuestion[] = [];
  const finish = (state: AgentState, plan: InspectionPlan, obs: Observations, business: BusinessModel | null): AgentResult => {
    const v = verify(plan, obs);
    note('verification', `${v.requirements.filter((r) => r.status === 'PASS').length} verified, ${v.requirements.filter((r) => r.status === 'FAIL').length} failed, ${v.requirements.filter((r) => r.status !== 'PASS' && r.status !== 'FAIL').length} not verified`);
    note('report', 'report composed from verified results only');
    note(state === 'completion' ? 'completion' : state, state === 'completion' ? 'done' : `stopped: ${state}`);
    return { state, plan, revisions, observations: obs, verified: v, business, trajectory, modelCalls, costMicros, ...(world ? { world } : {}), ...(questions.length ? { questions } : {}) };
  };
  if (!deps.gateway) { note('missing_information', 'AI is not available for this workspace (consent, switch or credit); requirements stay not verified unless a standard check decides them'); return finish('completion', input.plan, discovery, null); }
  const s0 = stop(); if (s0) return finish(s0, input.plan, discovery, null);

  const pd: PlannerDeps = { gateway: deps.gateway, models: deps.models, orgId: deps.orgId, jobId: deps.jobId, ...(deps.today ? { today: deps.today } : {}) };
  const call = async (purpose: 'propose_cases' | 'review_failure', model: string, system: string, user: string, maxTokens: number) => {
    if (modelCalls >= lim.maxModelCalls) throw new Error('model call limit reached');
    modelCalls++; const r = await deps.gateway!.call({ orgId: deps.orgId, jobId: deps.jobId, purpose, model, system, user, maxTokens }); costMicros += r.costMicros; return r.text;
  };

  // business model (AI hypothesis)
  let business: BusinessModel | null = null;
  if (modelCalls < lim.maxModelCalls) {
    const u = await understandSite(pd, inventory); modelCalls += u.calls ?? 1; costMicros += u.costMicros; business = u.business;
    note('business_model', business ? `${business.domain || 'unknown'} (${business.confidence} confidence): ${business.summary}` : `no business model: ${u.error}`, { modelCalls: 1 });
    if (business?.questions.length) note('missing_information', `questions for the buyer: ${business.questions.join(' | ')}`);
  }
  world = buildWorldModel(discovery.pages, discovery.signIns ?? [], business, discovery.notVisited);
  note('world_model', `${world.pages.length} page(s), ${world.actions.length} observed action(s), ${world.outcomes.length} observed outcome(s), ${world.entities.filter((e) => e.source === 'hypothesis').length} hypothesis entities${world.limitations.length ? `; limits: ${world.limitations.join('; ')}` : ''}`);

  // requirement compiler: a model proposes obligations; core keeps only what is quoted from the requirement, adds what the
  // proposal left out (coverage review, keyword floor) and computes expected values independently (oracle)
  let base = input.plan;
  // today in the plan's time zone (calendar days of the business, not of the server)
  const today = deps.today ?? todayIn(input.plan.timezone ?? 'UTC');
  const browserReqs = input.plan.requirements.filter((q) => q.method === 'browser');
  if (browserReqs.length && !input.plan.obligations?.length) {
    let proposals: Record<string, { obligations: Partial<Obligation>[] }> = {};
    if (modelCalls + 2 <= lim.maxModelCalls && !stop()) {
      modelCalls++;
      const r = await compileRequirements({ gateway: deps.gateway, orgId: deps.orgId, jobId: deps.jobId, model: deps.models.plan }, browserReqs.map((q) => ({ id: q.id, statement: q.statement })), input.plan.fixtureFacts ?? {}, input.plan.syntheticValues, today);
      costMicros += r.costMicros; proposals = r.proposals; questions = r.questions;
      if (r.error) note('compilation', `model decomposition unreadable (${r.error}); rule decomposition used`, { modelCalls: 1 });
    }
    const obligations: Obligation[] = []; const dropped: string[] = [];
    for (const q of browserReqs) { const f = finalizeObligations(q, proposals[q.id]?.obligations ?? []); obligations.push(...f.obligations); dropped.push(...f.dropped.map((d) => `${q.id}: ${d.why} ("${d.span.slice(0, 60)}")`)); }
    const vals = oracleValues({ ...input.plan, obligations, oracleDate: input.plan.oracleDate ?? today });
    const oracleErrors: string[] = [];
    for (const o of obligations) { const v = vals.get(o.id); if (v && 'error' in v) { oracleErrors.push(`${o.id}: ${v.error}`); delete o.oracle; } }
    base = { ...input.plan, obligations, oracleDate: input.plan.oracleDate ?? today };
    note('compilation', `${obligations.length} obligation(s) from ${browserReqs.length} requirement(s) (${obligations.filter((o) => o.origin === 'ai').length} proposed and grounded, ${obligations.filter((o) => o.origin === 'rule').length} by rule, ${obligations.filter((o) => o.origin === 'coverage_review').length} added by the coverage review), ${[...vals.values()].filter((v) => !('error' in v)).length} expected value(s) computed independently${dropped.length ? `; dropped: ${dropped.join('; ')}` : ''}${oracleErrors.length ? `; no independent value: ${oracleErrors.join('; ')}` : ''}`, { modelCalls: Object.keys(proposals).length ? 1 : 0 });
    if (questions.length) note('missing_information', `clarifying question(s) for the buyer: ${questions.map((q) => `${q.requirementId}: ${q.question}`).join(' | ')}`);
  }
  const expected = oracleValues(base);
  const expectedOf = (o: Obligation) => { const v = expected.get(o.id); return v && !('error' in v) ? v : undefined; };

  // planning: typed cases for the requirements a browser can decide
  let plan = base;
  let unchecked: { id: string; why: string }[] = [];
  if (input.plan.requirements.some((q) => q.method === 'browser')) {
    const s1 = stop(); if (s1) return finish(s1, plan, discovery, business);
    if (modelCalls >= lim.maxModelCalls) note('planning', 'no plan: model call limit reached');
    else {
      modelCalls++;
      const r = await planChecks(pd, inventory, business, input.plan.requirements, input.grant, base, world);
      costMicros += r.costMicros;
      if (r.error) note('planning', `no plan: ${r.error}`);
      else {
        r.cases = prepared({ ...base, cases: [] }, r.cases);
        // A value copied from the page under test is a circular expectation: asserting it only proves the page still
        // says what exploration read. Such a case keeps running, but its outcome needs the buyer's confirmation.
        const circular: string[] = [];
        for (const c of r.cases) {
          const stmt = c.requirementIds.map((id) => input.plan.requirements.find((q) => q.id === id)?.statement ?? '').join(' ');
          const paths = c.steps.filter((st): st is Extract<typeof st, { op: 'navigate' }> => st.op === 'navigate').map((st) => st.path);
          const pageText = (paths.length ? paths : Object.keys(inventory.texts)).map((pth) => inventory.texts[pth] ?? '').join('\n');
          // a literal equal to an independently computed expected value is the oracle speaking, not the page
          const values = (base.obligations ?? []).filter((o) => c.requirementIds.includes(o.requirementId)).map(expectedOf).filter((v): v is OracleValue => !!v);
          const copied = circularExpectations(c, stmt, pageText).filter((t) => !values.some((v) => showsValue(t, v)));
          if (!copied.length) continue;
          const why = `the expected value ${copied.map((x) => `"${x}"`).join(', ')} was read from the page being judged, not from the requirement`;
          c.assumption = c.assumption ? `${c.assumption}; ${why}` : why;
          circular.push(`${c.id}: ${why}`);
        }
        if (circular.length) note('planning', `circular expectation(s) found: ${circular.length}`, { circular });
        // Run order (state manager): explicit dependencies, then read-only cases before cases that change data. With an
        // approved reset each case starts from the seeded data anyway; without one, the verifier treats a case whose
        // records an earlier case changed as unconfirmed.
        const fit = fitSteps(orderCases(r.cases).slice(0, lim.maxCases), input.grant.maxSteps);
        if (fit.dropped.length) note('planning', `step budget: ${fit.dropped.length} case(s) left out (${fit.dropped.map((c) => c.id).join(', ')}); their requirements stay unchecked`);
        plan = { ...base, revision: base.revision + 1, cases: fit.kept };
        revisions.push(plan);
        note('planning', `${r.cases.length} case(s) proposed and accepted by policy, ${r.rejected.length} rejected`, { modelCalls: 1, proposed: r.cases.length + r.rejected.length, rejected: r.rejected, ...(r.unchecked?.length ? { unchecked: r.unchecked } : {}) });
        unchecked = (r.unchecked ?? []).filter((u) => input.plan.requirements.some((q) => q.id === u.id && q.method === 'browser'));
        // obligations no proposed case can show (even if every check passed) are reached for in the adaptation round
        const gaps = uncoveredObligations(plan, expectedOf);
        for (const g of gaps) if (!unchecked.some((u) => u.id === g.requirementId)) unchecked.push({ id: g.requirementId, why: `no case shows obligation ${g.id} "${g.text}"${g.expected ? ` (expected ${g.expected})` : ''}` });
        if (gaps.length) note('planning', `${gaps.length} obligation(s) no case can show yet: ${gaps.map((g) => g.id).join(', ')}`);
        // a requirement whose only cases rely on an assumed outcome also needs the real success signal: explore it too
        // an outcome the requirement states, but whose place or wording in the application is unknown, is explored even when
        // other cases cover the requirement (it is not a question for the buyer); an unclear meaning is explored only when
        // nothing else covers the requirement, and stays the buyer's question
        for (const c of r.cases) if (c.assumption) for (const id of c.requirementIds) if (!unchecked.some((u) => u.id === id) && (c.assumptionKind === 'discoverability' || !r.cases.some((x) => !x.assumption && x.requirementIds.includes(id))))
          unchecked.push({ id, why: c.assumptionKind === 'discoverability' ? `the requirement states the outcome, but where or in which words the application shows it is not known yet (${c.assumption.slice(0, 160)})` : `the expected outcome is not known yet (${c.assumption.slice(0, 160)})` });
      }
    }
  }

  // adaptation: requirements whose pages only appear after an action (a booking's cancel button, a cart after adding)
  // get one exploration round: safe steps that end in a capture, run in the same scope, then a new plan for them
  if (unchecked.length && modelCalls + 2 <= lim.maxModelCalls && !stop()) {
    try {
      const stmt = (id: string) => input.plan.requirements.find((q) => q.id === id)?.statement ?? id;
      const text = await call('propose_cases', deps.models.plan, EXPLORE_SYSTEM, `Requirements the plan could not reach yet:\n${unchecked.map((u) => `${u.id}: ${stmt(u.id)} (why: ${u.why})`).join('\n')}\n\nTest roles: ${inventory.roles.join(', ') || 'none'}\nSynthetic test values: ${inventory.syntheticValues.join(', ') || 'none'}\n\n${untrusted('site inventory', JSON.stringify(inventory.pages).slice(0, 30_000))}`, 2500);
      const j = parseJsonObject(text);
      const explores: TestCase[] = []; const rejected: { reason: string; item: string }[] = [];
      for (const [i, raw] of (Array.isArray(j.paths) ? j.paths : []).slice(0, 3).entries()) {
        const p = raw as { requirementIds?: unknown; role?: unknown; steps?: unknown };
        const steps = Array.isArray(p.steps) ? p.steps as TestCase['steps'] : [];
        const ex: TestCase = { id: `EX${i + 1}`, requirementIds: (Array.isArray(p.requirementIds) ? p.requirementIds : []).filter((x): x is string => typeof x === 'string' && unchecked.some((u) => u.id === x)),
          title: `exploration ${i + 1}`, ...(typeof p.role === 'string' && p.role ? { role: p.role.slice(0, 40) } : {}), explore: true,
          steps: steps.some((s) => s.op === 'capture') ? steps : [...steps, { op: 'capture', label: 'after exploration' }], assertions: [{ kind: 'httpOk' }] };
        try { validatePlan({ ...plan, cases: [ex] }, input.grant); explores.push(ex); } catch (e) { rejected.push({ reason: (e as Error).message.slice(0, 160), item: ex.id }); }
      }
      if (explores.length) {
        const ran = await deps.run({ ...plan, cases: explores, websiteCheck: { ...plan.websiteCheck, enabled: false } }, 'exploration');
        // what appeared after the actions becomes part of the inventory (labelled, so the plan knows how it was reached)
        const found = ran.cases.flatMap((o) => (o.captures ?? []).filter((x) => x.path).map((x) => ({ page: { path: `${x.path} (after ${explores.find((e) => e.id === o.caseId)?.title}: ${x.label})`, title: x.label, controls: x.controls ?? [] }, text: x.text, steps: explores.find((e) => e.id === o.caseId)!.steps })));
        note('investigation', `exploration: ${explores.length} path(s) run, ${found.length} new page state(s) seen, ${rejected.length} refused`, { modelCalls: 1, rejected });
        if (found.length && modelCalls < lim.maxModelCalls) {
          const reached: Inventory = { ...inventory, pages: [...inventory.pages, ...found.map((f) => f.page)], texts: { ...inventory.texts, ...Object.fromEntries(found.map((f) => [f.page.path, `${f.text.slice(0, 700)}\n(reached by: ${JSON.stringify(f.steps).slice(0, 600)})`])) } };
          modelCalls++;
          const r2 = await planChecks(pd, reached, business, input.plan.requirements.filter((q) => unchecked.some((u) => u.id === q.id)), input.grant, base, world, unchecked);
          costMicros += r2.costMicros;
          if (!r2.error && r2.cases.length) {
            const ids = nextCaseIds(plan.cases, r2.cases.length);
            const extra = prepared({ ...base, cases: plan.cases }, r2.cases.map((c, k) => ({ ...c, id: ids[k]! })));
            // a case built on what was actually observed replaces an earlier assumption-based case for the same requirement
            const grounded = new Set(extra.filter((c) => !c.assumption).flatMap((c) => c.requirementIds));
            const kept = plan.cases.filter((c) => !(c.assumption && c.requirementIds.every((id) => grounded.has(id))));
            const fit = fitSteps(orderCases([...kept, ...extra]).slice(0, lim.maxCases), input.grant.maxSteps);
            if (fit.dropped.length) note('planning', `step budget: ${fit.dropped.length} case(s) left out (${fit.dropped.map((c) => c.id).join(', ')}); their requirements stay unchecked`);
            plan = { ...plan, revision: plan.revision + 1, cases: fit.kept };
            revisions.push(plan);
          }
          note('planning', `after exploration: ${r2.cases.length} more case(s), ${r2.unchecked?.length ?? 0} still not reachable`, { modelCalls: 1, ...(r2.unchecked?.length ? { unchecked: r2.unchecked } : {}) });
        }
      } else note('investigation', `exploration: no safe path proposed (${rejected.length} refused)`, { modelCalls: 1, rejected });
    } catch (e) { note('investigation', `exploration skipped: ${(e as Error).message.slice(0, 120)}`); }
  }
  note('approval', 'executing only cases inside the approved scope and action class (synthetic test environment or read-only)');

  // execution
  if (!plan.cases.length) return finish('completion', plan, discovery, business);
  const s2 = stop(); if (s2) return finish(s2, plan, discovery, business);
  let exec = await deps.run({ ...plan, websiteCheck: { ...plan.websiteCheck, enabled: false } }, 'execution');
  let merged = mergeObs(discovery, exec);
  note('execution', `${plan.cases.length} case(s) executed`, { executedCases: plan.cases.map((c) => c.id) });

  // investigation: cases that could not be completed get one corrected attempt (same assertions)
  for (let round = 0; round < lim.investigationRounds; round++) {
    const v = verify(plan, merged);
    const stuck = v.cases.filter((c) => c.status === 'ERROR' || c.status === 'INCONCLUSIVE').map((c) => plan.cases.find((x) => x.id === c.caseId)!).slice(0, 6);
    if (!stuck.length || modelCalls >= lim.maxModelCalls || stop()) break;
    const fixed: TestCase[] = []; const rejected: { reason: string; item: string }[] = [];
    for (const c of stuck) {
      if (modelCalls >= lim.maxModelCalls) break;
      const steps = merged.steps.filter((s) => s.caseId === c.id && !s.ok).slice(-2).map((s) => ({ step: s.stepIndex, op: s.op, error: s.detail.slice(0, 200), url: s.url }));
      try {
        const text = await call('propose_cases', deps.models.investigate, INVESTIGATE_SYSTEM, `Original case:\n${JSON.stringify(c)}\nWhat went wrong: ${JSON.stringify(steps)}\n\n${untrusted('site inventory', JSON.stringify({ pages: inventory.pages, texts: inventory.texts }).slice(0, 12000))}`, 2500);
        const j = parseJsonObject(text); const cand = (Array.isArray(j.cases) ? j.cases[0] : null) as TestCase | null;
        if (!cand) { rejected.push({ reason: 'no correction proposed', item: c.id }); continue; }
        const next: TestCase = { ...cand, id: `${c.id}r${round + 1}`, requirementIds: c.requirementIds, ...(c.role ? { role: c.role } : {}) };
        if (!sameAssertions(c, next)) { rejected.push({ reason: 'the correction changed or weakened the assertions', item: c.id }); continue; }
        validatePlan({ ...plan, cases: [next] }, input.grant);
        fixed.push(next);
      } catch (e) { rejected.push({ reason: (e as Error).message.slice(0, 160), item: c.id }); }
    }
    note('investigation', `${stuck.length} incomplete case(s); ${fixed.length} corrected, ${rejected.length} not`, { modelCalls: stuck.length, rejected });
    if (!fixed.length) break;
    // the corrected case replaces the original for its requirement; the original stays in the earlier revision
    const replaced = new Set(fixed.map((f) => f.id.replace(/r\d+$/, '')));
    plan = { ...plan, revision: plan.revision + 1, cases: [...plan.cases.filter((c) => !replaced.has(c.id)), ...fixed] };
    revisions.push(plan);
    exec = await deps.run({ ...plan, cases: fixed, websiteCheck: { ...plan.websiteCheck, enabled: false } }, `investigation-${round + 1}`);
    merged = mergeObs(merged, exec);
    note('execution', `${fixed.length} corrected case(s) executed`, { executedCases: fixed.map((c) => c.id) });
  }

  // evidence review: a separate pass challenges each AI-proposed failure against the requirement and what the page
  // showed. It can only withdraw a failure (it becomes unconfirmed); it can never turn anything into a pass or a defect.
  const v = verify(plan, merged);
  // only failures the verifier attributed to a requirement (a failure on another requirement's check decides nothing)
  const failing = v.cases.filter((c) => c.status === 'FAIL' && v.findings.some((f) => f.caseId === c.caseId)).map((c) => plan.cases.find((x) => x.id === c.caseId)!).filter((c) => /^AI/.test(c.id) && !c.assumption);
  const reviews: ReviewRecord[] = [];
  if (failing.length && !stop()) {
    const reviewed: TestCase[] = []; let kept = 0, disputed = 0;
    const values = oracleValues(plan);
    for (const c of failing) {
      if (modelCalls >= lim.maxModelCalls + lim.maxReviews) break;
      const last = merged.cases.filter((o) => o.caseId === c.id).sort((a, b) => b.attempt - a.attempt)[0];
      const judged = v.findings.find((f) => f.caseId === c.id)?.requirementIds ?? c.requirementIds;
      const statements = input.plan.requirements.filter((q) => judged.includes(q.id)).map((q) => q.statement);
      const failedChecks = (last?.assertions ?? []).filter((x) => x.observed === false).map((x) => ({ assertion: c.assertions[x.index], observed: x.detail }));
      // what the reviewer works from: the promises, independently computed values, the record acted on, the action trace,
      // the starting state and every deterministic outcome, with the code's own link judgement for each failed check
      const links = failureLinks(plan, c, (last?.assertions ?? []).filter((x) => x.observed === false).map((x) => x.index), values);
      const strong = links.some((l) => l.strong);
      const context = {
        obligations: (plan.obligations ?? []).filter((o) => c.requirementIds.includes(o.requirementId)).map((o) => { const x = values.get(o.id); return { id: o.id, text: o.text, kind: o.kind, mandatory: o.mandatory, ...(x && !('error' in x) ? { expected: x.canonical, computedFrom: x.derivation } : {}) }; }),
        record: c.requirementIds.flatMap((rid) => (plan.obligations ?? []).filter((o) => o.requirementId === rid).flatMap((o) => actedRecord(c, o))).filter((w, i, a) => a.indexOf(w) === i).slice(0, 8),
        trace: merged.steps.filter((s) => s.caseId === c.id && s.attempt === last?.attempt).map((s) => ({ step: s.stepIndex + 1, op: s.op, ok: s.ok, detail: s.detail.slice(0, 120) })),
        startingState: last?.startState ?? (last?.isolated ? { met: true, detail: 'reset to the seeded test data before this check' } : null),
        outcomes: (last?.assertions ?? []).map((x) => ({ check: c.assertions[x.index], observed: x.observed, detail: x.detail })),
        codeLinks: links.map((l) => ({ check: l.index + 1, obligation: l.obligation, strongEvidence: l.strong, why: l.why })),
      };
      try {
        const user = `Requirement(s): ${JSON.stringify(statements)}\nTest case: ${JSON.stringify({ title: c.title, role: c.role, steps: c.steps, assertions: c.assertions })}\nChecks that did not hold: ${JSON.stringify(failedChecks)}\nInspector facts (computed by code, trusted): ${JSON.stringify(context)}\n\n${untrusted('pages captured along the steps', JSON.stringify(last?.captures ?? []))}\n${untrusted('page text after the steps', last?.pageText ?? '(not recorded)')}`;
        // one retry when the answer is not readable JSON; an unreadable review still leaves the failure unconfirmed
        let j: Record<string, unknown> | null = null;
        for (let attempt = 0; attempt < 2 && !j; attempt++) {
          modelCalls++;
          const r = await deps.gateway!.call({ orgId: deps.orgId, jobId: deps.jobId, purpose: 'review_failure', model: deps.models.investigate, system: REVIEW_SYSTEM, maxTokens: 1200, user });
          costMicros += r.costMicros;
          try { j = parseJsonObject(r.text); } catch (e) { if (attempt === 1) throw e; }
        }
        const verdict = (['defect', 'test_problem', 'unclear'].includes(String(j!.verdict)) ? String(j!.verdict) : 'unclear') as ReviewRecord['verdict'], why = String(j!.why ?? '').slice(0, 240);
        const reason = REVIEW_REASONS.has(String(j!.reason)) ? String(j!.reason) : 'other';
        const evidence = Array.isArray(j!.evidence) ? (j!.evidence as unknown[]).map((x) => String(x).slice(0, 60)).slice(0, 5) : [];
        if (verdict === 'defect') { kept++; reviews.push({ caseId: c.id, verdict, reason, evidence, why, strong, outcome: 'kept' }); continue; }
        // a model's doubt never silently overrides deterministic evidence: the failure stands, and a person adjudicates
        if (strong) { disputed++; reviews.push({ caseId: c.id, verdict, reason, evidence, why, strong, outcome: 'disputed' }); continue; }
        reviews.push({ caseId: c.id, verdict, reason, evidence, why, strong, outcome: 'withdrawn' });
        reviewed.push({ ...c, assumption: `evidence review: ${why || 'the test, not the software, may be wrong'}` });
      } catch (e) {
        if (strong) { disputed++; reviews.push({ caseId: c.id, verdict: 'unreadable', reason: 'other', evidence: [], why: (e as Error).message.slice(0, 80), strong, outcome: 'disputed' }); continue; }
        reviews.push({ caseId: c.id, verdict: 'unreadable', reason: 'other', evidence: [], why: (e as Error).message.slice(0, 80), strong, outcome: 'withdrawn' });
        reviewed.push({ ...c, assumption: `evidence review could not be completed (${(e as Error).message.slice(0, 80)})` });
      }
    }
    if (reviewed.length) {
      const byId = new Map(reviewed.map((c) => [c.id, c]));
      plan = { ...plan, revision: plan.revision + 1, cases: plan.cases.map((c) => byId.get(c.id) ?? c) };
      revisions.push(plan);
    }
    note('verification', `evidence review of ${failing.length} failure(s): ${kept} kept as defects, ${disputed} kept on deterministic evidence the review disputed (a person decides), ${reviewed.length} unconfirmed`, { modelCalls: failing.length, reviews });
  }
  const done = finish('completion', plan, merged, business);
  const disputes: Dispute[] = reviews.filter((r) => r.outcome === 'disputed').map((r) => ({ caseId: r.caseId, verdict: r.verdict, reason: r.reason, why: r.why }));
  return reviews.length ? { ...done, reviews, ...(disputes.length ? { disputes } : {}) } : done;
}

const REVIEW_SYSTEM = `You review one failed browser test for a software buyer. Decide whether the observations show that the SOFTWARE does not meet the requirement, or whether the TEST itself may be wrong (it asserted something the requirement does not say, used a wrong name or text for something the page does show, or checked an unrelated detail).
${UNTRUSTED_RULES}
"Inspector facts" are computed by the inspector's code and are trusted: the requirement's individual promises (obligations), expected values computed independently from the requirement and approved test data, the record the test acted on, the action trace, the starting state, every check's outcome, and the code's own judgement of which promise each failed check speaks to ("strongEvidence" means deterministic evidence). Facts about who is signed in come from the test account's role, not from the page.
Answer "defect" only if the page text and observed results clearly contradict what the requirement itself says. Answer "test_problem" if the requirement is plausibly met or the failing check goes beyond the requirement. Answer "unclear" otherwise.
Answer with one JSON object only: {"verdict":"defect|test_problem|unclear","reason":"contradicts_requirement|beyond_requirement|wrong_text_or_locator|unrelated_detail|state_or_setup|insufficient_evidence|other","evidence":["the capture labels or 'final page' you relied on"],"why":"one short sentence"}`;

export interface PlannerDeps { gateway: AiGateway; models: { understand: string; plan: string }; orgId: string; jobId: string | null; today?: string }
type Inventory = ReturnType<typeof buildInventory>;

/** One model call: what the business appears to do (a hypothesis for planning, never a requirement). */
export async function understandSite(d: PlannerDeps, inv: Inventory): Promise<{ business: BusinessModel | null; costMicros: number; calls?: number; error?: string }> {
  let cost = 0, calls = 0;
  try {
    // one retry when the answer is not readable JSON (structured-output failures show in the trajectory)
    let j: Record<string, unknown> | null = null;
    for (let attempt = 0; attempt < 2 && !j; attempt++) {
      const r = await d.gateway.call({ orgId: d.orgId, jobId: d.jobId, purpose: 'propose_cases', model: d.models.understand, system: UNDERSTAND_SYSTEM + (attempt ? '\nYour previous answer was not valid JSON. Answer with one valid JSON object only.' : ''), maxTokens: 1500,
        user: `Today: ${d.today ?? new Date().toISOString().slice(0, 10)}\nTest roles signed in: ${inv.roles.join(', ') || 'none'}\n\n${untrusted('site inventory', JSON.stringify({ pages: inv.pages, texts: inv.texts }))}` });
      cost += r.costMicros; calls++;
      try { j = parseJsonObject(r.text); } catch (e) { if (attempt === 1) throw e; }
    }
    if (!j) throw new Error('no answer');
    const r = { costMicros: cost };
    const conf = j.confidence === 'high' || j.confidence === 'medium' ? j.confidence : 'low';
    return { costMicros: r.costMicros, calls, business: { domain: str(j.domain, 60), summary: str(j.summary, 300), actors: strs(j.actors, 8, 60), entities: strs(j.entities, 12, 60), invariants: strs(j.invariants, 10, 200), questions: strs(j.questions, 3, 200), confidence: conf,
      journeys: (Array.isArray(j.journeys) ? j.journeys : []).slice(0, 8).map((x) => ({ name: str((x as { name?: unknown }).name, 80), pages: strs((x as { pages?: unknown }).pages, 8, 120).filter((p) => p.startsWith('/')) })).filter((x) => x.name), hypothesis: true } };
  } catch (e) { return { business: null, costMicros: cost, calls, error: `unreadable answer: ${(e as Error).message.slice(0, 140)}` }; }
}

/** Obligations of the plan that no case could show even if every check passed (static check of the proposed links). */
export function uncoveredObligations(plan: InspectionPlan, expectedOf: (o: Obligation) => OracleValue | undefined): (Obligation & { expected?: string })[] {
  return (plan.obligations ?? []).filter((o) => o.mandatory && o.evidence === 'browser').filter((o) => !plan.cases.some((c) => !c.explore && !c.assumption && c.requirementIds.includes(o.requirementId)
    && c.assertions.some((_, i) => linkPlausible(o, c, i, expectedOf(o), plan.syntheticValues, plan.fixtureFacts ?? {}).ok))).map((o) => ({ ...o, ...(expectedOf(o) ? { expected: expectedOf(o)!.canonical } : {}) }));
}

/** The obligations, expected values, test-data facts and state facts the planner works from (plain text, our own data). */
export function planningBrief(base: InspectionPlan, requirementIds: string[], focus: { id: string; why: string }[] = []): string {
  const vals = oracleValues(base);
  const obs = (base.obligations ?? []).filter((o) => requirementIds.includes(o.requirementId));
  const lines = obs.map((o) => { const v = vals.get(o.id); const exp = v && !('error' in v) ? ` — expected value: ${v.canonical} (${v.derivation})` : ''; return `${o.id} [${o.kind}${o.mandatory ? '' : ', optional'}] ${o.text}${exp}`; });
  const facts = Object.entries(base.fixtureFacts ?? {});
  return `${lines.length ? `\nObligations (each mandatory one needs an assertion that shows it; list them in "covers"):\n${lines.join('\n')}` : ''}`
    + `${facts.length ? `\nApproved test-data facts (the seeded starting data): ${facts.map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join('; ')}` : ''}`
    + `\nState: ${base.state ? 'an approved reset restores the seeded test data before each case that follows a change, so every case starts from the facts above' : 'no reset is available: cases share one application state in the order given'}`
    + `${focus.length ? `\nStill missing: ${focus.map((f) => `${f.id} (${f.why})`).join('; ')}` : ''}`;
}

/** One model call: typed cases for the browser-checkable requirements, each validated by the policy. */
export async function planChecks(d: PlannerDeps, inv: Inventory, business: BusinessModel | null, requirements: Requirement[], grant: ScopeGrant, base: InspectionPlan, world?: WorldModel, focus: { id: string; why: string }[] = []): Promise<{ cases: TestCase[]; rejected: { reason: string; item: string }[]; unchecked?: { id: string; why: string }[]; costMicros: number; error?: string }> {
  const planned = requirements.filter((q) => q.method === 'browser');
  const today = d.today ?? new Date().toISOString().slice(0, 10);
  const wm = world ? `\nObserved actions (role, page, control): ${world.actions.slice(0, 40).map((a) => `${a.role} ${a.path} "${a.control}"${a.fields.length ? ` [fields: ${a.fields.join(', ')}]` : ''}`).join('; ')}${world.limitations.length ? `\nKnown limits: ${world.limitations.join('; ')}` : ''}` : '';
  const hints = `${business ? `\nBusiness model (AI hypothesis, may be wrong): ${business.summary}. Rules a customer would expect: ${business.invariants.join('; ')}` : ''}\nToday: ${today}${planningBrief(base, planned.map((q) => q.id), focus)}${wm}\n${untrusted('page text', JSON.stringify(inv.texts).slice(0, 6000))}`;
  try {
    const site: SiteInventory = { pages: inv.pages, roles: inv.roles, syntheticValues: inv.syntheticValues };
    const r = await proposeCases({ gateway: d.gateway, orgId: d.orgId, jobId: d.jobId, model: d.models.plan }, planned.map((q) => ({ id: q.id, statement: q.statement + (q.statementMn ? ` / ${q.statementMn}` : '') })), site, grant, base, hints);
    return { cases: r.cases, rejected: r.rejected, unchecked: r.unchecked, costMicros: r.costMicros };
  } catch (e) { return { cases: [], rejected: [], costMicros: 0, error: (e as Error).message.slice(0, 160) }; }
}

/** Assertions are kept in meaning: same count, same kinds, same texts and paths (locators may differ). */
export function sameAssertions(a: TestCase, b: TestCase): boolean {
  if (!Array.isArray(b.assertions) || b.assertions.length !== a.assertions.length) return false;
  return a.assertions.every((x, i) => { const y = b.assertions[i]!; if (x.kind !== y.kind) return false; if ('row' in x && (!('row' in y) || x.row !== y.row)) return false; if ('text' in x) return 'text' in y && x.text === y.text; if ('equals' in x) return 'equals' in y && x.equals === y.equals; return true; });
}

function mergeObs(a: Observations, b: Observations): Observations {
  const state = a.state || b.state ? { resets: (a.state?.resets ?? 0) + (b.state?.resets ?? 0), failures: [...(a.state?.failures ?? []), ...(b.state?.failures ?? [])], cleanupVerified: b.state?.cleanupVerified ?? a.state?.cleanupVerified ?? null } : undefined;
  return { ...b, ...(state ? { state } : {}), pages: [...a.pages, ...b.pages], notVisited: [...new Set([...a.notVisited, ...b.notVisited])], steps: [...a.steps, ...b.steps], cases: [...a.cases, ...b.cases], evidence: [...a.evidence, ...b.evidence],
    requestCount: a.requestCount + b.requestCount, signIns: [...(a.signIns ?? []), ...(b.signIns ?? [])], startedAt: a.startedAt, stopReason: b.stopReason === 'completed' ? a.stopReason : b.stopReason };
}
export type { Requirement };

/** Keep a plan inside the grant's step budget: grounded cases first, then assumption-based ones, in proposal order.
 *  What does not fit is left out (its requirements stay unchecked) instead of the whole plan being refused. */
export function fitSteps(cases: TestCase[], maxSteps: number): { kept: TestCase[]; dropped: TestCase[] } {
  const order = [...cases.filter((c) => !c.assumption), ...cases.filter((c) => c.assumption)];
  const keep = new Set<TestCase>(); let used = 0;
  for (const c of order) { const n = c.steps.length * (c.repeat?.times ?? 1); if (used + n <= maxSteps) { keep.add(c); used += n; } }
  return { kept: cases.filter((c) => keep.has(c)), dropped: cases.filter((c) => !keep.has(c)) };
}
/** The next free AIn id after every id already in the plan (exploration adds cases after removals). */
export function nextCaseIds(existing: TestCase[], n: number): string[] {
  const max = Math.max(0, ...existing.map((c) => Number(/^AI(\d+)$/.exec(c.id)?.[1] ?? 0)));
  return Array.from({ length: n }, (_, k) => `AI${max + k + 1}`);
}

/** Versions of the agent's own prompts and of the AI tasks it uses (short SHA-256), recorded with every evaluation run. */
export const AGENT_PROMPT_DIGESTS: Record<string, string> = { ...PROMPT_DIGESTS, ...Object.fromEntries(Object.entries({ understand: UNDERSTAND_SYSTEM, explore: EXPLORE_SYSTEM, investigate: INVESTIGATE_SYSTEM, review: REVIEW_SYSTEM })
  .map(([k, v]) => [k, createHash('sha256').update(v).digest('hex').slice(0, 12)])) };

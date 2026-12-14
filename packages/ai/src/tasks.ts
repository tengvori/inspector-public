// The three AI jobs in an inspection. Each one returns proposals that deterministic code checks before anyone sees them:
//   extractRequirements — every excerpt must occur verbatim in the document; locations are computed here, not taken
//                         from the model; acceptance criteria are labelled as suggestions.
//   proposeCases        — every case must pass the closed-vocabulary plan policy for the grant; nothing is repaired.
//   explainFindings     — plain-language wording for existing findings; it can never change a verdict.
import { createHash } from 'node:crypto';
import { validatePlan, PolicyError, type ExtractedRequirement, type Finding, type Importance, type InspectionPlan, type Obligation, type ParsedDocument, type ScopeGrant, type TestCase, type Access } from '@tengvori/core';
import type { AiGateway } from './gateway.js';
import { UNTRUSTED_RULES, normalise, parseJsonObject, untrusted } from './untrusted.js';

export interface TaskCtx { gateway: AiGateway; orgId: string; jobId: string | null; model: string }
export interface Rejected { reason: string; item: string }

const IMPORTANCE = new Set<Importance>(['critical', 'important', 'nice']);
const METHODS = new Set(['browser', 'api', 'source', 'manual']);
const ACCESS = new Set<Access>(['public', 'test_account', 'api_credentials', 'repository', 'none']);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const requirementId = (docSha: string, excerpt: string) => 'R-' + createHash('sha256').update(docSha + '\n' + normalise(excerpt)).digest('hex').slice(0, 6);

/** Where an excerpt occurs (page/section of the first block that contains it, or a pair of adjacent blocks). */
export function locate(doc: ParsedDocument, excerpt: string): { page?: number; section?: string } | null {
  const n = normalise(excerpt); if (n.length < 8) return null;
  const at = (b: ParsedDocument['blocks'][number]) => ({ ...(b.page !== undefined ? { page: b.page } : {}), ...(b.section ? { section: b.section } : {}) });
  for (const b of doc.blocks) if (normalise(b.text).includes(n)) return at(b);
  // an excerpt that runs across a block boundary (e.g. a page break) is attributed to the block where it starts
  for (let i = 0; i + 1 < doc.blocks.length; i++) {
    const a = normalise(doc.blocks[i]!.text), j = normalise(a + ' ' + doc.blocks[i + 1]!.text).indexOf(n);
    if (j >= 0 && j < a.length) return at(doc.blocks[i]!);
  }
  return null;
}

/** Split the document into chunks small enough to stay in the cheap pricing tier. */
export function chunks(doc: ParsedDocument, maxChars = 40_000): string[] {
  const out: string[] = []; let cur = '';
  for (const b of doc.blocks) {
    const line = `${b.page !== undefined ? `[page ${b.page}] ` : ''}${b.section ? `[${b.section}] ` : ''}${b.text}\n`;
    if (cur && cur.length + line.length > maxChars) { out.push(cur); cur = ''; }
    cur += line.length > maxChars ? line.slice(0, maxChars) : line;
  }
  if (cur) out.push(cur);
  return out;
}

const EXTRACT_SYSTEM = `You help a non-technical buyer check software they commissioned. From the buyer's document, list the statements that say what the software must do or how it must behave.
${UNTRUSTED_RULES}
Answer with one JSON object only: {"requirements":[{"excerpt":"...","interpretation":"...","importance":"critical|important|nice","method":"browser|api|source|manual","access":"public|test_account|api_credentials|repository|none","acceptance":["..."]}]}
- excerpt: copy the requirement word for word from the document (at most 400 characters). Never paraphrase it and never combine sentences from different places.
- interpretation: one plain sentence a non-technical person understands.
- importance: critical if the software is unusable without it, important if it is clearly promised, nice otherwise.
- method: browser if it can be seen by using the website or app; api for integrations and data exchange; source for code quality, tests or documentation of the code; manual for anything else (support, training, deadlines, legal terms).
- access: what a checker needs (public pages, a test account, API credentials, the repository, or nothing).
- acceptance: up to 3 short, checkable suggestions for how to confirm it. They are your suggestions, not part of the document.
Do not invent requirements. Skip prices, payment terms and legal clauses unless they describe software behaviour. If there are none, return {"requirements":[]}.`;

/** AI extraction with verbatim-excerpt verification. Items that fail any check are returned in `rejected`. */
export async function extractRequirements(ctx: TaskCtx, doc: ParsedDocument): Promise<{ requirements: ExtractedRequirement[]; rejected: Rejected[]; costMicros: number }> {
  const found = new Map<string, ExtractedRequirement>(); const rejected: Rejected[] = []; let cost = 0;
  const parts = chunks(doc);
  for (const [i, text] of parts.entries()) {
    const r = await ctx.gateway.call({ orgId: ctx.orgId, jobId: ctx.jobId, purpose: 'extract_requirements', model: ctx.model, system: EXTRACT_SYSTEM, user: untrusted(`${doc.filename} part ${i + 1} of ${parts.length}`, text), maxTokens: 4000 });
    cost += r.costMicros;
    let items: unknown[];
    try { const j = parseJsonObject(r.text); items = Array.isArray(j.requirements) ? j.requirements.slice(0, 200) : []; if (!Array.isArray(j.requirements)) rejected.push({ reason: 'answer had no requirements list', item: '' }); }
    catch (e) { rejected.push({ reason: `unreadable answer: ${(e as Error).message}`, item: '' }); continue; }
    for (const raw of items) {
      const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const excerpt = str(o.excerpt, 400), interpretation = str(o.interpretation, 300);
      const importance = str(o.importance, 20) as Importance, method = str(o.method, 20), access = str(o.access, 30) as Access;
      if (!excerpt || !interpretation) { rejected.push({ reason: 'missing excerpt or interpretation', item: excerpt }); continue; }
      if (!IMPORTANCE.has(importance) || !METHODS.has(method) || !ACCESS.has(access)) { rejected.push({ reason: 'unknown importance, method or access', item: excerpt }); continue; }
      const location = locate(doc, excerpt);
      if (!location) { rejected.push({ reason: 'excerpt not found word for word in the document', item: excerpt }); continue; }
      const id = requirementId(doc.sha256, excerpt);
      if (found.has(id)) continue;
      const acceptance = (Array.isArray(o.acceptance) ? o.acceptance : []).map((a) => str(a, 200)).filter(Boolean).slice(0, 3);
      found.set(id, { id, excerpt, location, interpretation, importance, method: method as ExtractedRequirement['method'], access, acceptance, extractor: 'ai', model: ctx.model });
    }
  }
  return { requirements: [...found.values()], rejected, costMicros: cost };
}

/** Rule-based extraction used when AI is unavailable: modal-verb sentences, verbatim; no suggestions are invented. */
// `everyLine`: the buyer's own typed list ("describe what should work"): every point is a requirement the buyer wrote,
// with or without a modal verb ("Customers can book online"); a contract keeps the modal-verb rule
export function ruleExtract(doc: ParsedDocument, o: { everyLine?: boolean } = {}): ExtractedRequirement[] {
  const out = new Map<string, ExtractedRequirement>();
  for (const b of doc.blocks) {
    // list markers ("- ", "* ", "1. ", "a) ") are layout, not words of the requirement
    const sentences = b.text.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim().replace(/^(?:[-*•–]|\d{1,3}[.)]|[a-z][.)])\s+/i, '')).filter((s) => s.length >= (o.everyLine ? 8 : 15) && s.length <= 400);
    for (const s of sentences) {
      // English modal verbs, and the Mongolian forms used in contracts ("байх ёстой", "заавал", "шаардлагатай", ...)
      const m = s.match(/\b(must|shall|should|needs? to|is required to|are required to|will allow|will be able to|has to|have to|required)\b/i)
        ?? s.match(/(ёстой|заавал|шаардлагатай|боломжтой байна|боломжтой байх|хангасан байх|хангана|хийгдэнэ|байна гэж үзнэ)/i);
      if (!m && !o.everyLine) continue;
      const low = s.toLowerCase();
      const method: ExtractedRequirement['method'] = /\b(api|apis|endpoint|webhook|integration|integrate|synchroni[sz]e|sync)\b/.test(low) ? 'api'
        : /\b(source code|repository|unit test|test coverage|code review|documentation of the code)\b/.test(low) ? 'source'
        : /\b(support|training|warrant(?:y|ies)|deadlines?|hosting|uptime|sla|invoices?|invoic(?:ed|ing)|payment terms|handover)\b/.test(low) ? 'manual' : 'browser';
      const access: Access = method === 'api' ? 'api_credentials' : method === 'source' ? 'repository' : method === 'manual' ? 'none'
        : /\b(log ?in|sign ?in|account|admin|dashboard|staff|role|user profile)\b/.test(low) ? 'test_account' : 'public';
      const importance: Importance = !m || /^(must|shall|required|has to|have to|ёстой|заавал|шаардлагатай)$/i.test(m[1]!) ? 'important' : 'nice';
      const id = requirementId(doc.sha256, s);
      if (!out.has(id)) out.set(id, { id, excerpt: s, location: { ...(b.page !== undefined ? { page: b.page } : {}), ...(b.section ? { section: b.section } : {}) }, interpretation: s, importance, method, access, acceptance: [], extractor: 'rule' });
    }
  }
  return [...out.values()].slice(0, 300);
}

export interface SiteInventory { pages: { path: string; title: string; controls: { role: string; name: string }[] }[]; roles: string[]; syntheticValues: string[] }
const PLAN_SYSTEM = `You write browser test cases for software requirements. You may only use this closed vocabulary (JSON):
steps: {"op":"navigate","path":"/same-origin/path"} | {"op":"click","target":L} | {"op":"fill","target":L,"value":{"synthetic":"<the name of one listed synthetic test value>"}} | {"op":"select","target":L,"option":"..."} | {"op":"waitFor","target":L} | {"op":"capture","label":"..."}
assertions: {"kind":"visible","target":L} | {"kind":"notVisible","target":L} | {"kind":"textPresent","text":"..."} | {"kind":"textAbsent","text":"..."} | {"kind":"textInRow","row":"text naming one record","text":"..."} | {"kind":"urlPath","equals":"/path"} | {"kind":"httpOk"} | {"kind":"noConsoleErrors"} | {"kind":"confirmationShown"} | {"kind":"rowChanged","row":"text naming the record the case acted on","toState":["the requirement's own words for the promised state"]}
Wording-free checks: when the requirement promises a confirmation but its wording or place is not in the inventory, end the case right after the action with {"kind":"confirmationShown"} (it checks the application's own answer, whatever its words) instead of guessing a text. When the requirement promises that a record shows its new state but the wording is not in the inventory, assert {"kind":"rowChanged","row":"<that record>","toState":["<the requirement's words for the new state>"]} after the action (after reopening the page when the state must be kept) instead of guessing a word such as "Booked". Neither needs an assumption.
L (locator): {"role":"button|link|heading|textbox|spinbutton|searchbox|slider|checkbox|radio|combobox|option|tab|menuitem|listitem|img|dialog|alert|status|navigation|main|form|cell|row","name":"exact accessible name"} | {"label":"field label"} | {"text":"visible text"}
${UNTRUSTED_RULES}
Use only pages, controls and labels that appear in the site inventory. Never pay, delete, send messages, invite people or change permissions.
Every assertion must follow from the requirement's own words or from behaviour visible in the inventory. Do not invent an implementation detail the requirement does not state (for example that a button disappears, or an exact message text); if a case can only be judged by such an assumed outcome, state it in "assumption" (a failed case with an assumption is reported as unconfirmed, never as a defect). For a rule such as "X cannot be done again" or "Y is refused" whose refusal wording is not stated, use the application's own success signal instead of guessing: where the inventory shows what a permitted X looks like when it succeeds (a confirmation text, a status, a new row), do X once, try X again, and assert that the success signal does not appear for the second attempt (or that the state did not change). That oracle follows from the requirement and the observed behaviour, so it is not an assumption. Use "assumption" only when even the success signal is unknown.
State: each case names the records it reads or changes in "resources" (for example {"name":"book Night Garden","access":"change"}). When the test environment has an approved reset (stated below), every case starts from the seeded test data described by the test-data facts; otherwise cases run one after another against the same data, so a case that changes data must use records no other case uses and must not change records a read-only check relies on. If a case needs a particular starting state, add "preconditions": {"path":"/page","assertions":[...]} that check it before acting (a miss is reported as a state problem, not a defect).
Obligations: requirements are compiled into numbered obligations (below). Every mandatory obligation needs an assertion that really shows it, listed in "covers" as {"obligation":"<id>","assertions":[<0-based assertion indexes>]}. A successful action does not show a calculated value, a visible date or that something was kept. Where an obligation lists an expected value, assert that exact value (in the format the application uses for such values) — it was computed independently from the requirement and the test data, never read from the page. To show that something was kept, open the page again with a navigate step after the action and assert there. A change to one record is shown on that record: use textInRow with the record's name, not a word that other records on the page also show.
Cover every requirement you can check: propose at least one case for each, and list each one you cannot check with this vocabulary and inventory in "unchecked" with a short reason.
Answer with one JSON object only: {"cases":[{"id":"C1","requirementIds":["..."],"title":"...","role":"<optional test role>","assumption":"<optional: an expected outcome the requirement does not state>","assumptionKind":"<with an assumption: discoverability (the requirement states the outcome; only where or in which words the application shows it is unknown) | interpretation (what correct means is itself unclear)>","resources":[{"name":"...","access":"read|change"}],"preconditions":{"path":"/...","assertions":[...]},"steps":[...],"assertions":[...],"covers":[{"obligation":"R1.1","assertions":[0]}]}],"unchecked":[{"id":"<requirement id>","why":"..."}]}`;

/** AI-proposed cases. Each case is checked alone against the plan policy and the grant; failures are listed, not fixed. */
export async function proposeCases(ctx: TaskCtx, reqs: { id: string; statement: string }[], site: SiteInventory, grant: ScopeGrant, base: InspectionPlan, hints = ''): Promise<{ cases: TestCase[]; rejected: Rejected[]; unchecked: { id: string; why: string }[]; costMicros: number }> {
  const user = `Requirements:\n${reqs.map((r) => `${r.id}: ${r.statement}`).join('\n')}\n\nTest roles: ${site.roles.join(', ') || 'none (anonymous visitor only)'}\nSynthetic test values (name = value; fill steps refer to the name): ${site.syntheticValues.join(", ") || "none"}\n\n${untrusted('site inventory', JSON.stringify(site.pages).slice(0, 60_000))}${hints}`;
  const r = await ctx.gateway.call({ orgId: ctx.orgId, jobId: ctx.jobId, purpose: 'propose_cases', model: ctx.model, system: PLAN_SYSTEM, user, maxTokens: 6000 });
  const rejected: Rejected[] = []; const cases: TestCase[] = [];
  let items: unknown[] = []; let unchecked: { id: string; why: string }[] = [];
  try {
    const j = parseJsonObject(r.text); items = Array.isArray(j.cases) ? j.cases.slice(0, 60) : [];
    unchecked = (Array.isArray(j.unchecked) ? j.unchecked : []).slice(0, 60).map((u: { id?: unknown; why?: unknown }) => ({ id: str(u?.id, 40), why: str(u?.why, 200) })).filter((u: { id: string }) => u.id);
  } catch (e) { return { cases, rejected: [{ reason: `unreadable answer: ${(e as Error).message}`, item: '' }], unchecked, costMicros: r.costMicros }; }
  const known = new Set(reqs.map((q) => q.id));
  for (const [i, raw] of items.entries()) {
    const c = raw as TestCase;
    const id = `AI${i + 1}`;
    try {
      if (!c || typeof c !== 'object' || !Array.isArray(c.requirementIds) || !c.requirementIds.every((x) => known.has(x))) throw new PolicyError('refers to an unknown requirement');
      const assumption = str((c as { assumption?: unknown }).assumption, 300);
      const kindRaw = (c as { assumptionKind?: unknown }).assumptionKind;
      const assumptionKind = kindRaw === 'discoverability' || kindRaw === 'interpretation' ? kindRaw : undefined;
      const resources = Array.isArray(c.resources) ? c.resources.slice(0, 10).map((r) => ({ name: str(r?.name, 80), access: r?.access === 'change' ? 'change' as const : 'read' as const })).filter((r) => r.name) : [];
      const covers = Array.isArray(c.covers) ? c.covers.slice(0, 20).filter((x) => x && typeof x.obligation === 'string' && Array.isArray(x.assertions)).map((x) => ({ obligation: str(x.obligation, 50), assertions: x.assertions.filter((i) => Number.isInteger(i)).slice(0, 10) })) : [];
      const pre = c.preconditions && typeof c.preconditions === 'object' && typeof c.preconditions.path === 'string' && Array.isArray(c.preconditions.assertions) ? { path: c.preconditions.path, assertions: c.preconditions.assertions.slice(0, 10) } : null;
      const candidate: TestCase = { id, requirementIds: c.requirementIds, title: str(c.title, 120) || id, ...(c.role ? { role: str(c.role, 40) } : {}), ...(assumption ? { assumption, ...(assumptionKind ? { assumptionKind } : {}) } : {}), steps: c.steps, assertions: c.assertions,
        ...(resources.length ? { resources } : {}), ...(pre ? { preconditions: pre } : {}),
        // links to obligations the plan does not have are dropped here; the policy refuses a malformed one
        ...(covers.length ? { covers: covers.filter((x) => (base.obligations ?? []).some((o) => o.id === x.obligation)) } : {}) };
      validatePlan({ ...base, requirements: base.requirements.filter((q) => candidate.requirementIds.includes(q.id)), obligations: (base.obligations ?? []).filter((o) => candidate.requirementIds.includes(o.requirementId)), cases: [candidate] }, grant);
      cases.push(candidate);
    } catch (e) { rejected.push({ reason: (e as Error).message.slice(0, 200), item: str((raw as { title?: unknown })?.title, 120) || id }); }
  }
  return { cases, rejected, unchecked, costMicros: r.costMicros };
}

const EXPLAIN_SYSTEM = `You explain software inspection findings to a non-technical buyer and suggest what to ask the developer. The verdicts are final and decided elsewhere; do not question or change them.
${UNTRUSTED_RULES}
Answer with one JSON object only: {"explanations":[{"id":"<finding id>","plain":"one or two plain sentences","developerAction":"one sentence the buyer can send to the developer"}]}`;

/** Plain-language notes keyed by finding id. Unknown ids are dropped; verdict fields are never touched. */
export async function explainFindings(ctx: TaskCtx, findings: Finding[]): Promise<{ notes: Record<string, { plain: string; developerAction: string }>; costMicros: number }> {
  const list = findings.slice(0, 40).map((f) => ({ id: f.id, title: f.title, severity: f.severity, expected: f.expected, observed: f.observed }));
  const r = await ctx.gateway.call({ orgId: ctx.orgId, jobId: ctx.jobId, purpose: 'explain_findings', model: ctx.model, system: EXPLAIN_SYSTEM, user: untrusted('findings', JSON.stringify(list)), maxTokens: 3000 });
  const notes: Record<string, { plain: string; developerAction: string }> = {};
  try {
    const j = parseJsonObject(r.text); const ids = new Set(list.map((f) => f.id));
    for (const raw of Array.isArray(j.explanations) ? j.explanations : []) {
      const o = (raw ?? {}) as Record<string, unknown>; const id = str(o.id, 80);
      if (ids.has(id) && str(o.plain, 400)) notes[id] = { plain: str(o.plain, 400), developerAction: str(o.developerAction, 300) };
    }
  } catch { /* no notes: the report stands without them */ }
  return { notes, costMicros: r.costMicros };
}


// ── buyer clarification (product-experience §4 step 2, §5) ──
const CLARIFY_SYSTEM = `You help a non-technical buyer make the requirements of software they paid for checkable. For a requirement whose expected, observable outcome is unclear (what success or a refusal looks like, a limit or threshold, who may do it, what happens on failure), ask ONE short question in plain language with 2 to 4 answer choices a buyer can pick without technical knowledge. Ask only when the answer changes what would be checked; never ask about implementation, code or design taste; never suggest a rule the requirement does not imply. At most 4 questions in total, the most important first. Write in the language of the requirements.
${UNTRUSTED_RULES}
Answer with one JSON object only: {"questions":[{"requirementId":"<id>","question":"...","why":"one short sentence: what this decides","choices":["...","..."]}]}`;

export interface ClarifyingQuestion { requirementId: string; question: string; why: string; choices: string[] }
/** Questions whose answers become buyer-approved acceptance criteria. Requirement text is untrusted input. */
export async function proposeQuestions(ctx: TaskCtx, reqs: { id: string; statement: string }[]): Promise<{ questions: ClarifyingQuestion[]; costMicros: number; error?: string }> {
  if (!reqs.length) return { questions: [], costMicros: 0 };
  const r = await ctx.gateway.call({ orgId: ctx.orgId, jobId: ctx.jobId, purpose: 'clarify_requirements', model: ctx.model, system: CLARIFY_SYSTEM, maxTokens: 1500,
    user: untrusted('requirements', reqs.slice(0, 60).map((q) => `${q.id}: ${q.statement}`).join('\n').slice(0, 20_000)) });
  try {
    const j = parseJsonObject(r.text);
    const known = new Set(reqs.map((q) => q.id));
    const questions = (Array.isArray(j.questions) ? j.questions : []).slice(0, 4).map((x: Record<string, unknown>) => ({
      requirementId: str(x.requirementId, 60), question: str(x.question, 240), why: str(x.why, 200),
      choices: (Array.isArray(x.choices) ? x.choices : []).map((c: unknown) => str(c, 120)).filter(Boolean).slice(0, 4),
    })).filter((q: ClarifyingQuestion) => known.has(q.requirementId) && q.question && q.choices.length >= 2);
    return { questions, costMicros: r.costMicros };
  } catch (e) { return { questions: [], costMicros: r.costMicros, error: (e as Error).message.slice(0, 160) }; }
}


// ── requirement compiler (model half; packages/core obligations.ts accepts only what is grounded in the text) ──
const COMPILE_SYSTEM = `You turn software requirements into atomic, observable obligations that a test can check one by one.
${UNTRUSTED_RULES}
For each requirement list its obligations. Split separately: performing an action; each calculated or stated value; showing something to the person; keeping it (still there after the page is opened again, if the requirement says it is saved, kept, recorded or persisted); a refusal or limit; a permission; a message. Never merge two promises into one obligation and never leave out a word that promises something.
Each obligation: {"span":"the exact words of the requirement it comes from (copied word for word, one contiguous part)","text":"the obligation in plain words","kind":"action|outcome|visible|value|persisted|refusal|permission|message|navigation","actor":"...","precondition":"...","trigger":"...","expected":"...","mandatory":true,"evidence":"browser|api|source|manual","oracle":O}
O is optional. Give it only when the obligation has an exact expected value that can be computed WITHOUT looking at the application: from numbers stated in the requirement, the approved test-data facts listed, the synthetic inputs, or the run date. Never derive it from what the application shows. Forms:
{"type":"date","base":{"today":true} or {"fixture":"<fact name>"},"addDays":{"req":"<literal from the requirement, e.g. 14 days>"}}
{"type":"money","expr":E} or {"type":"number","expr":E}; E = {"req":"<literal from the requirement>"} | {"fixture":"<fact name>"} | {"input":"<synthetic value name>"} | {"count":"<fact name prefix: counts the facts starting with it>"} | {"mul":[E,E]} | {"add":[E,E]} | {"sub":[E,E]} | {"percentOff":[E,E]}
If an exact value is promised but cannot be computed from those sources, leave the oracle out (the check will then need the buyer to confirm the value).
Questions: only when the expected outcome of an obligation is genuinely unclear AND the answer changes what is checked, add at most one plain-language question per requirement: {"requirementId":"...","span":"...","question":"...","why":"what the answer decides","suggestions":["2 to 4 short answers a non-technical buyer can pick"]}.
Answer with one JSON object only: {"requirements":[{"id":"<requirement id>","obligations":[...]}],"questions":[...]}`;

export interface CompiledProposal { obligations: Partial<Obligation>[] }
export interface CompileQuestion { requirementId: string; span: string; question: string; why: string; suggestions: string[] }
/** Model-proposed decomposition. Nothing here is trusted: core finalizeObligations keeps only verbatim spans and closes gaps. */
export async function compileRequirements(ctx: TaskCtx, reqs: { id: string; statement: string }[], facts: Record<string, string | number>, inputs: Record<string, string>, today: string): Promise<{ proposals: Record<string, CompiledProposal>; questions: CompileQuestion[]; costMicros: number; error?: string }> {
  if (!reqs.length) return { proposals: {}, questions: [], costMicros: 0 };
  const user = `Run date: ${today}\nApproved test-data facts (name = value): ${Object.entries(facts).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join('; ') || 'none'}\nSynthetic inputs (name = value): ${Object.entries(inputs).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join('; ') || 'none'}\n\n${untrusted('requirements', reqs.slice(0, 80).map((q) => `${q.id}: ${q.statement}`).join('\n').slice(0, 30_000))}`;
  const r = await ctx.gateway.call({ orgId: ctx.orgId, jobId: ctx.jobId, purpose: 'propose_cases', model: ctx.model, system: COMPILE_SYSTEM, user, maxTokens: 6000 });
  try {
    const j = parseJsonObject(r.text); const known = new Set(reqs.map((q) => q.id));
    const proposals: Record<string, CompiledProposal> = {};
    for (const x of Array.isArray(j.requirements) ? j.requirements : []) {
      const id = str((x as { id?: unknown })?.id, 40); if (!known.has(id)) continue;
      const obs = (x as { obligations?: unknown }).obligations;
      proposals[id] = { obligations: (Array.isArray(obs) ? obs : []).slice(0, 12).filter((o) => o && typeof o === 'object') as Partial<Obligation>[] };
    }
    const questions = (Array.isArray(j.questions) ? j.questions : []).slice(0, 10).map((q: Record<string, unknown>) => ({ requirementId: str(q.requirementId, 40), span: str(q.span, 200), question: str(q.question, 240), why: str(q.why, 200),
      suggestions: (Array.isArray(q.suggestions) ? q.suggestions : []).map((v: unknown) => str(v, 120)).filter(Boolean).slice(0, 4) })).filter((q: CompileQuestion) => known.has(q.requirementId) && q.question && q.suggestions.length >= 2);
    return { proposals, questions, costMicros: r.costMicros };
  } catch (e) { return { proposals: {}, questions: [], costMicros: r.costMicros, error: (e as Error).message.slice(0, 160) }; }
}

/** Versions of the prompts (short SHA-256 of each system prompt), recorded with every evaluation run. */
export const PROMPT_DIGESTS: Record<string, string> = Object.fromEntries(Object.entries({ extract: EXTRACT_SYSTEM, plan: PLAN_SYSTEM, explain: EXPLAIN_SYSTEM, clarify: CLARIFY_SYSTEM, compile: COMPILE_SYSTEM })
  .map(([k, v]) => [k, createHash('sha256').update(v).digest('hex').slice(0, 12)]));

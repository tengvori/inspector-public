// Requirement compiler (deterministic half) and the obligation gate.
//
// A requirement is a sentence; a test passes or fails assertions. Between them sit obligations: the atomic, observable
// promises the sentence makes. "A borrowed book must display and persist a due date 14 days after checkout" promises a
// successful checkout, a date computed as checkout + 14 days, that date on screen, and the same date after reopening.
// A passing checkout assertion is evidence for the first one only.
//
// The model may propose a decomposition (packages/ai compileRequirements); this module never trusts it:
//   - every obligation must quote the requirement verbatim (its span);
//   - a coverage review finds words of the requirement no obligation covers and turns them into obligations of their own;
//   - the keyword promises of promises.ts are a floor that no decomposition can drop;
//   - the verifier accepts a link between an obligation and an assertion only when the assertion can show it: it shares
//     the obligation's own words, shows the oracle's independently computed value, refers to the record the case acted on,
//     or (for persistence) was observed after the page was opened again.
// No word list of business terms decides anything here: the requirement's own words are the vocabulary.
import { dateRenderings, evaluateOracle, showsValue, type OracleValue } from './oracle.js';
import { REFUSAL_WORDING, observablePromises } from './promises.js';
import type { Assertion, InspectionPlan, Locator, Obligation, ObligationKind, Requirement, Result, TestCase } from './types.js';

const STOP = new Set(('a an the and or but of to in on at for with by from as into onto than then that this these those there here it its it\'s their his her they them '
  + 'is are was were be been being has have had do does did will would shall should can could may might must not no '
  + 'each every any all some same one his own also only just so such which who whom whose what when where while after before '
  + 'нь ба болон бөгөөд буюу эсвэл нэг бүр бүх энэ тэр тухайн дээр доор дотор хүртэл байна байх байдаг юм бол ч л гэж гэх '
  + 'хэрэглэгч').split(/\s+/));
/** Words that say "something is seen" or name the person, not what is promised; they never link an assertion alone. */
const GENERIC = new Set(('page pages site screen user users customer customers person people member members visitor app application button link '
  + 'see sees seen show shows shown display displays displayed visible appear appears view views can able sign signed '
  + 'хуудас харна харагдана гарна харуулна дэлгэц').split(/\s+/));

/** Lower-case word tokens in any script (Latin, Cyrillic, digits); punctuation splits words. */
export const words = (s: string): string[] => (s.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []);
export const contentWords = (s: string): string[] => words(s).filter((w) => !STOP.has(w) && (w.length > 1 || /\d/.test(w)));
/** Same word up to its ending: a shared prefix as long as the shorter word (min 3) or 5 letters ("date"/"dates",
 *  "borrow"/"borrowed", "огноо"/"огноог"). Numbers must match exactly. */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  const n = Math.min(a.length, b.length); if (n < 3) return false;
  // Mongolian suffixes attach to a short root ("зээлэх", "зээлж", "зээлсэн"): four letters carry the root
  const need = Math.min(n, /[а-яөүё]/.test(a + b) ? 4 : 5);
  return a.slice(0, need) === b.slice(0, need);
}
const shares = (a: string[], b: string[]) => a.some((x) => b.some((y) => sameWord(x, y)));

const KIND_CUES: [ObligationKind, RegExp][] = [
  ['permission', /\b(cannot|can ?not|must not|may not|not allowed|only)\b.*\b(open|access|view|see|use|reach)\b|\b(staff|admin|manager|librarian)[- ]only\b|хандах эрхгүй|нээх боломжгүй|ашиглах боломжгүй|зөвхөн/i],
  ['refusal', /^(?:except|unless|apart from|but not)\b|\b(cannot|can ?not|must not|may not|not allowed|refused|rejected|prevented|blocked|denied|no more than|not more than|more than|at most|is required|are required|without)\b|боломжгүй|болохгүй|хориглоно|татгалз|-аас олон|аас олон/i],
  ['message', /\b(e-?mail|notification|notified|sms|message|reminder)\b|имэйл|мэдэгдэл|мессеж/i],
  ['persisted', /\b(saved?|stored?|persists?|persisted|kept|keeps|recorded|remains?|history|after (?:reload|refresh|signing|logging))\b|хадгалагд|бүртгэлд/i],
  ['outcome', /\b(again|becomes?|makes?|turns?|changes?|no longer|still|continues?|until)\b|дахин|болно|үргэлжил/i],
  ['value', /\d|[$%₮€]|\b(total|sum|equals?|equal to|multiplied|fee|fees|price|amount|count|number of|rate|tax|balance|discount|same|future|past|later|earlier|before|after|at least|within|calculated|correct(?:ly)?)\b|дүн|тоо|торгууль|үнэ|хувь|тэнцүү|ирээдүй/i],
  ['navigation', /\b(goes to|redirect(?:s|ed)? to|lands? on|taken to|returns? to)\b|шилжинэ/i],
  ['visible', /^(?:on|in|at)\b.*\b(?:page|screen|tab|list|email|receipt)\b|\b(sees?|shows?|shown|displays?|displayed|visible|appears?|lists?|listed|marked)\b|харна|харагдана|гарна|харуулна|тэмдэглэ/i],
];
export function kindOf(span: string): ObligationKind {
  for (const [k, re] of KIND_CUES) if (re.test(span)) return k;
  return 'action';
}
/** Words after which a value is computed rather than read ("equals", "same", "in the future", "$0.50 for each day"). */
const CALCULATION = /\d|[$%₮€]|\b(total|sum|equals?|equal to|multiplied|rate|same|future|past|later|earlier|at least|calculated|correct(?:ly)?|number of|count)\b|тэнцүү|нийлбэр|ирээдүй/i;
export const needsOracle = (o: Pick<Obligation, 'kind' | 'span'>) => o.kind === 'value' && CALCULATION.test(o.span);

/** A finite verb of its own: "the booking is listed", "it shows", "the member can" (English; Mongolian splits on converbs). */
const FINITE = /\b(is|are|was|were|can|cannot|must|should|will|may|shall|sees?|shows?|gets?|receives?|appears?|becomes?|lists?|stays?|remains?|keeps?|displays?|sends?|adds?|removes?|changes?|opens?|goes|returns?|has|have|marks?|records?|saves?|lets?|allows?)\b/i;
/** Split a statement into clauses: "X can borrow a book and sees the due date" → two clauses; "… a confirmation and the
 *  booking is listed" → two (both sides have their own verb); "…, except suspended members" → the exception is a clause
 *  of its own. Clauses without their own verb ("… and on its product page") stay with the clause before them. A
 *  clarified requirement ("<requirement> — <question>? <answer>") keeps the answer; the question promises nothing.
 *  Every clause stays a verbatim part of the statement. */
export function clauses(statement: string): string[] {
  const [head, ...rest] = statement.replace(/[.!]+\s*$/, '').split(/\s+—\s+/);
  const answer = rest.join(' — ').split(/(?<=\?)\s+/).filter((s) => !/\?\s*$/.test(s)).join(' ').replace(/^(?:yes|no|тийм|үгүй)\s*,\s*/i, '').replace(/[.!]+\s*$/, '').trim();
  const out = clausesOf(head!);
  // the answer is a promise of its own (often where or when): kept verbatim, never glued to another clause
  if (answer && contentWords(answer).length) out.push(answer);
  return out;
}
function clausesOf(statement: string): string[] {
  const parts = statement.replace(/[.!]+\s*$/, '').split(/\s*(?:;|,?\s+and then\s+|,?\s+and\s+(?=(?:also\s+)?(?:\w+s|is|are|can|cannot|must|should|will|sees|shows|gets|receives|becomes)\b)|,\s+then\s+|\s+then\s+|,?\s+so that\s+|(?<=\p{L}(?:ж|ч|аад|ээд|оод|өөд)),\s+|\s+ба\s+|\s+бөгөөд\s+)\s*/u)
    .map((s) => s.trim()).filter(Boolean)
    // "A and B" where both sides have their own verb; an exception ("except …", "unless …") is its own clause
    .flatMap((p) => {
      const cut: string[] = []; let start = 0;
      for (const m of p.matchAll(/,?\s+and\s+/gi)) {
        const left = p.slice(start, m.index), right = p.slice(m.index + m[0].length); const next = right.search(/\s+and\s+/i);
        if (FINITE.test(left) && FINITE.test(next >= 0 ? right.slice(0, next) : right)) { cut.push(left); start = m.index + m[0].length; }
      }
      return [...cut, p.slice(start)];
    })
    .flatMap((p) => { const m = p.match(/^(.*?),?\s+((?:except|unless|apart from|but not)\b.*)$/i); return m && contentWords(m[1]!).length >= 2 ? [m[1]!, m[2]!] : [p]; });
  const out: string[] = [];
  for (const p of parts) {
    if (out.length && (/^(on|in|at|to|for|from|with|by|of)\b/i.test(p) || contentWords(p).length < 2)) out[out.length - 1] += ` and ${p}`;
    else out.push(p);
  }
  return out.length ? out : [statement.trim()];
}

/** The condition part of a clause ("after placing an order", "When a slot is cancelled,"): it says when, not what is
 *  promised, so its words never link an assertion to the obligation. */
export function triggerOf(span: string): string | undefined {
  const m = span.match(/^(?:after|when|whenever|once|if|upon|before)\b[^,]*,/i) ?? span.match(/\b(?:after|when|whenever|once|if|upon|before)\b(?!.*\b(?:sees?|shows?|displays?|receives?|gets?)\b).*$/i) ?? span.match(/[^,]*\s(?:дараа|үед)(?:\s|,|$)/u);
  return m ? m[0].trim() : undefined;
}
/** Rule decomposition used without AI and as the safety net under an AI decomposition. Every clause is mandatory. */
export function ruleCompile(q: Pick<Requirement, 'id' | 'statement'>): Obligation[] {
  return clauses(q.statement).map((span, i) => { const trigger = triggerOf(span); return { id: `${q.id}.${i + 1}`, requirementId: q.id, span, text: span, kind: kindOf(trigger ? span.replace(trigger, ' ') : span), mandatory: true, ...(trigger ? { trigger } : {}), evidence: 'browser', origin: 'rule' }; });
}
/** The words that carry the promise: the verbatim span without its trigger and precondition (model paraphrases and
 *  expected-value text never add words here, so a model cannot widen what links). */
export const promiseWords = (o: Pick<Obligation, 'span' | 'trigger' | 'precondition'>): string[] => {
  const cond = contentWords(`${o.trigger ?? ''} ${o.precondition ?? ''}`);
  // "The policy page shows the insurance coverage": what is shown follows the verb; the subject names where, not what
  const shown = o.span.match(/\b(?:sees?|shows?|displays?|lists?|receives?|gets?|views?)\b(.+)$/i)?.[1];
  const ws = contentWords(shown && contentWords(shown).some((w) => !GENERIC.has(w)) ? shown : o.span);
  return ws.filter((w) => !GENERIC.has(w) && !cond.some((c) => c === w));
};

/** Content words of the statement that no obligation's span covers (the coverage review). */
export function uncoveredWords(statement: string, obligations: Pick<Obligation, 'span'>[]): string[] {
  const covered = obligations.flatMap((o) => contentWords(o.span));
  return [...new Set(contentWords(statement).filter((w) => !GENERIC.has(w) && !covered.some((c) => sameWord(c, w))))];
}

const flat = (s: string) => s.toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').trim();
const KINDS = new Set<ObligationKind>(['action', 'outcome', 'visible', 'value', 'persisted', 'refusal', 'permission', 'message', 'navigation']);

/**
 * Accept a proposed decomposition only as far as it is grounded in the statement, then close the gaps:
 * obligations with a span that is not verbatim are dropped (listed in `dropped`); words no span covers become rule
 * obligations of their own; keyword promises (promises.ts) no obligation mentions are added. Ids are reassigned in order.
 */
export function finalizeObligations(q: Pick<Requirement, 'id' | 'statement'>, proposed: Partial<Obligation>[]): { obligations: Obligation[]; dropped: { span: string; why: string }[] } {
  const dropped: { span: string; why: string }[] = [];
  const kept: Omit<Obligation, 'id'>[] = [];
  const cls = clauses(q.statement);
  for (const p of proposed.slice(0, 12)) {
    let span = typeof p.span === 'string' ? p.span.trim() : '';
    if (!span || !flat(q.statement).includes(flat(span))) { dropped.push({ span, why: 'not quoted word for word from the requirement' }); continue; }
    // a bare verb ("display", "persist") promises something about the object of its clause: link by the whole clause
    if (promiseWords({ span }).length < 2) span = cls.find((c) => flat(c).includes(flat(span))) ?? q.statement.replace(/[.!]+\s*$/, '');
    const kind = KINDS.has(p.kind as ObligationKind) ? p.kind as ObligationKind : kindOf(span);
    const trigger = typeof p.trigger === 'string' && flat(q.statement).includes(flat(p.trigger)) ? p.trigger : triggerOf(span);
    kept.push({ requirementId: q.id, span, text: (typeof p.text === 'string' && p.text.trim() ? p.text.trim() : span).slice(0, 200), kind, mandatory: p.mandatory !== false, ...(trigger ? { trigger: String(trigger).slice(0, 200) } : {}),
      ...(p.actor ? { actor: String(p.actor).slice(0, 80) } : {}), ...(p.precondition ? { precondition: String(p.precondition).slice(0, 200) } : {}),
      ...(p.expected ? { expected: String(p.expected).slice(0, 200) } : {}), ...(p.oracle ? { oracle: p.oracle } : {}),
      evidence: p.evidence === 'api' || p.evidence === 'source' || p.evidence === 'manual' ? p.evidence : 'browser', origin: p.origin === 'buyer' ? 'buyer' : 'ai' });
  }
  // a decomposition may not make the requirement weaker: nothing mandatory in the rule split may be marked optional
  // unless it is still covered by another mandatory obligation
  const all: Omit<Obligation, 'id'>[] = kept.length ? kept : ruleCompile(q).map(({ id: _id, ...o }) => o);
  for (const o of all) if (!o.mandatory && !all.some((x) => x !== o && x.mandatory && contentWords(o.span).every((w) => contentWords(x.span).some((y) => sameWord(w, y))))) o.mandatory = true;
  // coverage review: clauses carrying uncovered words become obligations of their own
  const missing = uncoveredWords(q.statement, all);
  if (missing.length) for (const c of clauses(q.statement)) {
    if (contentWords(c).some((w) => missing.some((m) => sameWord(w, m))) && !all.some((o) => flat(o.span) === flat(c)))
      { const trigger = triggerOf(c); all.push({ requirementId: q.id, span: c, text: c, kind: kindOf(trigger ? c.replace(trigger, ' ') : c), mandatory: true, ...(trigger ? { trigger } : {}), evidence: 'browser', origin: 'coverage_review' }); }
  }
  // keyword floor: a promised confirmation, message, refusal or named destination is never dropped
  for (const p of observablePromises(q.statement)) {
    if (p.kind === 'value') continue;                      // stated numbers are carried by value obligations
    const w = contentWords(p.word);
    if (!w.length || all.some((o) => shares(contentWords(`${o.span} ${o.text}`), w))) continue;
    all.push({ requirementId: q.id, span: p.word, text: p.word, kind: p.kind === 'refusal' ? 'refusal' : p.kind === 'message' ? 'message' : p.kind === 'destination' ? 'navigation' : 'visible', mandatory: true, evidence: 'browser', origin: 'coverage_review' });
  }
  return { obligations: all.map((o, i) => ({ id: `${q.id}.${i + 1}`, ...o })), dropped };
}

// ── links between obligations and assertions ──

const locName = (l: Locator) => ('role' in l ? l.name : 'label' in l ? l.label : 'text' in l ? l.text : l.testId);
const assertionText = (a: Assertion): string => {
  switch (a.kind) {
    case 'textPresent': case 'textAbsent': return a.text;
    case 'textInRow': return `${a.row} ${a.text}`;
    case 'visible': case 'notVisible': return locName(a.target);
    case 'urlPath': return a.equals.replace(/[/_-]+/g, ' ');
    case 'rowChanged': return a.row;
    default: return '';
  }
};
const POSITIVE = new Set(['textPresent', 'visible', 'urlPath', 'textInRow']);
const NEGATIVE = new Set(['textAbsent', 'notVisible']);
const changing = (c: TestCase) => c.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.op === 'fill' || s.op === 'select' || (s.op === 'click' && 'role' in s.target && s.target.role === 'button'));
/** The record a case acted on, when the control names one ("Return The Old Map" → old, map; "Cancel 09:00" → 09, 00). */
export function actedRecord(c: TestCase, o: Pick<Obligation, 'span'>): string[] {
  const span = contentWords(o.span);
  const out: string[] = [];
  for (const { s } of changing(c)) {
    if (s.op !== 'click') continue;
    const w = contentWords(locName(s.target)).filter((x) => !GENERIC.has(x));
    const rest = w.slice(1).filter((x) => !span.some((y) => sameWord(x, y)));
    if (rest.length >= 2 || rest.some((x) => /\d/.test(x))) out.push(...rest);
  }
  return [...new Set(out)];
}

/** Values the case itself typed (a new record's title, an address): seeing one shows the record the case created. */
const typedBy = (c: TestCase, inputs: Record<string, string>) => c.steps.flatMap((s) => (s.op === 'fill' && inputs[s.value.synthetic] && inputs[s.value.synthetic]!.trim().length >= 3 ? [inputs[s.value.synthetic]!] : []));

/** The promise is a confirmation ("sees a confirmation", "a success message", "баталгаажуулалт"). */
export const confirms = (o: Pick<Obligation, 'span' | 'trigger' | 'precondition'>) => promiseWords(o).some((w) => /^(confirm|receip|succes|acknow|баталга)/.test(w));
/** Money amounts and percentages ("$12.00", "12,000₮", "10%", "15 USD"). */
const AMOUNT = /[$€£₮]\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:%|₮|€|\b(?:usd|eur|mnt)\b)/gi;
/** Values a requirement can state itself: amounts, clock times (14:00) and calendar dates (2027-01-31). */
const STATED = new RegExp(`${AMOUNT.source}|${/\b\d{1,2}:\d{2}\b|\b\d{4}-\d{2}-\d{2}\b/.source}`, 'gi');
/** The approved test-data fact this value promise names and the text shows, if any. */
function factShown(o: Obligation, text: string, facts: Record<string, string | number>): string | null {
  for (const [k, raw] of Object.entries(facts)) {
    if (!shares(contentWords(k), promiseWords(o))) continue;
    let v: OracleValue;
    const s = String(raw);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) v = { kind: 'date', canonical: s, renderings: dateRenderings(s), derivation: `${k} = ${s}`, sources: ['fixture'] };
    else try { v = evaluateOracle({ type: /[$₮€]/.test(s) ? 'money' : 'number', expr: { fixture: k } }, { requirement: '', fixtures: facts, inputs: {}, today: '' }); } catch { continue; }
    if (showsValue(text, v)) return `shows the approved test-data value ${k} = ${raw}`;
  }
  return null;
}

/** Can assertion `i` of case `c` show obligation `o`? Deterministic; the reason is shown when it cannot. */
export function linkPlausible(o: Obligation, c: TestCase, i: number, expected?: OracleValue, inputs: Record<string, string> = {}, facts: Record<string, string | number> = {}): { ok: boolean; why: string } {
  const a = c.assertions[i]; if (!a) return { ok: false, why: 'no such assertion' };
  if (a.kind === 'httpOk' || a.kind === 'noConsoleErrors') return { ok: false, why: 'a page loading without errors shows nothing the requirement promises' };
  // wording-free checks (directive 2026-12-14b §2). A promised confirmation is shown only by the application's answer to
  // the action, never by the operation having succeeded; a changed record only by that record's own row.
  if (a.kind === 'confirmationShown') return confirms(o) && (o.kind === 'visible' || o.kind === 'outcome') && changing(c).length
    ? { ok: true, why: 'checks that the application answered the action with a confirmation' } : { ok: false, why: 'an answer to the action shows only a promised confirmation' };
  // run 3: a repeated action that does not go through shows only a promise that a duplicate is refused
  if (a.kind === 'duplicateRefused') return (o.kind === 'refusal' || o.kind === 'outcome') && promiseWords(o).some((w) => /^(duplic|twice|again|double|same|давхар|дахин|хоёр)/.test(w)) && changing(c).length >= 2
    ? { ok: true, why: 'repeats the action and checks that the second attempt does not go through' } : { ok: false, why: 'a refused repeat shows only a promise that duplicates are refused, and only when the case repeats the action' };
  if (a.kind === 'duplicateWarningShown') return (o.kind === 'refusal' || o.kind === 'visible' || o.kind === 'outcome') && promiseWords(o).some((w) => /^(warn|messag|notif|alert|already|taken|анхаар|мэдэгд|аль)/.test(w)) && changing(c).length >= 2
    ? { ok: true, why: 'repeats the action and checks that a duplicate warning is shown' } : { ok: false, why: 'a duplicate warning shows only a promised warning message, never that a second record was prevented' };
  if (a.kind === 'rowChanged') {
    if (confirms(o) || !['outcome', 'visible', 'persisted'].includes(o.kind)) return { ok: false, why: 'a changed row shows what happened to a record, not this promise' };
    const pressed = changing(c).some(({ s }) => s.op === 'click' && locName(s.target).toLowerCase().includes(a.row.toLowerCase()));
    const rec = actedRecord(c, o);
    if (!pressed && !(rec.length && contentWords(a.row).every((w) => rec.some((r) => sameWord(w, r))))) return { ok: false, why: `the row "${a.row}" is not the record the case acted on` };
    const last = Math.max(-1, ...changing(c).map(({ i: k }) => k));
    if (o.kind === 'persisted' && !c.steps.some((s, k) => k > last && s.op === 'navigate')) return { ok: false, why: 'was only seen right after the action, not after the page was opened again' };
    // a changed row shows that something happened to the record, not that it reached the promised state: the check must
    // name that state in the requirement's own words (phase 1 §3A)
    if (!a.toState?.length || !shares(a.toState.flatMap((w) => contentWords(w)), promiseWords(o))) return { ok: false, why: `a changed row alone does not show the promised state of ${a.row}; the check must look for the requirement's own words for that state` };
    return { ok: true, why: `shows that the row of the record the case acted on (${a.row}) changed to the promised state (${a.toState.join(', ')})` };
  }
  const text = assertionText(a), aw = contentWords(text).filter((w) => !GENERIC.has(w));
  const ow = promiseWords(o);
  const own = shares(aw, ow);
  if (expected) {
    if (!POSITIVE.has(a.kind) || a.kind === 'urlPath') return { ok: false, why: `only a check that shows ${expected.canonical} can show this value` };
    return showsValue(text, expected) ? { ok: true, why: `shows the independently computed value ${expected.canonical}` } : { ok: false, why: `does not show the expected value ${expected.canonical} (${expected.derivation})` };
  }
  // an approved test-data fact about this kind of value ("price.Mug" for "the same price") is an independent expected value
  const fact = o.kind === 'value' && POSITIVE.has(a.kind) && a.kind !== 'urlPath' ? factShown(o, text, facts) : null;
  if (fact) return { ok: true, why: fact };
  // the requirement's own number is an independent expected value ("The Mug costs $12.00" shown as $12.00): every amount
  // the check asserts must be written in the promise itself (phase 1.5)
  if (o.kind === 'value' && needsOracle(o) && POSITIVE.has(a.kind) && a.kind !== 'urlPath') {
    const stated = text.match(STATED) ?? [];
    if (stated.length && stated.every((m) => flat(o.span).includes(flat(m)))) return { ok: true, why: `shows the value the requirement itself states (${stated.join(', ')})` };
  }
  if (o.kind === 'value' && needsOracle(o)) return { ok: false, why: 'the expected value has no independent source (requirement, approved test data or inputs); the page alone cannot be the oracle' };
  // oracle provenance: a money amount or percentage is a value someone computed. Only a promise that states it or has an
  // independent expected value can be shown by it, never a shared word ("Mug $12.00" in a check of "every product page
  // works" is the price promise of another requirement; directive 2026-12-14b §1)
  const amounts = (text.match(AMOUNT) ?? []).filter((m) => !flat(o.span).includes(flat(m)));
  if (amounts.length) return { ok: false, why: `asserts the amount ${amounts[0]}, which this promise neither states nor has an independent expected value for` };
  // a permission is either a refusal ("members cannot open …") or an ability ("a member can borrow …")
  const negated = /\b(cannot|can ?not|must not|may not|not allowed|only|no more than|not more than)\b|боломжгүй|болохгүй|хориглон|зөвхөн/i.test(o.span);
  if (o.kind === 'refusal' || (o.kind === 'permission' && negated)) {
    if (NEGATIVE.has(a.kind)) return { ok: true, why: 'checks that the permitted outcome did not happen' };
    const refusal = REFUSAL_WORDING.some((r) => text.toLowerCase().includes(r)) || /хандах эрхгүй|зөвхөн|боломжгүй|аль хэдийн|буруу/i.test(text);
    return refusal || own ? { ok: true, why: refusal ? 'shows the application refusing' : 'shows the refused outcome in the requirement\'s own words' } : { ok: false, why: 'shows neither a refusal nor the refused outcome' };
  }
  if (!POSITIVE.has(a.kind)) return { ok: false, why: 'a check that something is absent cannot show that something happens' };
  if (o.kind === 'navigation') return a.kind === 'urlPath' || own ? { ok: true, why: 'checks where the person lands' } : { ok: false, why: 'does not check where the person lands' };
  if (o.kind === 'action' || o.kind === 'permission') {
    const acted = changing(c).some(({ s }) => s.op !== 'click' || shares(contentWords(locName(s.target)).filter((w) => !GENERIC.has(w)), ow));
    return acted || own ? { ok: true, why: 'performs the action and checks its result' } : { ok: false, why: 'does not perform the promised action' };
  }
  // the record the case created, found by the value it typed ("Test Book 1" in the catalogue after adding it)
  const created = typedBy(c, inputs).some((v) => text.toLowerCase().includes(v.toLowerCase())) && changing(c).length > 0;
  if (created && (o.kind === 'outcome' || o.kind === 'visible' || o.kind === 'persisted')) {
    const last = Math.max(-1, ...changing(c).map(({ i: k }) => k));
    if (o.kind === 'persisted' && !c.steps.some((s, k) => k > last && s.op === 'navigate')) return { ok: false, why: 'was only seen right after the action, not after the page was opened again' };
    return { ok: true, why: 'shows the record the case created, by the value it typed' };
  }
  // "sees a confirmation": the application's own answer right after the action, referring to that action ("Your appointment
  // is booked" after pressing "Book 09:00"), is the confirmation, whatever word the application uses for it
  if ((o.kind === 'visible' || o.kind === 'outcome') && confirms(o) && changing(c).length) {
    const last = Math.max(-1, ...changing(c).map(({ i: k }) => k));
    const after = !c.steps.some((s, k) => k > last && s.op === 'navigate');
    const acted = changing(c).filter(({ s }) => s.op === 'click').flatMap(({ s }) => contentWords(locName((s as { target: Locator }).target)).filter((w) => !GENERIC.has(w)));
    if (after && (shares(aw, acted) || (a.kind === 'visible' && 'role' in a.target && (a.target.role === 'status' || a.target.role === 'alert'))))
      return { ok: true, why: 'the application\'s answer right after the action refers to it' };
  }
  if (!own) return { ok: false, why: `does not look for anything the requirement names ("${o.span}")` };
  // what happened to one record must be seen on that record, not anywhere on a page that lists others ("Available" or
  // "Due back on" is true of other books too): always for a state change, and for anything checked after the case moved
  // on to another page. Right after the action the page is the action's own answer.
  const rec = actedRecord(c, o);
  const last = Math.max(-1, ...changing(c).map(({ i: k }) => k));
  const movedOn = last >= 0 && c.steps.some((s, k) => k > last && s.op === 'navigate');
  if (rec.length && (o.kind === 'outcome' || movedOn) && !rec.every((r) => contentWords(text).some((w) => sameWord(w, r))) && a.kind !== 'urlPath') return { ok: false, why: `checks the page, not the record the case acted on (${rec.join(' ')})` };
  if (o.kind === 'persisted' && last >= 0 && !movedOn) return { ok: false, why: 'was only seen right after the action, not after the page was opened again' };
  return { ok: true, why: 'checks what the requirement names' };
}

/** How strongly each failed assertion of a case speaks against a mandatory obligation, decided by code alone. A strong
 *  link is deterministic evidence: an independently computed or approved test-data value, a check on the record the case
 *  acted on, the requirement's own quoted words, or the forbidden outcome observed for a refusal. A model reviewer may
 *  withdraw a failure on a weak link; on a strong link a disagreement goes to a person instead (directive 2026-12-13 §2). */
export function failureLinks(plan: InspectionPlan, c: TestCase, failed: number[], values = oracleValues(plan)): { index: number; obligation: string | null; strong: boolean; why: string }[] {
  const obs = (plan.obligations ?? []).filter((o) => o.mandatory && c.requirementIds.includes(o.requirementId));
  const statements = plan.requirements.filter((q) => c.requirementIds.includes(q.id)).map((q) => flat(q.statement));
  return failed.map((i) => {
    const a = c.assertions[i];
    for (const o of obs) {
      const v = values.get(o.id); const expected = v && !('error' in v) ? v : undefined;
      const l = linkPlausible(o, c, i, expected, plan.syntheticValues, plan.fixtureFacts ?? {});
      if (!l.ok || !a) continue;
      const quoted = 'text' in a && typeof a.text === 'string' && a.text.length >= 4 && statements.some((s) => s.includes(flat(a.text)));
      const strong = /independently computed|approved test-data|requirement itself states/.test(l.why) || a.kind === 'textInRow' || a.kind === 'confirmationShown' || a.kind === 'rowChanged' || quoted || ((o.kind === 'refusal' || o.kind === 'permission') && NEGATIVE.has(a.kind));
      return { index: i, obligation: o.id, strong, why: strong ? `${l.why}${quoted ? ' (the requirement\'s own words)' : ''}` : l.why };
    }
    return { index: i, obligation: null, strong: false, why: 'linked to no mandatory obligation' };
  });
}

export interface ObligationStatus { id: string; text: string; mandatory: boolean; covered: boolean; by?: string; why: string; expected?: string }

/** Expected values of a plan's obligations (computed here, never taken from a model or the page). */
export function oracleValues(plan: InspectionPlan): Map<string, OracleValue | { error: string }> {
  const out = new Map<string, OracleValue | { error: string }>();
  for (const o of plan.obligations ?? []) {
    if (!o.oracle) continue;
    const q = plan.requirements.find((r) => r.id === o.requirementId);
    try { out.set(o.id, evaluateOracle(o.oracle, { requirement: q?.statement ?? '', fixtures: plan.fixtureFacts ?? {}, inputs: plan.syntheticValues, today: plan.oracleDate ?? '' })); }
    catch (e) { out.set(o.id, { error: (e as Error).message }); }
  }
  return out;
}

/** For one requirement: which obligations passing cases actually show. A requirement can only pass when every mandatory
 *  obligation is covered by a passing, plausible assertion. */
export function obligationCoverage(q: Requirement, plan: InspectionPlan, caseStatus: Map<string, Result>, values = oracleValues(plan)): ObligationStatus[] {
  const obs = (plan.obligations ?? []).filter((o) => o.requirementId === q.id);
  const cases = plan.cases.filter((c) => !c.explore && c.requirementIds.includes(q.id) && caseStatus.get(c.id) === 'PASS');
  return obs.map((o) => {
    const v = values.get(o.id);
    if (v && 'error' in v) return { id: o.id, text: o.text, mandatory: o.mandatory, covered: false, why: `no independent expected value: ${v.error}` };
    if (o.evidence !== 'browser') return { id: o.id, text: o.text, mandatory: o.mandatory, covered: false, why: `needs ${o.evidence} evidence` };
    let why = cases.length ? 'no passing check shows it' : 'no check passed';
    for (const c of cases) for (let i = 0; i < c.assertions.length; i++) {
      const l = linkPlausible(o, c, i, v as OracleValue | undefined, plan.syntheticValues, plan.fixtureFacts ?? {});
      if (l.ok) return { id: o.id, text: o.text, mandatory: o.mandatory, covered: true, by: `${c.id}#${i + 1}`, why: l.why, ...(v ? { expected: (v as OracleValue).canonical } : {}) };
      why = l.why;
    }
    return { id: o.id, text: o.text, mandatory: o.mandatory, covered: false, why, ...(v ? { expected: (v as OracleValue).canonical } : {}) };
  });
}

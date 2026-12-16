// Promise coverage — the deterministic gate between "the steps ran" and "the requirement works".
//
// A requirement usually promises more than one observable thing: "the customer books an appointment **and sees a
// confirmation**" promises a stored booking *and* a visible confirmation. The held-out benchmark showed passes where
// the case proved only the easy half (a booking happened) while the promised signal (the confirmation) was never
// asserted. Such a case is evidence of something, but not of the requirement, so it may not end as PASS.
//
// This module reads the requirement's own words only. It never looks at the page under test: an expected value taken
// from the element being judged is circular, and `circularExpectations` below reports exactly that case.
import type { Assertion, TestCase } from './types.js';

export interface Promise_ {
  /** the word the requirement used, for the report ("confirmation") */
  word: string;
  kind: 'signal' | 'message' | 'refusal' | 'value' | 'destination';
}

const CLEAN = (s: string) => s.toLowerCase().replace(/[^a-z0-9%$./\- ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Observable things a requirement can promise. Only words a browser check could actually look for. */
const SIGNALS = ['confirmation', 'confirmed', 'receipt', 'invoice', 'summary', 'ticket', 'reference', 'badge', 'status', 'banner', 'warning', 'error', 'success'];
const MESSAGES = ['email', 'e-mail', 'mail', 'notification', 'notified', 'sms', 'message', 'reminder', 'alert'];
const REFUSALS = ['cannot', 'can not', 'must not', 'may not', 'not allowed', 'refused', 'rejected', 'prevented', 'blocked', 'denied', 'forbidden', 'no longer'];
/** Wording an application uses when it refuses — enough to show a refusal without a negative assertion. */
export const REFUSAL_WORDING = ['no longer', 'not available', 'unavailable', 'already', 'taken', 'cannot', 'can not', 'not allowed', 'refused', 'rejected', 'denied', 'forbidden', 'sorry', 'invalid', 'error', 'do not have access', 'no access', 'not permitted',
  // Mongolian (run 3): already, duplicate, refused, not allowed, not permitted
  'аль хэдийн', 'давхард', 'татгалз', 'хориотой', 'зөвшөөрөхгүй', 'зөвшөөрөгдөхгүй'];
/** Wording of a refusal that is about the record being taken or repeated (run 4 P0): only this can show a duplicate rule
 *  from the answer alone. Generic failure words ("error", "sorry", "denied", "try again") never can. */
export const DUPLICATE_WORDING = ['already', 'no longer available', 'not available', 'unavailable', 'taken', 'duplicate', 'exists', 'in use', 'fully booked', 'twice',
  'аль хэдийн', 'давхард', 'давхар', 'эзэлсэн', 'дүүрсэн', 'сул биш'];
/** Wording an application uses when an action went through. Every confirmation needs it (run 3, founder decision: a new
 *  message that does not say the action went through, or a status label, is no confirmation). Generic success words,
 *  never the wording of a particular application. */
export const CONFIRMATION_WORDING = ['confirm', 'success', 'thank', 'booked', 'reserved', 'scheduled', 'saved', 'created', 'added', 'placed', 'submitted', 'received', 'sent', 'updated', 'done', 'complete', 'cancelled', 'canceled', 'removed', 'deleted',
  'баталгаа', 'амжилттай', 'хадгалагд', 'захиалагд', 'илгээгд', 'цуцлагд', 'нэмэгд', 'бүртгэгд'];
/** Wording of an answer that is not a confirmation: a refusal or an error. */
export const NOT_CONFIRMATION = [...REFUSAL_WORDING, 'wrong', 'fail', 'could not', 'not saved', 'try again', 'буруу', 'алдаа', 'боломжгүй', 'амжилтгүй'];
const DESTINATIONS = ['dashboard', 'reports', 'report', 'history', 'overview', 'profile', 'settings', 'basket', 'checkout'];

/** The stem a promise and an assertion have to share: "confirmation" and "confirmed" are the same promise. */
export const promiseStem = (w: string) => w.replace(/[^a-z0-9]/g, '').slice(0, 6);

/**
 * The observable promises inside one requirement statement.
 * Conservative on purpose: a word only becomes a promise when the requirement really uses it, because every promise
 * the checks do not cover turns a PASS into "not verified".
 */
export function observablePromises(statement: string): Promise_[] {
  const s = CLEAN(statement);
  const out: Promise_[] = [];
  const add = (word: string, kind: Promise_['kind']) => {
    if (!out.some((p) => promiseStem(p.word) === promiseStem(word))) out.push({ word, kind });
  };

  for (const w of SIGNALS) if (new RegExp(`\\b${w}\\b`).test(s)) add(w, 'signal');
  for (const w of MESSAGES) if (new RegExp(`\\b${w}\\b`).test(s)) add(w, 'message');
  for (const w of REFUSALS) if (s.includes(w)) { add(w, 'refusal'); break; }      // one refusal promise is enough
  // "the reports page", "their order history" — a named destination the requirement says the person reaches. Quoted
  // text names a control or a message (After "Save report" …), never a place the person reaches (run 3 benchmark)
  const unquoted = CLEAN(statement.replace(/["“”«»][^"“”«»]{1,80}["“”«»]/g, ' '));
  for (const w of DESTINATIONS) if (new RegExp(`\\b${w}\\b`).test(unquoted)) { add(w, 'destination'); break; }
  // a number the requirement itself states ("3 items", "$12.00", "30 days") is an expected value, not a page detail
  for (const m of s.matchAll(/(?:^|\s)(\$?\d+(?:[.,]\d+)?%?)(?=\s|$)/g)) add(m[1]!, 'value');
  return out;
}

const assertionWords = (a: Assertion): string => {
  switch (a.kind) {
    case 'textPresent': case 'textAbsent': return CLEAN(a.text);
    case 'textInRow': return CLEAN(`${a.row} ${a.text}`);
    case 'urlPath': return CLEAN(a.equals);
    case 'visible': case 'notVisible': return CLEAN('role' in a.target ? a.target.name : 'label' in a.target ? a.target.label : 'text' in a.target ? a.target.text : '');
    // the wording-free checks look for exactly what they are named after (phase 5 kit: a passing confirmationShown was
    // reported as "none of them looks for confirmation")
    case 'confirmationShown': return 'confirmation confirmed confirm';
    case 'duplicateRefused': return 'duplicate twice again refused';
    case 'duplicateWarningShown': return 'duplicate already taken warning message';
    case 'rowChanged': return CLEAN(`${a.row} ${(a.toState ?? []).join(' ')}`);
    default: return '';
  }
};
const isNegative = (a: Assertion) => a.kind === 'textAbsent' || a.kind === 'notVisible';

/** Promises of `statement` that none of `assertions` looks for. An empty list means the checks cover what was promised. */
export function uncoveredPromises(statement: string, assertions: readonly Assertion[]): Promise_[] {
  const words = assertions.map(assertionWords).filter(Boolean).map((w) => w.replace(/[^a-z0-9 ]/g, ''));
  const anyNegative = assertions.some(isNegative);
  return observablePromises(statement).filter((p) => {
    // A refusal is shown either by checking that the success signal did NOT appear, or by the application's own
    // refusal wording ("no longer available", "already booked"). Both follow from the requirement; neither is assumed.
    if (p.kind === 'refusal') return !anyNegative && !words.some((w) => REFUSAL_WORDING.some((r) => w.includes(r)));
    const stem = promiseStem(p.word);
    return !words.some((w) => w.includes(stem));
  });
}

/**
 * Expected values the case copied from the very thing it judges.
 * The site inventory is what exploration read from the application, so a literal that appears there but nowhere in the
 * requirement was taken from the page under test: asserting it proves only that the page still says what it said.
 */
export function circularExpectations(c: TestCase, requirementText: string, pageText: string): string[] {
  const req = CLEAN(requirementText), page = CLEAN(pageText);
  const out: string[] = [];
  for (const a of c.assertions) {
    if (a.kind !== 'textPresent') continue;
    const lit = CLEAN(a.text);
    // only value-like literals are circular; a plain word ("Confirmed") is the application's own vocabulary and fine
    if (!/\d/.test(lit) || lit.length < 2) continue;
    if (req.includes(lit)) continue;                  // the requirement states it: a real expectation
    if (page.includes(lit) && !out.includes(a.text)) out.push(a.text);
  }
  return out;
}

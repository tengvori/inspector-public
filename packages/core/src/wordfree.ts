// Wording-free checks added by code (directive 2026-12-14b §2).
//
// Two misses of the 2026-12-14 targeted run had the same root: the planner had to guess how the application says
// something. A booking confirmation the inventory never showed was not checked at all, and a booked time was looked for
// under the word "Booked" while the application said something else. Both are now checked without guessing words:
//   - a mandatory confirmation promise no assertion can show gets a case of its own: the steps of a case that performs
//     the action, up to and including the action, then confirmationShown. The confirmation is judged apart from the
//     business operation; that the operation succeeded is never taken as the confirmation.
//   - a case whose outcome wording was assumed (assumptionKind discoverability) and that checks the acted record's row
//     gets a sibling that checks the row changed (rowChanged), with no assumption.
// The added cases are derived from cases the policy already accepted; each one is kept only if the plan with it still
// passes the policy for the grant (for example, a granted control's approved press count).
import { changesData } from './state.js';
import { confirms, contentWords, linkPlausible, oracleValues, promiseWords } from './obligations.js';
import { validatePlan } from './policy.js';
import type { InspectionPlan, Locator, ScopeGrant, TestCase } from './types.js';

export interface WordFreeAddition { caseId: string; from: string; kind: 'confirmation' | 'row'; why: string }

const name = (l: Locator) => ('role' in l ? l.name : 'label' in l ? l.label : 'text' in l ? l.text : l.testId);
const isAction = (s: TestCase['steps'][number]) => s.op === 'fill' || s.op === 'select' || (s.op === 'click' && 'role' in s.target && s.target.role === 'button');
const freeId = (taken: Set<string>, base: string, suffix: string) => { let id = `${base}${suffix}`; for (let k = 2; taken.has(id); k++) id = `${base}${suffix}${k}`; taken.add(id); return id; };

export function wordFreeChecks(plan: InspectionPlan, grant: ScopeGrant): { plan: InspectionPlan; added: WordFreeAddition[] } {
  const values = oracleValues(plan);
  const taken = new Set(plan.cases.map((c) => c.id));
  const added: WordFreeAddition[] = [];
  const cases = [...plan.cases];
  const keep = (c: TestCase, a: Omit<WordFreeAddition, 'caseId'>) => {
    try { validatePlan({ ...plan, cases: [...cases, c] }, grant); } catch { taken.delete(c.id); return; }
    cases.push(c); added.push({ caseId: c.id, ...a });
  };
  // a confirmation promise no assertion shows yet
  for (const o of (plan.obligations ?? []).filter((x) => x.mandatory && x.evidence === 'browser' && (x.kind === 'visible' || x.kind === 'outcome') && confirms(x))) {
    const own = cases.filter((c) => !c.explore && c.requirementIds.includes(o.requirementId));
    const v = values.get(o.id); const expected = v && !('error' in v) ? v : undefined;
    if (own.some((c) => !c.assumption && c.assertions.some((_, i) => linkPlausible(o, c, i, expected, plan.syntheticValues, plan.fixtureFacts ?? {}).ok))) continue;
    const src = [...own].sort((a, b) => Number(!!a.assumption) - Number(!!b.assumption)).find((c) => c.steps.some(isAction));
    if (!src) continue;
    const last = lastAction(src);
    keep({ id: freeId(taken, src.id, 'k'), requirementIds: [o.requirementId], title: `${src.title.slice(0, 100)} (confirmation shown)`, ...(src.role ? { role: src.role } : {}),
      ...(src.preconditions ? { preconditions: src.preconditions } : {}), ...(src.resources ? { resources: src.resources } : {}),
      steps: src.steps.slice(0, last + 1), assertions: [{ kind: 'confirmationShown' }], covers: [{ obligation: o.id, assertions: [0] }] },
      { from: src.id, kind: 'confirmation', why: `${o.id} promises a confirmation no assertion shows; checked as the application's own answer right after the action of ${src.id}` });
  }
  // an assumed wording for the acted record's row
  for (const c of plan.cases.filter((x) => !x.explore && x.assumption && x.assumptionKind === 'discoverability' && changesData(x))) {
    const pressed = c.steps.filter((s): s is Extract<TestCase['steps'][number], { op: 'click' }> => s.op === 'click').map((s) => name(s.target).toLowerCase());
    const rows = [...new Set(c.assertions.flatMap((a) => (a.kind === 'textInRow' && pressed.some((p) => p.includes(a.row.toLowerCase())) ? [a.row] : [])))];
    if (!rows.length) continue;
    // the promised state in the requirement's own words: the outcome promises of its obligations, without the record itself
    const promised = (plan.obligations ?? []).filter((o) => c.requirementIds.includes(o.requirementId) && ['outcome', 'visible', 'persisted'].includes(o.kind) && !confirms(o)).flatMap((o) => promiseWords(o));
    const toState = (row: string) => [...new Set(promised.filter((w) => !contentWords(row).includes(w) && !pressed.some((p) => contentWords(p).includes(w))))].slice(0, 8);
    keep({ id: freeId(taken, c.id, 'w'), requirementIds: c.requirementIds, title: `${c.title.slice(0, 100)} (row changes)`, ...(c.role ? { role: c.role } : {}),
      ...(c.preconditions ? { preconditions: c.preconditions } : {}), ...(c.resources ? { resources: c.resources } : {}),
      steps: c.steps, assertions: rows.map((row) => ({ kind: 'rowChanged' as const, row, ...(toState(row).length ? { toState: toState(row) } : {}) })) },
      { from: c.id, kind: 'row', why: `${c.id} assumed how the application words the outcome (${c.assumption!.slice(0, 120)}); the sibling checks that the row of ${rows.join(', ')} changed, without assuming words` });
  }
  return { plan: { ...plan, cases }, added };
}

/** Index of the last data-changing step of a case. */
function lastAction(c: TestCase): number { let last = -1; c.steps.forEach((s, i) => { if (isAction(s)) last = i; }); return last; }

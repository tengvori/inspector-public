// Test state management (deterministic). Cases run against one application, and what one case changes stays changed:
// the blind library run lost 15 of 49 rows that way (a borrowed book's button was gone for the next case; a returned
// overdue book emptied the fees page). A fresh browser context does not give fresh server data.
//
// The lifecycle per case is: prepare (approved reset of a controlled test environment) → verify the starting state
// (preconditions) → act → observe → assert → keep evidence → clean up → verify the clean-up. This module decides the
// order, finds cases whose starting state another case may have changed, and says when a result cannot be trusted.
// The executor performs resets; only an approved hook on a test environment may reset anything, never production data.
import type { CaseObservation, InspectionPlan, Locator, TestCase } from './types.js';

const name = (l: Locator) => ('role' in l ? l.name : 'label' in l ? l.label : 'text' in l ? l.text : l.testId);
/** Does the case (possibly) change data? Typing, choosing or pressing a button can; opening pages and links cannot. */
export const changesData = (c: TestCase): boolean => (c.resources ?? []).some((r) => r.access === 'change')
  || c.steps.some((s) => s.op === 'fill' || s.op === 'select' || (s.op === 'click' && 'role' in s.target && s.target.role === 'button'));

const key = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Resources a case touches: what it declares, plus records its controls name. A button that names one record ("Borrow
 *  Night Garden", "Cancel 09:00") or a chosen option ("09:00") is a record; a generic button ("Confirm booking") is not.
 *  Two cases pressing "Borrow Night Garden" conflict even if neither declared it. */
export function resourcesOf(c: TestCase): { name: string; access: 'read' | 'change' }[] {
  const out = new Map<string, 'read' | 'change'>();
  for (const r of c.resources ?? []) { const k = key(r.name); if (k) out.set(k, out.get(k) === 'change' ? 'change' : r.access); }
  for (const s of c.steps) {
    if (s.op === 'click' && 'role' in s.target && s.target.role === 'button') { const k = key(name(s.target)); if (k.split(' ').length >= 3 || /\d/.test(k)) out.set(`control ${k}`, 'change'); }
    if (s.op === 'select') out.set(`option ${key(s.option)}`, 'change');
  }
  return [...out].map(([n, access]) => ({ name: n, access }));
}
/** Model-proposed cases (AI…, EX…) must declare what they touch; an approved hand-written plan is judged by overlaps only. */
const proposed = (c: TestCase) => /^(AI|EX)\d/.test(c.id);

export interface StateConflict { caseId: string; after: string; resource: string }
/**
 * Cases whose starting state an earlier case in `order` may have changed, when the environment cannot be reset between
 * them: an earlier case changed a resource this case reads or changes, or (undeclared) an earlier case changed data at
 * all and this case declared no resources — then nothing shows it is unaffected.
 */
export function stateConflicts(order: TestCase[]): StateConflict[] {
  const out: StateConflict[] = [];
  const changed: { caseId: string; names: string[]; declared: boolean; proposed: boolean }[] = [];
  for (const c of order.filter((x) => !x.explore)) {
    const mine = resourcesOf(c);
    for (const prev of changed) {
      const hit = mine.find((r) => prev.names.includes(r.name));
      if (hit) { out.push({ caseId: c.id, after: prev.caseId, resource: hit.name }); break; }
      if ((proposed(c) && !c.resources?.length) || (prev.proposed && !prev.declared)) { out.push({ caseId: c.id, after: prev.caseId, resource: 'undeclared data the earlier case changed' }); break; }
    }
    if (changesData(c)) changed.push({ caseId: c.id, names: mine.filter((r) => r.access === 'change').map((r) => r.name), declared: !!c.resources?.length, proposed: proposed(c) });
  }
  return out;
}

/** Run order: explicit dependencies first (cycles are refused by the policy), then read-only cases before cases that
 *  change data, otherwise in the proposed order. */
export function orderCases(cases: TestCase[]): TestCase[] {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const ranked = [...cases].sort((a, b) => Number(changesData(a)) - Number(changesData(b)));
  const out: TestCase[] = []; const seen = new Set<string>();
  const visit = (c: TestCase, stack: Set<string>) => {
    if (seen.has(c.id) || stack.has(c.id)) return;
    stack.add(c.id);
    for (const d of c.dependsOn ?? []) { const dc = byId.get(d); if (dc) visit(dc, stack); }
    seen.add(c.id); out.push(c);
  };
  for (const c of ranked) visit(c, new Set());
  return out;
}

/** Dependency cycle in the plan's cases, if any (refused by the policy). */
export function dependencyCycle(cases: TestCase[]): string[] | null {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const state = new Map<string, 1 | 2>();
  const walk = (id: string, path: string[]): string[] | null => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return [...path, id];
    state.set(id, 1);
    for (const d of byId.get(id)?.dependsOn ?? []) { const r = walk(d, [...path, id]); if (r) return r; }
    state.set(id, 2); return null;
  };
  for (const c of cases) { const r = walk(c.id, []); if (r) return r; }
  return null;
}

/** Why a case's result cannot be trusted because of its starting state, or null. Used by the verifier. */
export function stateDoubt(c: TestCase, attempt: CaseObservation | undefined, plan: InspectionPlan, conflicts: StateConflict[]): string | null {
  if (attempt?.startState && !attempt.startState.met) return `the starting state was not as the check requires (${attempt.startState.detail}); this is not a finding about the software`;
  if (attempt?.unknownWrite) return `the check tried to change data outside the approved write paths (${attempt.unknownWrite}); the request was refused, so this is not a finding about the software`;
  if (attempt?.stateChanged) return `the data changed during a check that sent no approved change (${attempt.stateChanged}); its result is not used and the change is reported`;
  if (attempt?.isolated) return null;
  const k = conflicts.find((x) => x.caseId === c.id);
  if (!k) return null;
  return `case ${k.after} ran first and may have changed ${k.resource}; no approved reset${plan.state ? ' succeeded' : ' was available'} between them, so the result may describe that change instead of the software`;
}

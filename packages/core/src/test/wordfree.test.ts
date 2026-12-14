// Wording-free checks (directive 2026-12-14b §2), deterministic, no model. Replays the two non-policy misses of the
// 2026-12-14 targeted run with their recorded shapes: clinic C1 (a confirmation no case looked for) and clinic C4 (a
// booked time looked for under the assumed word "Booked").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failureLinks, linkPlausible, verify, wordFreeChecks, type CaseObservation, type InspectionPlan, type Obligation, type Observations, type ScopeGrant, type TestCase } from '../index.js';

const O = 'http://127.0.0.1:9';
const grant: ScopeGrant = { id: 'G', version: 1, origins: [O], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 5, maxRequests: 100, maxSteps: 60, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true };
const req = (id: string, statement: string) => ({ id, statement, importance: 'important' as const, source: { kind: 'buyer_answer' as const }, method: 'browser' as const });
const OBL: Obligation[] = [
  { id: 'C1.1', requirementId: 'C1', span: 'A signed-in patient can book a free time', text: '', kind: 'permission', mandatory: true, evidence: 'browser', origin: 'ai' },
  { id: 'C1.2', requirementId: 'C1', span: 'sees a confirmation', text: '', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'ai' },
  { id: 'C4.1', requirementId: 'C4', span: 'Booked times are shown as taken in the schedule.', text: '', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'ai' },
];
const plan = (cases: TestCase[]): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'clinic', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [req('C1', 'A signed-in patient can book a free time and sees a confirmation.'), req('C4', 'Booked times are shown as taken in the schedule.')],
  access: [{ role: 'patient', loginPath: '/login', allowed: [], denied: [], crawl: true }], obligations: OBL, cases });
const bookThenReload: TestCase['steps'] = [{ op: 'navigate', path: '/schedule' }, { op: 'click', target: { role: 'button', name: 'Book 10:00' } }, { op: 'navigate', path: '/schedule' }];
// clinic-dev-seeded-a C1: the planner checked the booking, never the confirmation (the inventory showed none)
const C1case: TestCase = { id: 'AI2', requirementIds: ['C1'], role: 'patient', title: 'Patient books 10:00', steps: bookThenReload, assertions: [{ kind: 'notVisible', target: { role: 'button', name: 'Book 10:00' } }] };
// clinic-dev-seeded-b C4 (AI3r1): the wording of a taken time was assumed
const C4case: TestCase = { id: 'AI3r1', requirementIds: ['C4'], role: 'patient', title: 'Booked time shows as taken', steps: bookThenReload,
  assertions: [{ kind: 'textInRow', row: '10:00', text: 'Booked' }], assumption: 'How a taken time is shown is not stated. It is assumed it shows the text \'Booked\' in its row.', assumptionKind: 'discoverability' };
// every case starts from the approved reset (isolated), as in the evaluation runs
const att = (c: TestCase, observed: (boolean | null)[], detail = 'x'): CaseObservation => ({ caseId: c.id, attempt: 1, completed: true, isolated: true, consoleErrors: [], finalUrl: O + '/schedule', finalStatus: 200, pageText: '10:00 Free',
  assertions: observed.map((v, index) => ({ index, observed: v, detail, ...(v === false ? { evidence: 'E1' } : {}) })) });
const obs = (cases: CaseObservation[]): Observations => ({ jobId: 'J', grantId: 'G', grantVersion: 1, planDigest: 'd', startedAt: '', finishedAt: '', browser: 'chromium', stopReason: 'completed', pages: [], notVisited: [], steps: [], cases: cases.flatMap((c) => [c, { ...c, attempt: 2 }]), evidence: [], requestCount: 1 });

test('a confirmation promise no assertion shows gets a case of its own: the action, then the application\'s answer', () => {
  const r = wordFreeChecks(plan([C1case]), grant);
  assert.equal(r.added.length, 1);
  const k = r.plan.cases.find((c) => c.id === 'AI2k')!;
  assert.deepEqual(k.steps, bookThenReload.slice(0, 2), 'ends right after the action, before the page is reopened');
  assert.deepEqual(k.assertions, [{ kind: 'confirmationShown' }]); assert.deepEqual(k.requirementIds, ['C1']); assert.equal(k.role, 'patient');
  assert.equal(linkPlausible(OBL[1]!, k, 0).ok, true);
  assert.equal(linkPlausible(OBL[0]!, k, 0).ok, false, 'an answer shows only the confirmation, not the booking');
  // no answer to an accepted booking: C1 fails on that check alone, with deterministic evidence
  const p = r.plan;
  const v = verify(p, obs([att(C1case, [true]), att(k, [false], 'the action was accepted (POST /schedule/book answered HTTP 200) but no confirmation appeared')]));
  assert.equal(v.requirements.find((x) => x.requirementId === 'C1')!.status, 'FAIL');
  assert.deepEqual(v.findings.map((f) => [f.caseId, f.requirementIds]), [['AI2k', ['C1']]]);
  assert.equal(failureLinks(p, k, [0])[0]!.strong, true);
  // with an answer, the confirmation is shown
  const ok = verify(p, obs([att(C1case, [true]), att(k, [true])]));
  assert.ok(ok.requirements.find((x) => x.requirementId === 'C1')!.obligations!.find((o) => o.id === 'C1.2')!.covered);
});

test('a confirmation already shown by a grounded assertion adds nothing; an assumed one still gets the wording-free case', () => {
  const shown: TestCase = { ...C1case, steps: bookThenReload.slice(0, 2), assertions: [{ kind: 'textPresent', text: 'Your appointment is booked' }] };
  assert.equal(wordFreeChecks(plan([shown]), grant).added.length, 0);
  assert.equal(wordFreeChecks(plan([{ ...shown, assumption: 'the confirmation wording is assumed', assumptionKind: 'discoverability' }]), grant).added.length, 1);
});

test('an assumed row wording gets a sibling that checks the acted record\'s row changed, without assuming words', () => {
  const r = wordFreeChecks(plan([C4case]), grant);
  const w = r.plan.cases.find((c) => c.id === 'AI3r1w')!;
  assert.deepEqual(w.assertions, [{ kind: 'rowChanged', row: '10:00', toState: ['booked', 'times', 'taken', 'schedule'] }], 'names the promised state in the requirement own words');
  assert.equal(w.assumption, undefined); assert.deepEqual(w.steps, bookThenReload);
  assert.equal(linkPlausible(OBL[2]!, w, 0).ok, true);
  // phase 1 §3A: a changed row without the promised state's words is no evidence of success
  const bare = { ...w, assertions: [{ kind: 'rowChanged' as const, row: '10:00' }] };
  assert.equal(linkPlausible(OBL[2]!, bare, 0).ok, false); assert.match(linkPlausible(OBL[2]!, bare, 0).why, /does not show the promised state/);
  assert.equal(linkPlausible(OBL[2]!, { ...w, assertions: [{ kind: 'rowChanged' as const, row: '10:00', toState: ['cancelled'] }] }, 0).ok, false, 'a state the requirement does not name');
  assert.equal(linkPlausible(OBL[1]!, { ...w, requirementIds: ['C1'] }, 0).ok, false, 'a changed row is not a confirmation');
  // the row did not change after the accepted booking: C4 fails on the sibling; the assumed wording stays unconfirmed
  const v = verify(r.plan, obs([att(C4case, [false]), att(w, [false], 'a data change was accepted but the row for "10:00" still reads "10:00 Free Book 10:00"')]));
  assert.equal(v.requirements.find((x) => x.requirementId === 'C4')!.status, 'FAIL');
  assert.deepEqual(v.findings.map((f) => f.caseId), ['AI3r1w']);
  // the row changed: C4 is shown without the assumed word
  const pass = verify(r.plan, obs([att(C4case, [false]), att(w, [true])]));
  assert.equal(pass.requirements.find((x) => x.requirementId === 'C4')!.status, 'PASS');
});

test('a row the case did not act on links to nothing and gets no sibling', () => {
  const other: TestCase = { ...C4case, id: 'X', assumption: undefined, assumptionKind: undefined, assertions: [{ kind: 'rowChanged', row: '14:00' }] };
  assert.equal(linkPlausible(OBL[2]!, other, 0).ok, false);
  assert.equal(wordFreeChecks(plan([{ ...C4case, assertions: [{ kind: 'textInRow', row: '14:00', text: 'Free' }] }]), grant).added.length, 0);
});

test('an added case that the policy would refuse for the grant is not added', () => {
  const r = wordFreeChecks(plan([{ ...C1case, role: 'staff' }]), grant);
  assert.equal(r.added.length, 0, 'unknown test role: the derived case fails the policy and is left out');
});

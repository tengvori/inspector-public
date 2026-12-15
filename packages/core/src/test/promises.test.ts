// Regression tests for the false passes the held-out benchmark produced (docs/INSPECTOR_AI_MISSED_DEFECT_ANALYSIS.md):
//   · "sees a confirmation" passed while no check looked for a confirmation (oracle too weak)
//   · an expected number was copied from the page under judgment (circular oracle)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circularExpectations, observablePromises, uncoveredPromises, verify, type Assertion, type InspectionPlan, type Observations, type TestCase } from '../index.js';

const obsFor = (caseId: string, results: boolean[]): Observations => ({
  jobId: 'j', grantId: 'G', grantVersion: 1, planDigest: 'x', startedAt: '', finishedAt: '', browser: '', stopReason: 'completed',
  pages: [], notVisited: [], steps: [], evidence: [], requestCount: 0,
  cases: [1, 2].map((attempt) => ({ caseId, attempt, completed: true, consoleErrors: [], finalUrl: '/x', finalStatus: 200,
    assertions: results.map((observed, index) => ({ index, observed, detail: '', evidence: 'E-final' })) })),
});
const planFor = (statement: string, assertions: Assertion[]): InspectionPlan => ({
  schema: 'tengvori.plan/1', projectId: 'P', revision: 1,
  requirements: [{ id: 'R1', statement, importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }],
  cases: [{ id: 'C1', requirementIds: ['R1'], title: 'book', steps: [{ op: 'navigate', path: '/book' }], assertions }],
  websiteCheck: { enabled: false, viewports: [] }, syntheticValues: {},
});

test('promises: a requirement names the signals a check has to look for', () => {
  assert.deepEqual(observablePromises('The customer books an appointment and sees a confirmation.').map((p) => p.word), ['confirmation']);
  assert.deepEqual(observablePromises('The customer receives an email with the booking details.').map((p) => p.word), ['email']);
  assert.ok(observablePromises('A patient cannot book the same slot twice.').some((p) => p.kind === 'refusal'));
  assert.ok(observablePromises('Staff see the reports page.').some((p) => p.kind === 'destination'));
  assert.deepEqual(observablePromises('Nothing observable here at all.'), [], 'no words invented');
});

test('coverage: proving half the sentence is not evidence for the other half', () => {
  const stmt = 'The customer books an appointment and sees a confirmation.';
  assert.deepEqual(uncoveredPromises(stmt, [{ kind: 'visible', target: { role: 'button', name: 'Cancel' } }, { kind: 'httpOk' }]).map((p) => p.word), ['confirmation']);
  assert.deepEqual(uncoveredPromises(stmt, [{ kind: 'textPresent', text: 'Booking confirmed' }]), [], 'the promised signal is checked');
  assert.deepEqual(uncoveredPromises('A patient cannot book the same slot twice.', [{ kind: 'httpOk' }]).map((p) => p.kind), ['refusal']);
  assert.deepEqual(uncoveredPromises('A patient cannot book the same slot twice.', [{ kind: 'textAbsent', text: 'Booking confirmed' }]), [], 'a refusal needs a negative check, and has one');
});

test('verify: a requirement whose promised signal nothing looked for is not a PASS', () => {
  const weak = verify(planFor('The customer books an appointment and sees a confirmation.',
    [{ kind: 'visible', target: { role: 'button', name: 'Cancel' } }]), obsFor('C1', [true]));
  assert.equal(weak.requirements[0]!.status, 'INCONCLUSIVE');
  assert.match(weak.requirements[0]!.reason, /confirmation/);

  const full = verify(planFor('The customer books an appointment and sees a confirmation.',
    [{ kind: 'textPresent', text: 'Your booking is confirmed' }]), obsFor('C1', [true]));
  assert.equal(full.requirements[0]!.status, 'PASS', 'a check that covers the promise still passes');

  const failing = verify(planFor('The customer books an appointment and sees a confirmation.',
    [{ kind: 'visible', target: { role: 'button', name: 'Cancel' } }]), obsFor('C1', [false]));
  assert.equal(failing.requirements[0]!.status, 'FAIL', 'coverage only guards a pass, never hides a reproduced failure');

  // a failure with no recorded evidence (no screenshot, no page text) is never reported as a defect
  const bare = obsFor('C1', [false]); for (const c of bare.cases) for (const a of c.assertions) delete a.evidence;
  const noEvidence = verify(planFor('The customer books an appointment and sees a confirmation.', [{ kind: 'visible', target: { role: 'button', name: 'Cancel' } }]), bare);
  assert.equal(noEvidence.requirements[0]!.status, 'INCONCLUSIVE'); assert.equal(noEvidence.findings.length, 0);
  // landing on "not found" does not show a business rule failed in the claimed way
  const nf = obsFor('C1', [false]); for (const c of nf.cases) c.finalStatus = 404;
  assert.equal(verify(planFor('The customer books an appointment and sees a confirmation.', [{ kind: 'textPresent', text: 'Booking confirmed' }]), nf).requirements[0]!.status, 'INCONCLUSIVE');
  assert.equal(verify(planFor('Every product has a working page.', [{ kind: 'httpOk' }]), nf).requirements[0]!.status, 'FAIL', 'unless the check is about the page being available');
  // a server error is a transport or availability problem, not a business failure, unless availability is the point
  const se = obsFor('C1', [false]); for (const c of se.cases) c.finalStatus = 502;
  const s5 = verify(planFor('The customer books an appointment and sees a confirmation.', [{ kind: 'textPresent', text: 'Booking confirmed' }]), se).requirements[0]!;
  assert.equal(s5.status, 'INCONCLUSIVE'); assert.match(s5.reason, /server error \(HTTP 502\).*transport or availability/);
  assert.equal(verify(planFor('Every product has a working page.', [{ kind: 'httpOk' }]), se).requirements[0]!.status, 'FAIL');
});

test('assumptions: an unknown place or wording of a stated outcome is not a question for the buyer', () => {
  const o = obsFor('C1', [false]);
  const disc = planFor('The customer books an appointment and sees a confirmation.', [{ kind: 'textPresent', text: 'Booking confirmed' }]);
  disc.cases[0]!.assumption = 'the confirmation says "Booking confirmed"'; disc.cases[0]!.assumptionKind = 'discoverability';
  const r = verify(disc, o).requirements[0]!;
  assert.equal(r.status, 'INCONCLUSIVE'); assert.match(r.reason, /the application's own signal was not found/); assert.doesNotMatch(r.reason, /buyer/);
  disc.cases[0]!.assumptionKind = 'interpretation';
  assert.match(verify(disc, o).requirements[0]!.reason, /needs the buyer's confirmation/);
});

test('circular expectations: an expected value read from the page under judgment', () => {
  const c = (assertions: Assertion[]): TestCase => ({ id: 'C1', requirementIds: ['R1'], title: 't', steps: [{ op: 'navigate', path: '/jobs' }], assertions });
  const page = 'Active jobs: 3\nOpen orders: 12';
  assert.deepEqual(circularExpectations(c([{ kind: 'textPresent', text: 'Active jobs: 3' }]), 'Staff see the number of open jobs.', page), ['Active jobs: 3']);
  assert.deepEqual(circularExpectations(c([{ kind: 'textPresent', text: 'Active jobs: 3' }]), 'The page shows Active jobs: 3 for staff.', page), [], 'the requirement itself states the value');
  assert.deepEqual(circularExpectations(c([{ kind: 'textPresent', text: 'Confirmed' }]), 'Staff see the number of open jobs.', page), [], 'a word is the application vocabulary, not a copied value');
});

test('a wording-free check covers the promise it is named after: confirmationShown covers "confirmation", rowChanged the state words', () => {
  assert.deepEqual(uncoveredPromises('After booking, the patient must see a confirmation.', [{ kind: 'confirmationShown' }]), []);
  assert.deepEqual(uncoveredPromises('After booking, the patient must see a confirmation.', [{ kind: 'httpOk' }]).map((p) => p.word), ['confirmation'], 'an unrelated check still does not');
});

// run 3 benchmark: a quoted control name is the trigger, not a destination the person reaches
test('a quoted button name ("Save report") is not a promised destination', () => {
  assert.deepEqual(uncoveredPromises('After "Save report", the user sees a confirmation that it went through.', [{ kind: 'confirmationShown' }]), []);
  assert.deepEqual(uncoveredPromises('After saving, the user is taken to the report.', [{ kind: 'confirmationShown' }]).map((p) => p.word), ['report'], 'an unquoted destination still counts');
});

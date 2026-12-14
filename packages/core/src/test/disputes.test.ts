// Disputed findings (directive 2026-12-14 §2), deterministic, no model. The machine verdict never changes; the buyer sees a
// failure the evidence review disputed (or an AI-proposed failure nobody has reviewed) as under review: never as a
// confirmed failure, never as a pass, never in "action required", never as a new failure or a fix in a retest, and marked
// in the developer list. Only a person's confirmation makes it a confirmed failure; a rejection is never a pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, confirmedFailure, developerActions, pendingFailure, renderReportHtml, summaryCounts, verify, type CaseObservation, type InspectionPlan, type Observations, type ScopeGrant } from '../index.js';

const O = 'http://127.0.0.1:9';
const grant: ScopeGrant = { id: 'G', version: 1, origins: [O], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 5, maxRequests: 100, maxSteps: 20, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false };
const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [
    { id: 'R1', statement: 'Booking shows a confirmation', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' },
    { id: 'R2', statement: 'Cancelling frees the time', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
  ],
  cases: [
    { id: 'AI1', requirementIds: ['R1'], title: 'book', steps: [{ op: 'navigate', path: '/book' }], assertions: [{ kind: 'textPresent', text: 'Booking confirmed' }] },
    { id: 'AI2', requirementIds: ['R2'], title: 'cancel', steps: [{ op: 'navigate', path: '/cancel' }], assertions: [{ kind: 'textPresent', text: 'Cancelled' }] },
  ] };
const att = (caseId: string, attempt: number, observed: boolean): CaseObservation => ({ caseId, attempt, completed: true, assertions: [{ index: 0, observed, detail: observed ? 'present' : 'not found', evidence: `E-${caseId}` }], consoleErrors: [], finalUrl: O + '/', finalStatus: 200 });
const obs: Observations = { jobId: 'J', grantId: 'G', grantVersion: 1, planDigest: 'd', startedAt: '2026-12-14T00:00:00Z', finishedAt: '2026-12-14T00:01:00Z', browser: 'chromium', stopReason: 'completed', pages: [], notVisited: [], steps: [],
  cases: [att('AI1', 1, false), att('AI1', 2, false), att('AI2', 1, false), att('AI2', 2, false)], evidence: [], requestCount: 4 };
const v = verify(plan, obs);
const meta = { name: 'Clinic', release: 'v1', example: false };
const dispute = { caseId: 'AI1', verdict: 'test_problem', reason: 'wrong_text_or_locator', why: 'the page says "Appointment booked"' };

test('the machine verdict stays FAIL; the disputed failure is under review, outside the failure counts and the decision', () => {
  assert.equal(v.requirements.find((r) => r.requirementId === 'R1')!.status, 'FAIL');
  const plain = buildReport(plan, grant, obs, v, meta);
  assert.equal(plain.counts.failed, 2); assert.equal(plain.decision.state, 'action_required');
  const m = buildReport(plan, grant, obs, v, { ...meta, disputes: [dispute] });
  const r1 = m.requirements.find((r) => r.id === 'R1')!;
  assert.equal(r1.status, 'FAIL', 'machine verdict preserved'); assert.equal(r1.state, 'under_review'); assert.equal(r1.dispute?.why, dispute.why);
  assert.ok(!confirmedFailure(r1) && pendingFailure(r1));
  assert.deepEqual([m.counts.failed, m.counts.underReview, m.buyerCounts?.failed, m.buyerCounts?.underReview], [1, 1, 1, 1]);
  // the other failure (not disputed) still decides: R2 is important, so action is required because of R2 alone
  assert.equal(m.decision.state, 'action_required');
  const f = m.findings.find((x) => x.caseId === 'AI1')!;
  assert.equal(f.status, 'FAIL'); assert.equal(f.state, 'under_review');
  assert.ok(m.findings.find((x) => x.caseId === 'AI2')!.state === 'confirmed');
});

test('with every failure disputed there is no "action required": the report says failures are under review', () => {
  const m = buildReport(plan, grant, obs, v, { ...meta, disputes: [dispute, { ...dispute, caseId: 'AI2' }] });
  assert.equal(m.counts.failed, 0); assert.equal(m.counts.underReview, 2); assert.equal(m.decision.state, 'under_review');
  assert.ok(m.requirements.every((r) => r.status === 'FAIL' && r.state === 'under_review'), 'never converted to a pass');
  const html = renderReportHtml(m);
  assert.match(html, /Failures under review — no recommendation yet/);
  assert.match(html, /<span class="s s-warn">Under review<\/span>/);
  assert.match(html, /The evidence review disputed this failure/);
  assert.doesNotMatch(html, /No problems found/);
  assert.ok(summaryCounts(m).some((t) => t.label.en === 'Under review' && t.value === 2));
  assert.match(renderReportHtml(m, () => null, { lang: 'mn' }), /Олдвор хянагдаж байна/);
  // the developer export marks them as not confirmed
  assert.match(developerActions(m), /\(Under review: not a confirmed defect yet\)/);
});

test('AI-assisted pilot: an unreviewed AI-proposed failure is under review too; deterministic failures stay confirmed', () => {
  const m = buildReport(plan, grant, obs, v, { ...meta, assisted: { reviewed: false, aiCaseIds: ['AI2'] } });
  assert.equal(m.requirements.find((r) => r.id === 'R2')!.state, 'under_review');
  assert.equal(m.requirements.find((r) => r.id === 'R1')!.state, 'confirmed');
  assert.deepEqual([m.counts.failed, m.counts.underReview], [1, 1]);
});

test('retest: a failure under review is neither a new failure nor a fix, and a confirmed one is compared as before', () => {
  const prev = buildReport(plan, grant, obs, v, meta);                                         // both confirmed failures
  const now = buildReport(plan, grant, obs, v, { ...meta, disputes: [dispute] }, prev);
  assert.deepEqual(now.retest?.stillFailing, ['Cancelling frees the time']);
  assert.deepEqual(now.retest?.underReview, ['Booking shows a confirmation']);
  assert.deepEqual(now.retest?.fixed, []);
  const back = buildReport(plan, grant, obs, v, meta, now);                                     // the dispute is gone: R1 is a confirmed failure
  assert.deepEqual(back.retest?.newFailures, ['Booking shows a confirmation']);
});

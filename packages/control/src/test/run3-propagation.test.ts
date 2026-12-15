// Run 3 P0 (independent review: a verdict must propagate correctly). An undecided confirmation (the application showed
// "Status: Booked", a status label, after the accepted booking) must never read as a pass anywhere: not in the
// requirement result, the buyer report's decision, the developer actions, the obligation register, monitoring or the
// retest trend. A previously failing requirement that is now undecided is not "recovered" or "fixed".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, developerActions, obligationRegister, renderReportHtml, verify, type InspectionPlan, type Observations, type ScopeGrant } from '@tengvori/core';
import '../app.js';
import { compareRuns } from '../monitoring.js';

const grant: ScopeGrant = { id: 'G', version: 1, origins: ['https://example.test'], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 10, maxRequests: 100, maxSteps: 10, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false };
const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [{ id: 'R-CONF', statement: 'After booking, the patient must see a confirmation.', importance: 'critical', source: { kind: 'document', ref: 'contract 2.3' }, method: 'browser' }],
  cases: [{ id: 'C1', requirementIds: ['R-CONF'], title: 'book and see a confirmation', steps: [{ op: 'navigate', path: '/book' }, { op: 'click', target: { role: 'button', name: 'Book 09:00' } }], assertions: [{ kind: 'confirmationShown' }] }] };
const observed = (value: boolean | null, detail: string): Observations => ({ jobId: 'J', grantId: 'G', grantVersion: 1, planDigest: 'd', startedAt: '2026-12-16T00:00:00Z', finishedAt: '2026-12-16T00:00:09Z', browser: 'chromium', stopReason: 'completed',
  pages: [], notVisited: [], evidence: [], requestCount: 3,
  // a failure must reproduce on a re-run before it is FAIL, so every case has two attempts with the same outcome
  cases: [1, 2].map((attempt) => ({ caseId: 'C1', attempt, completed: true, assertions: [{ index: 0, observed: value, detail, ...(value === false ? { evidence: 'E1' } : {}) }], consoleErrors: [], finalUrl: 'https://example.test/book', finalStatus: 200 })) } as unknown as Observations);
const UNDECIDED = 'the action was accepted (POST /book answered HTTP 200) and the page then showed "Status: Booked" (status), which is a status label or does not say the action went through: not taken as a confirmation; a person should decide';
const report = (o: Observations) => buildReport(plan, grant, o, verify(plan, o), { name: 'Clinic', release: 'test', example: false });

test('an undecided confirmation is not a pass in the result, the decision, the HTML report or the developer actions', () => {
  const o = observed(null, UNDECIDED); const v = verify(plan, o); const r = report(o);
  const st = v.requirements.find((x) => x.requirementId === 'R-CONF')!.status;
  assert.notEqual(st, 'PASS'); assert.notEqual(st, 'FAIL');
  assert.notEqual(r.decision.state, 'ready_for_review'); assert.equal(r.requirements.find((x) => x.id === 'R-CONF')!.status, st);
  // the reason travels with it (before run 3 the buyer read only "incomplete observation")
  assert.match(v.requirements.find((x) => x.requirementId === 'R-CONF')!.reason, /status label.*a person should decide/);
  for (const lang of ['en', 'mn'] as const) assert.doesNotMatch(renderReportHtml(r, () => null, { lang }), /No problems found within the inspected scope|Шалгасан хүрээнд асуудал олдсонгүй/);
  assert.doesNotMatch(developerActions(r), /R-CONF[^\n]*(passed|verified)/i);
});

test('the obligation register sends an undecided confirmation to a person, never to "verified"', () => {
  const r = report(observed(null, UNDECIDED));
  const reg = obligationRegister({ documentItems: [], requirements: [{ id: 'R-CONF', statement: plan.requirements[0]!.statement, importance: 'critical', readiness: 'ready' }],
    runs: [{ jobId: 'J', at: '2026-12-16', stopReason: 'completed', requirements: r.requirements.map((x) => ({ id: x.id, status: x.status, reason: x.reason ?? '' })) }] } as never);
  const row = reg.rows.find((x) => x.id === 'R-CONF')!;
  assert.equal(row.state, 'human_review'); assert.equal(row.next, 'review_finding');
  assert.deepEqual(reg.criticalOpen.map((x) => x.id), ['R-CONF'], 'a critical requirement a person must decide stays visible');
});

test('monitoring and retests: failing before, undecided now = not recovered and not fixed', () => {
  const before = report(observed(false, 'the action was accepted (POST /book answered HTTP 200) but no confirmation appeared'));
  const now = report(observed(null, UNDECIDED));
  assert.equal(before.requirements[0]!.status, 'FAIL');
  const t = compareRuns(before, now, 'completed', null);
  assert.ok(!t.some((x) => x.kind === 'recovered'), JSON.stringify(t.map((x) => x.kind)));
  const reg = obligationRegister({ documentItems: [], requirements: [{ id: 'R-CONF', statement: plan.requirements[0]!.statement, importance: 'critical', readiness: 'ready' }],
    runs: [now, before].map((r, i) => ({ jobId: `J${i}`, at: `2026-12-1${6 - i}`, stopReason: 'completed', requirements: r.requirements.map((x) => ({ id: x.id, status: x.status, reason: x.reason ?? '' })) })) } as never);
  assert.notEqual(reg.rows[0]!.trend, 'fixed');
});

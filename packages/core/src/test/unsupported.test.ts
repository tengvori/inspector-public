// Unsupported and unverifiable requirements are never passed (product completion phase 1 §7, workflow 10), deterministic.
// A requirement only a person can judge is MANUAL_REQUIRED; a browser requirement no approved check covers is
// NOT_TESTED; a promise that needs non-browser evidence keeps its requirement unverified even when every check passed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, verify, type InspectionPlan, type Observations, type ScopeGrant } from '../index.js';

const O = 'http://127.0.0.1:9';
const grant: ScopeGrant = { id: 'G', version: 1, origins: [O], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 5, maxRequests: 50, maxSteps: 20, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false };
const req = (id: string, statement: string, method: 'browser' | 'manual') => ({ id, statement, importance: 'important' as const, source: { kind: 'buyer_answer' as const }, method });
const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [req('M1', 'Payments are taken only in test mode, never real money.', 'manual'), req('B1', 'The invoice page shows the total.', 'browser'), req('B2', 'A Free user can upgrade to Pro.', 'browser')],
  obligations: [
    { id: 'B2.1', requirementId: 'B2', span: 'A Free user can upgrade to Pro', text: '', kind: 'action', mandatory: true, evidence: 'browser', origin: 'rule' },
    { id: 'B2.2', requirementId: 'B2', span: 'upgrade to Pro', text: 'no real payment is taken', kind: 'outcome', mandatory: true, evidence: 'manual', origin: 'ai' },
  ],
  cases: [{ id: 'C1', requirementIds: ['B2'], title: 'upgrade', steps: [{ op: 'navigate', path: '/account' }, { op: 'click', target: { role: 'button', name: 'Upgrade to Pro' } }], assertions: [{ kind: 'textPresent', text: 'Pro' }] }] };
const obs: Observations = { jobId: 'J', grantId: 'G', grantVersion: 1, planDigest: 'd', startedAt: '', finishedAt: '', browser: 'chromium', stopReason: 'completed', pages: [], notVisited: [], steps: [], evidence: [], requestCount: 1,
  cases: [1, 2].map((attempt) => ({ caseId: 'C1', attempt, completed: true, isolated: true, assertions: [{ index: 0, observed: true, detail: 'present' }], consoleErrors: [], finalUrl: O + '/account', finalStatus: 200 })) };

test('a requirement only a person can judge, one no check covers, and a promise needing other evidence are never passed', () => {
  const v = verify(plan, obs);
  const st = (id: string) => v.requirements.find((r) => r.requirementId === id)!;
  assert.equal(st('M1').status, 'MANUAL_REQUIRED');
  assert.equal(st('B1').status, 'NOT_TESTED'); assert.match(st('B1').reason, /no approved check covers it/);
  assert.equal(st('B2').status, 'INCONCLUSIVE', 'the check passed, but "no real payment" needs manual evidence');
  assert.match(st('B2').reason, /needs manual evidence/);
  const r = buildReport(plan, grant, obs, v, { name: 'App', release: 'r', example: false });
  assert.notEqual(r.decision.state, 'ready_for_review', 'nothing unverified is presented as ready');
});

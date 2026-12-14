// Environment proof and data side effects in the report (directive 2026-12-14b §3), deterministic, no model. The proof
// token says the environment's operators approved the inspection; the report never presents it as proof that the
// database, payments and mail are separate from production. A check that left different data behind is reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, verify, type CaseObservation, type InspectionPlan, type Observations, type ScopeGrant, type WriteGrant } from '../index.js';

const O = 'https://staging.example.test';
const at = new Date().toISOString();
const w: WriteGrant = { id: 'W1', environment: 'staging', origin: O, method: 'POST', path: '/api/bookings', operation: 'book', namespace: 'Tengvori Test', maxCount: 5, expiresAt: new Date(Date.now() + 864e5).toISOString(),
  approvedBy: 'buyer', approvedAt: at, isolation: { confirmedAt: at, by: 'developer', statement: 'separate staging database, Stripe test mode, mail captured' } };
const grant: ScopeGrant = { id: 'G', version: 1, origins: [O], environment: 'staging', actionClass: 'synthetic_staging', maxPages: 5, maxRequests: 100, maxSteps: 20, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, writes: [w], environmentProof: { token: 't' } };
const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [{ id: 'R1', statement: 'The profile page shows the name', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }],
  cases: [{ id: 'C1', requirementIds: ['R1'], title: 'profile', steps: [{ op: 'navigate', path: '/profile' }], assertions: [{ kind: 'textPresent', text: 'name' }] }] };
const att = (o: Partial<CaseObservation> = {}): CaseObservation => ({ caseId: 'C1', attempt: 1, completed: true, isolated: true, assertions: [{ index: 0, observed: true, detail: 'present' }], consoleErrors: [], finalUrl: O + '/profile', finalStatus: 200, ...o });
const obs = (c: CaseObservation): Observations => ({ jobId: 'J', grantId: 'G', grantVersion: 1, planDigest: 'd', startedAt: at, finishedAt: at, browser: 'chromium', stopReason: 'completed', pages: [], notVisited: [], steps: [], cases: [c], evidence: [], requestCount: 2,
  environmentProof: { state: 'verified', detail: '/.well-known/tengvori-test-environment carries this project\'s token' } });
const meta = { name: 'Clinic', release: 'v1', example: false };

test('a verified proof token is reported as an authorisation signal, with isolation resting on the developer\'s confirmation', () => {
  const o = obs(att());
  const m = buildReport(plan, grant, o, verify(plan, o), meta);
  const l = (m.accessLimits ?? []).find((x) => /authorisation signal only/.test(x.en))!;
  assert.ok(l, 'stated in the report');
  assert.match(l.en, /does not show that its database, payments and mail are separate from production/);
  assert.match(l.en, /separate staging database, Stripe test mode, mail captured/);
  assert.match(l.mn, /зөвхөн зөвшөөрлийн дохио/);
});

test('a read-only check that left different data behind is not used and is named in the report', () => {
  const o = obs(att({ stateChanged: 'the approved state check read different data afterwards' }));
  const v = verify(plan, o);
  assert.notEqual(v.requirements[0]!.status, 'PASS');
  const m = buildReport(plan, grant, o, v, meta);
  assert.ok((m.accessLimits ?? []).some((x) => /1 check\(s\) that should have changed nothing left different data behind .*C1/.test(x.en)));
});

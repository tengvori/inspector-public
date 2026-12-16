// Run 4 P0 (independent audit): duplicate-prevention verdicts must propagate. A second record counted through the approved
// record view after an HTTP 500 is a FAIL in the requirement result, the buyer decision, the HTML report (EN/MN), the
// developer actions, the obligation register, monitoring and the retest comparison — the server error on the last page
// does not soften it. An unrelated failure (rate limit, no second record) is never a pass anywhere and never "fixed".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, developerActions, obligationRegister, renderReportHtml, verify, type InspectionPlan, type Observations, type ScopeGrant } from '@tengvori/core';
import '../app.js';
import { compareRuns } from '../monitoring.js';
import { compareReports } from '../findings.js';

const grant: ScopeGrant = { id: 'G', version: 1, origins: ['https://example.test'], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 10, maxRequests: 100, maxSteps: 10, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false };
const press = { op: 'click' as const, target: { role: 'button' as const, name: 'Reserve 09:00' } };
const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [{ id: 'R-DUP', statement: 'The same time cannot be reserved twice.', importance: 'critical', source: { kind: 'document', ref: 'contract 4.1' }, method: 'browser' }],
  cases: [{ id: 'C1', requirementIds: ['R-DUP'], title: 'reserve twice', steps: [{ op: 'navigate', path: '/reserve' }, press, { op: 'navigate', path: '/reserve' }, press],
    assertions: [{ kind: 'duplicateRefused', records: { path: '/api/reservations', match: { time: '09:00' } } }] }] };
const observed = (value: boolean | null, detail: string, finalStatus: number, basis?: 'records'): Observations => ({ jobId: 'J', grantId: 'G', grantVersion: 1, planDigest: 'd', startedAt: '2026-12-16T00:00:00Z', finishedAt: '2026-12-16T00:00:09Z', browser: 'chromium', stopReason: 'completed',
  pages: [], notVisited: [], evidence: [], requestCount: 9,
  cases: [1, 2].map((attempt) => ({ caseId: 'C1', attempt, completed: true, assertions: [{ index: 0, observed: value, detail, ...(value === false ? { evidence: 'E1' } : {}), ...(basis ? { basis } : {}) }], consoleErrors: [], finalUrl: 'https://example.test/reserve', finalStatus })) } as unknown as Observations);
const TWO = 'a second matching record exists after the repeated action (matching records 0 before the first action, 1 after it, 2 after the repeat; record 1 then 2) although POST /reserve answered HTTP 500 (an application error)';
const RATE = 'no second record (matching records 0 before the first action, 1 after it, 1 after the repeat), but the repeated action failed for an unrelated reason: POST /reserve answered HTTP 429 (rate limiting); that does not show the duplicate rule';
const report = (o: Observations) => buildReport(plan, grant, o, verify(plan, o), { name: 'Studio', release: 'test', example: false });
const register = (...rs: ReturnType<typeof report>[]) => obligationRegister({ documentItems: [], requirements: [{ id: 'R-DUP', statement: plan.requirements[0]!.statement, importance: 'critical', readiness: 'ready' }],
  runs: rs.map((r, i) => ({ jobId: `J${i}`, at: `2026-12-1${6 - i}`, stopReason: 'completed', requirements: r.requirements.map((x) => ({ id: x.id, status: x.status, reason: x.reason ?? '' })) })) } as never);

test('two records after an HTTP 500: FAIL in the result, the decision, the HTML report and the developer actions', () => {
  const o = observed(false, TWO, 500, 'records'); const v = verify(plan, o); const r = report(o);
  assert.equal(v.requirements[0]!.status, 'FAIL', v.requirements[0]!.reason);
  assert.equal(r.requirements[0]!.status, 'FAIL'); assert.notEqual(r.decision.state, 'ready_for_review');
  assert.ok(r.findings.some((f) => /second matching record/.test(f.observed)), 'the finding states the observed duplicate');
  for (const lang of ['en', 'mn'] as const) { const page = renderReportHtml(r, () => null, { lang }); assert.match(page, /second matching record/); assert.doesNotMatch(page, /No problems found within the inspected scope|Шалгасан хүрээнд асуудал олдсонгүй/); }
  assert.match(developerActions(r), /R-DUP|second matching record/);
});

test('without the records basis the same server error stays INCONCLUSIVE (transport problem), so the basis matters', () => {
  assert.equal(verify(plan, observed(false, 'the repeated action was accepted and confirmed again', 500)).requirements[0]!.status, 'INCONCLUSIVE');
});

test('an unrelated failure (rate limit) is never a pass: result, register, monitoring and retest comparison', () => {
  const r = report(observed(null, RATE, 429)); const st = r.requirements[0]!.status;
  assert.equal(st, 'INCONCLUSIVE'); assert.match(r.requirements[0]!.reason ?? '', /rate limiting/);
  const row = register(r).rows.find((x) => x.id === 'R-DUP')!;
  assert.notEqual(row.state, 'verified'); assert.deepEqual(register(r).criticalOpen.map((x) => x.id), ['R-DUP']);
  const failing = report(observed(false, TWO, 500, 'records'));
  assert.ok(!compareRuns(failing, r, 'completed', null).some((x) => x.kind === 'recovered'), 'failing then undecided is not recovered');
  assert.notEqual(register(r, failing).rows[0]!.trend, 'fixed');
  assert.notEqual(compareReports(failing, r, true)[0]!.state, 'fixed');
});

test('passing before, two records now: a regression in monitoring and in the retest comparison', () => {
  const ok = report(observed(true, 'the repeated action was refused (POST /reserve answered HTTP 409 (a business answer)) and no second record exists (matching records 0 before the first action, 1 after it, 1 after the repeat)', 200, 'records'));
  const bad = report(observed(false, TWO, 500, 'records'));
  assert.equal(ok.requirements[0]!.status, 'PASS');
  assert.equal(compareReports(ok, bad, true)[0]!.state, 'regressed');
  assert.ok(compareRuns(ok, bad, 'completed', null).length > 0, 'monitoring reports the change');
});

// run 4 P0-A: a duplicate warning without a record list is "not verified" everywhere, never verified or passed
test('a warning without a record list: INCONCLUSIVE with its reason in the report, the register and the developer actions', () => {
  const WARN = 'the application showed a duplicate warning ("This time is already taken", alert; POST /reserve answered HTTP 409 (a business answer)), but a warning does not show that no second record was created; no record list was approved for this check, so duplicate prevention is not verified';
  const r = report(observed(null, WARN, 409));
  assert.equal(r.requirements[0]!.status, 'INCONCLUSIVE'); assert.match(r.requirements[0]!.reason ?? '', /duplicate prevention is not verified/);
  assert.notEqual(r.decision.state, 'ready_for_review');
  const row = register(r).rows.find((x) => x.id === 'R-DUP')!;
  assert.notEqual(row.state, 'verified'); assert.deepEqual(register(r).criticalOpen.map((x) => x.id), ['R-DUP']);
  for (const lang of ['en', 'mn'] as const) assert.match(renderReportHtml(r, () => null, { lang }), /duplicate prevention is not verified/);
  assert.doesNotMatch(developerActions(r), /R-DUP[^\n]*(passed|verified)/i);
});

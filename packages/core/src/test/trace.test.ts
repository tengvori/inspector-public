// Requirement-to-evidence traceability (directive 2026-12-13 §5): one typed record per promise across browser (runtime),
// API (runtime), source (static, deployed version declared or unknown) and a person's review (human); evidence that
// could not be obtained is "unavailable", never silently missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeObligations, traceability, verify, type InspectionPlan, type Observations, type Requirement } from '../index.js';

const req = (id: string, statement: string, o: Partial<Requirement> = {}): Requirement => ({ id, statement, importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser', ...o });
const B1 = req('B1', 'After booking, the patient sees a confirmation message and the booking is listed in My bookings.');
const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [B1, req('A1', 'The appointments API lists appointments for the signed-in patient.', { method: 'api', apiChecks: ['api-1', 'api-2'] }), req('A2', 'The API refuses requests without a key.', { method: 'api', apiChecks: ['api-3'] }),
    req('S1', 'No secrets are committed to the repository.', { method: 'source', sourceCheck: 'secrets' })],
  obligations: finalizeObligations(B1, []).obligations,
  cases: [{ id: 'AI1', requirementIds: ['B1'], title: 'book', role: 'patient', steps: [{ op: 'navigate', path: '/book' }, { op: 'click', target: { role: 'button', name: 'Book 09:00' } }],
    assertions: [{ kind: 'textPresent', text: 'Booking confirmation message' }, { kind: 'textPresent', text: 'My bookings: booking 09:00' }] }],
  access: [{ role: 'patient', loginPath: '/login', allowed: [], denied: [], crawl: false }],
  api: { base: '/api', checks: [{ id: 'api-1', requirementIds: ['A1'], method: 'GET', path: '/appointments', auth: 'with', expectStatus: [200] }, { id: 'api-2', requirementIds: ['A1'], method: 'GET', path: '/appointments/1', auth: 'with', expectStatus: [200] }] } } as InspectionPlan;
const obs = (ok: boolean[]): Observations => ({ jobId: 'j', grantId: 'G', grantVersion: 1, planDigest: 'x', startedAt: '', finishedAt: '', browser: '', stopReason: 'completed', pages: [], notVisited: [], steps: [], evidence: [], requestCount: 0,
  cases: [1, 2].map((attempt) => ({ caseId: 'AI1', attempt, completed: true, consoleErrors: [], finalUrl: '/bookings', finalStatus: 200, pageText: '…', isolated: true, assertions: ok.map((observed, index) => ({ index, observed, detail: '', evidence: `E${index + 1}` })) })),
  api: [{ checkId: 'api-1', attempt: 1, status: 200, contentType: 'application/json', schemaErrors: [], ms: 5 }, { checkId: 'api-2', attempt: 1, status: 500, contentType: 'text/html', schemaErrors: [], ms: 5 }],
  source: { repos: [{ repo: 'clinic/app', sha: '0123456789abcdef0123', files: 10, truncated: false, manifests: [], lockfiles: [], testFiles: 1, readme: true, envFiles: [], ciFiles: [], secrets: [{ path: 'config/prod.js', line: 12, kind: 'api key' }], scannedFiles: 10, scannedBytes: 100 }], deployed: { state: 'unverified' } } });

test('traceability: every promise with its browser, API, source and human evidence; missing evidence is "unavailable"', () => {
  const o = obs([true, true]);
  const rows = traceability(plan, o, verify(plan, o));
  const b = rows.filter((r) => r.requirementId === 'B1');
  assert.deepEqual(b.map((r) => r.obligationId), ['B1.1', 'B1.2'], 'one row per promise');
  assert.ok(b.every((r) => r.status === 'shown' && r.evidence[0]!.channel === 'browser' && r.evidence[0]!.nature === 'runtime'), JSON.stringify(b));
  assert.ok(b.every((r) => /^AI1#[12]$/.test(r.evidence[0]!.ref) && r.evidence[0]!.evidence!.length === 1), 'the passing check and its screenshot');
  const a1 = rows.find((r) => r.requirementId === 'A1')!;
  assert.equal(a1.status, 'contradicted'); assert.deepEqual(a1.evidence.map((e) => e.says), ['shows', 'contradicts']);
  const a2 = rows.find((r) => r.requirementId === 'A2')!;
  assert.equal(a2.status, 'unavailable', 'a check that could not run is never "passed"'); assert.match(a2.evidence[0]!.detail, /not run/);
  const s1 = rows.find((r) => r.requirementId === 'S1')!;
  assert.equal(s1.evidence[0]!.nature, 'static'); assert.equal(s1.evidence[0]!.deployed, 'unknown', 'static code is not the running version unless that is verified');
  assert.match(s1.evidence[0]!.ref, /^clinic\/app@0123456789ab:config\/prod\.js:12$/);

  // a failure is linked to the promise it contradicts; a person's decision is human evidence
  const f = obs([true, false]);
  const rows2 = traceability(plan, f, verify(plan, f), [{ kind: 'requirement', id: 'B1', requirementIds: ['B1'], decision: 'confirmed', reason: 'the row shows Available', at: '2026-12-13T10:00:00Z' }]);
  const b2 = rows2.find((r) => r.obligationId === 'B1.2')!;
  assert.equal(b2.status, 'contradicted');
  assert.ok(b2.evidence.some((e) => e.channel === 'browser' && e.ref === 'AI1#2' && e.says === 'contradicts'));
  assert.ok(b2.evidence.some((e) => e.channel === 'human' && e.nature === 'human' && e.says === 'contradicts'));
  // a person rejecting the result removes its weight
  const rej = traceability(plan, f, verify(plan, f), [{ kind: 'requirement', id: 'B1', requirementIds: ['B1'], decision: 'rejected', reason: 'slow page', at: '2026-12-13T10:00:00Z' }]);
  assert.notEqual(rej.find((r) => r.obligationId === 'B1.2')!.status, 'contradicted');
});

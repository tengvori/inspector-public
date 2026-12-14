import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkUrl, checkResolved, isRestrictedAddress, validatePlan, PolicyError, verify, type InspectionPlan, type ScopeGrant, type Observations } from '../index.js';

const grant = (o: Partial<ScopeGrant> = {}): ScopeGrant => ({ id: 'G', version: 1, origins: ['https://shop.example.com'], environment: 'staging', actionClass: 'synthetic_staging', maxPages: 10, maxRequests: 100, maxSteps: 50, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, ...o });
const plan = (cases: InspectionPlan['cases']): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'P', revision: 1, requirements: [{ id: 'R1', statement: 's', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }], cases, websiteCheck: { enabled: false, viewports: [] }, syntheticValues: { name: 'Test' } });

test('URL policy: exact origins only; private, loopback, metadata and non-http are refused', () => {
  assert.equal(checkUrl(grant(), 'https://shop.example.com/cart', 'navigation').allowed, true);
  for (const u of ['http://shop.example.com/', 'https://evil.example.com/', 'https://shop.example.com.evil.net/', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pw@shop.example.com/', 'http://169.254.169.254/latest/meta-data', 'http://127.0.0.1:8080/', 'http://10.0.0.5/', 'http://[::1]/', 'http://metadata.google.internal/'])
    assert.equal(checkUrl(grant(), u, 'navigation').allowed, false, u);
  assert.equal(checkUrl(grant({ assetOrigins: ['https://cdn.example.net'] }), 'https://cdn.example.net/a.js', 'asset').allowed, true);
  assert.equal(checkUrl(grant({ assetOrigins: ['https://cdn.example.net'] }), 'https://cdn.example.net/', 'navigation').allowed, false, 'asset origins never navigate');
  assert.equal(checkUrl(grant({ revoked: true }), 'https://shop.example.com/', 'navigation').allowed, false);
  assert.equal(checkUrl(grant({ expiresAt: '2000-01-01T00:00:00Z' }), 'https://shop.example.com/', 'navigation').allowed, false);
  assert.equal(checkUrl(grant({ allowLoopback: true, origins: ['http://127.0.0.1:9000'] }), 'http://192.168.1.1/', 'navigation').allowed, false, 'loopback mode is not LAN access');
});

test('resolved-address guard (DNS rebinding) and reserved ranges', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) assert.ok(isRestrictedAddress(ip), ip);
  for (const ip of ['93.184.216.34', '2606:4700::1111']) assert.ok(!isRestrictedAddress(ip), ip);
  assert.equal(checkResolved(grant(), ['93.184.216.34']), true);
  assert.equal(checkResolved(grant(), ['93.184.216.34', '10.0.0.2']), false);
});

test('plan policy: closed vocabulary, known synthetic values, budgets; passive grants cannot fill forms', () => {
  const nav = { op: 'navigate' as const, path: '/' };
  validatePlan(plan([{ id: 'C1', requirementIds: ['R1'], title: 't', steps: [nav], assertions: [{ kind: 'httpOk' }] }]), grant());
  const bad: unknown[] = [
    [{ id: 'C1', requirementIds: ['R1'], title: 't', steps: [{ op: 'evaluate', code: 'fetch("/admin")' }], assertions: [] }],
    [{ id: 'C1', requirementIds: ['R1'], title: 't', steps: [{ op: 'navigate', path: 'https://other.example/' }], assertions: [] }],
    [{ id: 'C1', requirementIds: ['R1'], title: 't', steps: [{ op: 'click', target: { css: '#x' } }], assertions: [] }],
    [{ id: 'C1', requirementIds: ['R1'], title: 't', steps: [{ op: 'fill', target: { label: 'x' }, value: { synthetic: 'password' } }], assertions: [] }],
    [{ id: 'C1', requirementIds: ['R9'], title: 't', steps: [nav], assertions: [] }],
    [{ id: 'C1', requirementIds: ['R1'], title: 't', steps: [nav], assertions: [{ kind: 'script', code: '1' }] }],
  ];
  for (const cases of bad) assert.throws(() => validatePlan(plan(cases as InspectionPlan['cases']), grant()), PolicyError);
  assert.throws(() => validatePlan(plan([{ id: 'C1', requirementIds: ['R1'], title: 't', steps: [{ op: 'fill', target: { label: 'x' }, value: { synthetic: 'name' } }], assertions: [] }]), grant({ actionClass: 'passive' })), /staging or authenticated/);
  assert.throws(() => validatePlan(plan([{ id: 'C1', requirementIds: ['R1'], title: 't', steps: Array(60).fill(nav), assertions: [] }]), grant({ maxSteps: 10 })), /grant allows/);
});

test('verifier: a fabricated PASS is impossible — no observation means no pass', () => {
  const p = plan([{ id: 'C1', requirementIds: ['R1'], title: 't', steps: [{ op: 'navigate', path: '/' }], assertions: [{ kind: 'httpOk' }] }]);
  const empty: Observations = { jobId: 'j', grantId: 'G', grantVersion: 1, planDigest: 'x', startedAt: '', finishedAt: '', browser: '', stopReason: 'completed', pages: [], notVisited: [], steps: [], cases: [], evidence: [], requestCount: 0 };
  assert.equal(verify(p, empty).requirements[0]!.status, 'NOT_TESTED');
  const partial = { ...empty, cases: [{ caseId: 'C1', attempt: 1, completed: true, assertions: [], consoleErrors: [], finalUrl: '', finalStatus: 200 }] };
  assert.equal(verify(p, partial).requirements[0]!.status, 'INCONCLUSIVE', 'missing assertion results are not a pass');
  const flaky = { ...empty, cases: [1, 2].map((attempt) => ({ caseId: 'C1', attempt, completed: true, assertions: [{ index: 0, observed: attempt === 2, detail: '' }], consoleErrors: [], finalUrl: '', finalStatus: 200 })) };
  assert.equal(verify(p, flaky).requirements[0]!.status, 'INCONCLUSIVE', 'a failure that does not reproduce is flagged, not hidden');
});

test('passive public grant: files from public CDNs load like a normal visit; navigation and private addresses do not', async () => {
  const { passiveGrant } = await import('../index.js');
  const g = passiveGrant('G', 'https://shop.example.com');
  assert.equal(checkUrl(g, 'https://fonts.gstatic.com/s/a.woff2', 'asset').allowed, true);
  assert.equal(checkUrl(g, 'https://fonts.gstatic.com/', 'navigation').allowed, false);
  assert.equal(checkUrl(g, 'http://10.0.0.5/x.js', 'asset').allowed, false);
  assert.equal(checkUrl(g, 'http://169.254.169.254/latest', 'asset').allowed, false);
  assert.equal(g.actionClass, 'passive');
});

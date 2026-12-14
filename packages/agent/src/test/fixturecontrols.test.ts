// Synthetic workflow coverage (directive 2026-12-14b §3), real browser, no model. The evaluation fixtures now carry
// approved controls for a test-mode order and the test account's own subscription. Pressing them goes through exactly
// once per press, under the approval; the confirmation and the resulting business state can then be checked. Without
// the approval, the same press is still refused before anything is sent.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runJob } from '@tengvori/worker';
import { PolicyError, validatePlan, verify, type InspectionPlan, type ScopeGrant, type TestCase } from '@tengvori/core';
// @ts-expect-error the fixture package is plain JavaScript
import { evalControlGrants, evalWriteGrants, startEvalApp } from '@tengvori/fixture-eval-apps';

const dir = mkdtempSync(join(tmpdir(), 'tv-fixture-controls-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const SYN = { address: '1 Test Street, Testville', emptyText: '' };
type App = { origin: string; paths: Record<string, string>; labels: Record<string, string>; accounts: { email: string; password: string; role: string }[]; stats: { writes: number }; close(): Promise<void> };
let n = 0;
const job = async (domain: string, defects: string[], role: string | undefined, c: TestCase, controls = true) => {
  const app: App = await startEvalApp({ domain, layout: 'a', lang: 'en', defects });
  try {
    const grant: ScopeGrant = { id: 'G', version: 1, origins: [app.origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 3, maxRequests: 200, maxSteps: 40, maxMinutes: 3,
      expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: evalWriteGrants(app, domain, Object.values(SYN)), ...(controls ? { controls: evalControlGrants(app, domain, Object.values(SYN)) } : {}) };
    const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases: [{ ...c, ...(role ? { role } : {}) }], syntheticValues: SYN, websiteCheck: { enabled: false, viewports: [] },
      requirements: [{ id: 'R1', statement: 'r', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }],
      ...(role ? { access: [{ role, loginPath: '/login', allowed: [], denied: [], crawl: false }] } : {}) };
    const credentials = app.accounts.filter((a) => a.role === role).map((a) => ({ role: a.role, username: a.email, password: a.password }));
    return { grant, plan, obs: await runJob({ grant, plan, startUrl: app.origin + '/', evidenceDir: join(dir, String(++n)), credentials }) };
  } finally { await app.close(); }
};
const order = (address: string): TestCase => ({ id: 'C', requirementIds: ['R1'], title: 'order', steps: [{ op: 'navigate', path: '/checkout' }, { op: 'fill', target: { label: 'Delivery address' }, value: { synthetic: address } }, { op: 'click', target: { role: 'button', name: 'Place order (test mode)' } }],
  assertions: [{ kind: 'confirmationShown' }] });
const cancel: TestCase = { id: 'C', requirementIds: ['R1'], title: 'cancel', steps: [{ op: 'navigate', path: '/account' }, { op: 'click', target: { role: 'button', name: 'Cancel subscription' } }], assertions: [{ kind: 'textPresent', text: 'Pro access until' }] };

test('test-mode order: the approved press goes through once and its confirmation is checked', async () => {
  const { obs } = await job('store', [], undefined, order('address'));
  assert.deepEqual(obs.cases[0]!.controlsUsed?.map((x) => x.control), ['CG-order']);
  assert.equal(obs.cases[0]!.assertions[0]!.observed, true); assert.match(obs.cases[0]!.assertions[0]!.detail, /Order received/);
});

test('order without an address: refused by a correct app (no confirmation, nothing accepted); placed by the seeded defect', async () => {
  const ok = await job('store', [], undefined, order('emptyText'));
  assert.equal(ok.obs.cases[0]!.assertions[0]!.observed, null, 'a validation message is no confirmation');
  assert.match(ok.obs.cases[0]!.assertions[0]!.detail, /refused the action \(POST \/checkout answered HTTP 400\)/);
  const bad = await job('store', ['checkout_without_address'], undefined, order('emptyText'));
  assert.equal(bad.obs.cases[0]!.assertions[0]!.observed, true, 'the order went through: the application confirmed it');
});

test('subscription cancellation: the approved press changes the test account\'s own plan; the resulting state is checked', async () => {
  const ok = await job('cloud', [], 'pro', cancel);
  assert.deepEqual(ok.obs.cases[0]!.controlsUsed?.map((x) => x.control), ['CG-cancel-pro']);
  assert.equal(verify(ok.plan, ok.obs).requirements[0]!.status, 'PASS');
  const bad = await job('cloud', ['cancel_ends_immediately'], 'pro', cancel);
  assert.equal(bad.obs.cases[0]!.assertions[0]!.observed, false, 'the seeded defect ends Pro at once');
});

test('without the approval the same press is refused before anything is sent', async () => {
  const app: App = await startEvalApp({ domain: 'store', layout: 'a', lang: 'en', defects: [] });
  try {
    const grant: ScopeGrant = { id: 'G', version: 1, origins: [app.origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 3, maxRequests: 50, maxSteps: 20, maxMinutes: 3,
      expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: evalWriteGrants(app, 'store', Object.values(SYN)) };
    const plan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases: [order('address')], syntheticValues: SYN, websiteCheck: { enabled: false, viewports: [] },
      requirements: [{ id: 'R1', statement: 'r', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }] } as InspectionPlan;
    assert.throws(() => validatePlan(plan, grant), PolicyError);
    // a control for another role or another page covers nothing
    const store = evalControlGrants(app, 'store', Object.values(SYN));
    assert.throws(() => validatePlan(plan, { ...grant, controls: store.map((g: object) => ({ ...g, route: '/cart' })) }), PolicyError);
  } finally { await app.close(); }
});

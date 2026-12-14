// Test state manager on the synthetic library (deterministic, no model). Four approved cases that each change or read
// the same seeded data. With the approved reset every order gives the same verdicts; without it, cases whose starting
// state an earlier case changed are reported as unconfirmed — never as a defect and never as a pass.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finalizeObligations, validatePlan, verify, type InspectionPlan, type ScopeGrant, type TestCase } from '@tengvori/core';
import { runJob } from '../executor.js';
// @ts-expect-error plain ESM fixture without types
import { evalWriteGrants, startEvalApp } from '@tengvori/fixture-eval-apps';

type App = { origin: string; stats: { writes: number; resets: number }; accounts: { email: string; password: string; role: string }[]; close(): Promise<void> };
const dir = mkdtempSync(join(tmpdir(), 'tv-state-'));
let clean: App, broken: App;
before(async () => {
  clean = await startEvalApp({ domain: 'library', lang: 'en', defects: [] });
  broken = await startEvalApp({ domain: 'library', lang: 'en', defects: ['loan_limit_ignored', 'late_fee_wrong'] });
});
after(async () => { await clean.close(); await broken.close(); rmSync(dir, { recursive: true, force: true }); });

const grantFor = (origin: string, o: Partial<ScopeGrant> = {}): ScopeGrant => ({ id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 6, maxRequests: 600, maxSteps: 200, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, stateReset: true, writes: evalWriteGrants({ origin }, 'library', []), ...o });
const go = (path: string) => ({ op: 'navigate' as const, path });
const press = (name: string) => ({ op: 'click' as const, target: { role: 'button', name } });
const CASES: TestCase[] = [
  { id: 'BORROW', requirementIds: ['L1'], title: 'borrow', role: 'member', steps: [go('/catalogue'), press('Borrow Night Garden')], assertions: [{ kind: 'textPresent', text: 'Due back on 2026-12-26' }], resources: [{ name: 'book Night Garden', access: 'change' }] },
  { id: 'LIMIT', requirementIds: ['L2'], title: 'a fourth loan is refused', role: 'member', resources: [{ name: 'book Night Garden', access: 'change' }, { name: 'book Glass Harbour', access: 'change' }, { name: 'book Winter Notes', access: 'change' }],
    steps: [go('/catalogue'), press('Borrow Night Garden'), go('/catalogue'), press('Borrow Glass Harbour'), go('/catalogue'), press('Borrow Winter Notes')], assertions: [{ kind: 'textPresent', text: 'You already have 3 books on loan' }] },
  { id: 'RETURN', requirementIds: ['L3'], title: 'return', role: 'member', steps: [go('/my-loans'), press('Return The Old Map'), go('/catalogue')], assertions: [{ kind: 'textInRow', row: 'The Old Map', text: 'Available' }], resources: [{ name: 'loan The Old Map', access: 'change' }] },
  { id: 'FEES', requirementIds: ['L4'], title: 'late fee', role: 'member', steps: [go('/fees')], assertions: [{ kind: 'textPresent', text: '$2.50' }], resources: [{ name: 'loan The Old Map', access: 'read' }] },
];
const REQS: InspectionPlan['requirements'] = [
    { id: 'L1', statement: 'A signed-in member can borrow an available book and sees the date it is due back.', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
    { id: 'L2', statement: 'A member cannot have more than 3 books on loan at the same time.', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
    { id: 'L3', statement: 'Returning a book makes it available in the catalogue again.', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
    { id: 'L4', statement: 'The late fee is $0.50 for each day a book is overdue.', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
];
// compiled obligations; the late fee's expected value comes from the rate in the requirement and the seeded test data
const OBLIGATIONS = REQS.flatMap((q) => finalizeObligations(q, q.id === 'L4' ? [{ span: 'The late fee is $0.50 for each day a book is overdue', kind: 'value', oracle: { type: 'money', expr: { mul: [{ req: '$0.50' }, { fixture: 'overdueDays.The Old Map' }] } } }] : []).obligations);
const planWith = (cases: TestCase[], state = true): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases, syntheticValues: {},
  obligations: OBLIGATIONS, fixtureFacts: { 'overdueDays.The Old Map': 5 }, oracleDate: '2026-12-12',
  requirements: REQS,
  websiteCheck: { enabled: false, viewports: [] }, access: [{ role: 'member', loginPath: '/login', allowed: [], denied: [], crawl: false }],
  ...(state ? { state: { resetPath: '/__test/reset', verifyPath: '/__test/state', tokenHeader: 'x-test-reset' } } : {}) });
const creds = (app: App) => app.accounts.filter((a) => a.role === 'member').map((a) => ({ role: a.role, username: a.email, password: a.password }));
let n = 0;
const run = (app: App, plan: InspectionPlan, token = 'synthetic-reset-token') => runJob({ grant: grantFor(app.origin), plan, startUrl: app.origin + '/', evidenceDir: join(dir, String(++n)), credentials: creds(app), stateToken: token });
const verdicts = (plan: InspectionPlan, obs: Awaited<ReturnType<typeof run>>) => Object.fromEntries(verify(plan, obs).requirements.map((r) => [r.requirementId, r.status]));

test('with the approved reset, the verdicts do not depend on the order the cases run in', async () => {
  const orders = [CASES, [...CASES].reverse(), [CASES[2]!, CASES[0]!, CASES[3]!, CASES[1]!]];
  for (const [app, want] of [[clean, { L1: 'PASS', L2: 'PASS', L3: 'PASS', L4: 'PASS' }], [broken, { L1: 'PASS', L2: 'FAIL', L3: 'PASS', L4: 'FAIL' }]] as const) {
    for (const order of orders) {
      const plan = planWith(order); const obs = await run(app, plan);
      assert.deepEqual(verdicts(plan, obs), want, `order ${order.map((c) => c.id).join(',')}`);
      assert.ok(obs.cases.every((c) => c.isolated), 'every attempt started from the seeded data');
      assert.equal(obs.state?.cleanupVerified, true, 'the environment was left seeded and that was verified');
    }
  }
});

test('without a reset, a case whose records an earlier case changed is unconfirmed, never a false defect', async () => {
  const plan = planWith(CASES, false); const obs = await run(clean, plan);
  const v = verify(plan, obs);
  const st = Object.fromEntries(v.requirements.map((r) => [r.requirementId, r]));
  assert.equal(st.L1!.status, 'PASS');
  assert.equal(st.L2!.status, 'INCONCLUSIVE', 'Night Garden was already borrowed by BORROW'); assert.match(st.L2!.reason, /BORROW ran first/);
  assert.equal(st.L4!.status, 'INCONCLUSIVE', 'RETURN emptied the fees page'); assert.match(st.L4!.reason, /RETURN ran first/);
  assert.equal(v.findings.filter((f) => f.category === 'functional').length, 0, 'the clean app gets no finding');
});

test('a reset that fails or a starting state that does not hold is a state problem, not a finding', async () => {
  const plan = planWith(CASES.slice(0, 2)); const obs = await run(broken, plan, 'wrong-token');
  const v = verify(plan, obs);
  assert.ok(v.requirements.filter((r) => ['L1', 'L2'].includes(r.requirementId)).every((r) => r.status === 'INCONCLUSIVE'), JSON.stringify(v.requirements));
  assert.ok((obs.state?.failures ?? []).some((f) => /HTTP 403/.test(f)));
  assert.equal(v.findings.filter((f) => f.category === 'functional').length, 0);

  const pre: TestCase = { ...CASES[0]!, id: 'PRE', preconditions: { path: '/catalogue', assertions: [{ kind: 'visible', target: { role: 'button', name: 'Borrow Atlantis' } }] } };
  const p2 = planWith([pre]); const o2 = await run(clean, p2);
  const r = verify(p2, o2).requirements.find((x) => x.requirementId === 'L1')!;
  assert.equal(r.status, 'INCONCLUSIVE'); assert.match(r.reason, /starting state/);
});

test('policy: resets only on an approved test environment, never production; dependency cycles are refused', () => {
  const plan = planWith(CASES);
  assert.throws(() => validatePlan(plan, grantFor('https://app.example.com', { environment: 'production', allowLoopback: false })), /never allowed on production/);
  assert.throws(() => validatePlan(plan, grantFor(clean.origin, { stateReset: false })), /approves it/);
  assert.throws(() => validatePlan(plan, grantFor(clean.origin, { actionClass: 'read_only_authenticated' })), /PolicyError|test-environment grant|read-only/);
  assert.throws(() => validatePlan(planWith([{ ...CASES[0]!, dependsOn: ['LIMIT'] }, { ...CASES[1]!, dependsOn: ['BORROW'] }]), grantFor(clean.origin)), /cycle/);
  assert.doesNotThrow(() => validatePlan(plan, grantFor(clean.origin)));
});

test('state invariants: the reset is verified by content; a reset that answers 200 without restoring is caught; sessions ended by a reset are restored; unknown writes fail closed; a cancelled job still cleans up', async () => {
  const SEED = 'loans=1>member@example.test,2>reader@example.test;';
  const st = planWith(CASES).state!;
  const all = { L1: 'PASS', L2: 'PASS', L3: 'PASS', L4: 'PASS' };
  // the approved seed is checked by content, not by a 2xx answer
  const p1 = { ...planWith(CASES), state: { ...st, verifyExpect: [SEED] } };
  const o1 = await run(clean, p1);
  assert.deepEqual(verdicts(p1, o1), all); assert.equal(o1.state?.cleanupVerified, true); assert.deepEqual(o1.state?.failures, []);
  // a broken reset (200, data not restored): every case after the first change is unconfirmed, never a pass or a defect
  const bad: App = await startEvalApp({ domain: 'library', lang: 'en', defects: [], brokenReset: true });
  try {
    const o2 = await run(bad, p1);
    const v = verdicts(p1, o2);
    assert.equal(v.L1, 'PASS', 'the first case started from the untouched seed');
    for (const id of ['L2', 'L3', 'L4']) assert.equal(v[id], 'INCONCLUSIVE', id);
    assert.ok(o2.state?.failures.some((f) => /does not show the approved seed/.test(f)), JSON.stringify(o2.state));
    assert.equal(o2.state?.cleanupVerified, false);
    // the same broken reset with only the old 2xx check would have looked fine
    assert.equal((await run(bad, planWith(CASES))).state?.failures.length, 0, 'why content checks are needed');
  } finally { await bad.close(); }
  // a reset that signs everyone out: the test accounts sign in again (and the verdicts do not change)
  const ends: App = await startEvalApp({ domain: 'library', lang: 'en', defects: [], resetEndsSessions: true });
  try {
    const p3 = { ...planWith(CASES), state: { ...st, resetEndsSessions: true } };
    const o3 = await run(ends, p3);
    assert.deepEqual(verdicts(p3, o3), all); assert.ok((o3.state?.reauthentications ?? 0) > 0);
  } finally { await ends.close(); }
  // unknown mutations fail closed: borrowing goes through a path outside the approved write paths
  const p4 = { ...planWith([CASES[0]!]), state: { ...st, writablePaths: ['/staff'] } };
  const before = clean.stats.writes;
  const o4 = await run(clean, p4);
  const r4 = verify(p4, o4).requirements.find((r) => r.requirementId === 'L1')!;
  assert.equal(r4.status, 'INCONCLUSIVE'); assert.match(r4.reason, /outside the approved write paths/);
  assert.ok((o4.state?.unknownWrites ?? []).length > 0);
  assert.ok(clean.stats.writes - before <= 1, 'the refused borrow never reached the application (only sign-in wrote)');
  // a cancelled job still leaves the environment seeded and verifies it
  const o5 = await runJob({ grant: grantFor(clean.origin), plan: p1, startUrl: clean.origin + '/', evidenceDir: join(dir, String(++n)), credentials: creds(clean), stateToken: 'synthetic-reset-token', shouldStop: () => true });
  assert.equal(o5.stopReason, 'stopped by user'); assert.equal(o5.state?.cleanupVerified, true);
});

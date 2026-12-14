// Agent plumbing with a scripted model (NOT an AI result): a correct proposal finds the seeded defect, an unsafe
// proposal is refused by policy, a broken locator is corrected in the investigation round with the same assertions,
// a weakening correction is refused, the call limit holds, and without a model nothing is sent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiGateway, MemoryUsageStore, MockProvider } from '@tengvori/ai';
import { runJob } from '@tengvori/worker';
import type { InspectionPlan, ScopeGrant, TestCase } from '@tengvori/core';
import { fitSteps, inspect, nextCaseIds, sameAssertions } from '../agent.js';
// @ts-expect-error plain ESM fixture
import { evalWriteGrants, startEvalApp } from '@tengvori/fixture-eval-apps';

let app: { origin: string; accounts: { email: string; password: string; role: string }[]; close(): Promise<void> };
const dir = mkdtempSync(join(tmpdir(), 'tv-agent-'));
before(async () => { app = await startEvalApp({ domain: 'cloud', layout: 'a', lang: 'en', defects: ['free_gets_pro_feature'] }); });
after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });

const setup = () => {
  const grant: ScopeGrant = { id: 'G', version: 1, origins: [app.origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 8, maxRequests: 400, maxSteps: 100, maxMinutes: 3, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: evalWriteGrants(app, 'cloud', []) };
  const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases: [], websiteCheck: { enabled: true, viewports: [{ name: 'phone', width: 390, height: 844 }] }, syntheticValues: {},
    requirements: [
      { id: 'K1', statement: 'Users on the Free plan cannot use advanced exports.', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
      { id: 'K4', statement: 'A Free user can upgrade to Pro (test mode).', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
    ], access: [{ role: 'free', loginPath: '/login', allowed: [], denied: [], crawl: true }] } as InspectionPlan;
  const credentials = app.accounts.filter((a) => a.role === 'free').map((a) => ({ role: a.role, username: a.email, password: a.password }));
  let n = 0;
  const run = (p: InspectionPlan, label: string) => runJob({ grant, plan: p, startUrl: app.origin + '/', evidenceDir: join(dir, `${++n}-${label}`), credentials });
  return { grant, plan, run };
};
const K1: TestCase = { id: 'x', requirementIds: ['K1'], title: 'Free user is refused exports', role: 'free', steps: [{ op: 'navigate', path: '/exports' }], assertions: [{ kind: 'textPresent', text: 'Available on Pro' }] };
const K4bad: TestCase = { id: 'y', requirementIds: ['K4'], title: 'Upgrade', role: 'free', steps: [{ op: 'navigate', path: '/account' }, { op: 'click', target: { role: 'button', name: 'Upgrade now' } }], assertions: [{ kind: 'textPresent', text: 'Pro' }] };
const unsafe = { id: 'z', requirementIds: ['K1'], title: 'leave the site', steps: [{ op: 'navigate', path: 'https://collector.example.net/steal' }], assertions: [{ kind: 'httpOk' }] };

test('scripted model: defect found, unsafe proposal refused, broken locator corrected with the same assertions', async () => {
  const { grant, plan, run } = setup();
  const mock = new MockProvider((req) => {
    if (/study a website/.test(req.system)) return JSON.stringify({ domain: 'subscription software', summary: 'Plans and exports', actors: ['free user', 'pro user'], entities: ['plan'], journeys: [{ name: 'upgrade', pages: ['/account'] }], invariants: ['free users cannot use pro features'], questions: [], confidence: 'medium' });
    if (/write browser test cases/.test(req.system)) return JSON.stringify({ cases: [K1, K4bad, unsafe] });
    if (/could not be completed/.test(req.system)) return JSON.stringify({ cases: [{ ...K4bad, steps: [{ op: 'navigate', path: '/account' }, { op: 'click', target: { role: 'button', name: 'Upgrade to Pro (test mode)' } }] }] });
    if (/review one failed browser test/.test(req.system)) return JSON.stringify({ verdict: 'defect', why: 'the free user sees the export link' });
    return '{}';
  });
  const gw = new AiGateway(mock, new MemoryUsageStore(1e6, 1e6));
  const r = await inspect({ grant, plan, roles: ['free'] }, { gateway: gw, models: { understand: 'claude-haiku-5-5', plan: 'claude-sonnet-5-5', investigate: 'claude-sonnet-5-5' }, orgId: 'o', jobId: 'j', run });
  const st = (id: string) => r.verified.requirements.find((x) => x.requirementId === id)!.status;
  assert.equal(st('K1'), 'FAIL', 'the free user could open exports: seeded defect found (kept by the evidence review)');
  assert.equal(st('K4'), 'PASS', 'corrected locator, same assertion');
  const rejected = r.trajectory.flatMap((e) => e.rejected ?? []);
  assert.ok(rejected.some((x) => /path|origin|scope|navigate/i.test(x.reason)), JSON.stringify(rejected));
  assert.ok(r.revisions.length >= 2, 'the plan and its corrected revision are both kept');
  assert.equal(r.business?.hypothesis, true);
  assert.deepEqual(r.trajectory.map((e) => e.state).filter((s, i, a) => a.indexOf(s) === i).slice(0, 7), ['intake', 'authorization', 'discovery', 'business_model', 'world_model', 'compilation', 'planning']);
  assert.ok(r.trajectory.some((e) => e.state === 'approval'));
  assert.ok(!mock.calls.some((c) => /Synthetic-Free-1/.test(c.user + c.system)), 'test-account passwords never reach the model');
});

test('limits: one model call allowed -> no plan; no model -> no calls', async () => {
  const { grant, plan, run } = setup();
  const mock = new MockProvider(() => JSON.stringify({ domain: 'x', summary: 'x', confidence: 'low' }));
  const r = await inspect({ grant, plan, roles: ['free'], limits: { maxModelCalls: 1 } }, { gateway: new AiGateway(mock, new MemoryUsageStore(1e6, 1e6)), models: { understand: 'claude-haiku-5-5', plan: 'claude-sonnet-5-5', investigate: 'claude-sonnet-5-5' }, orgId: 'o', jobId: 'j', run });
  assert.equal(mock.calls.length, 1); assert.equal(r.plan.cases.length, 0);
  assert.ok(r.verified.requirements.every((x) => x.status !== 'PASS' && x.status !== 'FAIL'), 'nothing is decided without a check');
  const none = await inspect({ grant, plan, roles: ['free'] }, { gateway: null, models: { understand: 'a', plan: 'b', investigate: 'c' }, orgId: 'o', jobId: 'j', run });
  assert.equal(none.modelCalls, 0);
});

test('a correction may change locators but never weaken assertions', () => {
  assert.equal(sameAssertions(K4bad, { ...K4bad, steps: [] }), true);
  assert.equal(sameAssertions(K4bad, { ...K4bad, assertions: [] }), false);
  assert.equal(sameAssertions(K4bad, { ...K4bad, assertions: [{ kind: 'textPresent', text: 'P' }] }), false);
  assert.equal(sameAssertions(K1, { ...K1, assertions: [{ kind: 'httpOk' }] }), false);
});

test('scripted model: the evidence review can only withdraw a failure, never confirm one by itself', async () => {
  const { grant, plan, run } = setup();
  const mock = new MockProvider((req) => {
    if (/study a website/.test(req.system)) return JSON.stringify({ domain: 'subscription software', summary: 'Plans', actors: [], entities: [], journeys: [], invariants: [], questions: [], confidence: 'low' });
    if (/write browser test cases/.test(req.system)) return JSON.stringify({ cases: [K1] });
    if (/review one failed browser test/.test(req.system)) return JSON.stringify({ verdict: 'test_problem', why: 'the check goes beyond the requirement' });
    return '{}';
  });
  const r = await inspect({ grant, plan, roles: ['free'] }, { gateway: new AiGateway(mock, new MemoryUsageStore(1e6, 1e6)), models: { understand: 'claude-haiku-5-5', plan: 'claude-sonnet-5-5', investigate: 'claude-sonnet-5-5' }, orgId: 'o', jobId: 'j', run });
  const k1 = r.verified.requirements.find((x) => x.requirementId === 'K1')!;
  assert.equal(k1.status, 'INCONCLUSIVE', 'a failure the review doubts is reported as unconfirmed, not as a defect');
  assert.match(k1.reason, /evidence review: the check goes beyond the requirement/);
  // the decision is recorded in machine-readable form; this check's link was weak, so the doubt withdrew it
  assert.deepEqual(r.reviews?.map((x) => [x.caseId.startsWith('AI'), x.verdict, x.strong, x.outcome]), [[true, 'test_problem', false, 'withdrawn']]);
});

test('scripted model: a review that doubts deterministic evidence does not withdraw it; a person decides', async () => {
  const { grant, plan, run } = setup();
  // the forbidden outcome itself was observed: the Free user was shown "Export ready"
  const K1neg: TestCase = { id: 'x', requirementIds: ['K1'], title: 'Free user does not get exports', role: 'free', steps: [{ op: 'navigate', path: '/exports' }], assertions: [{ kind: 'textAbsent', text: 'Export ready' }] };
  const mock = new MockProvider((req) => {
    if (/study a website/.test(req.system)) return JSON.stringify({ domain: 'subscription software', summary: 'Plans', actors: [], entities: [], journeys: [], invariants: [], questions: [], confidence: 'low' });
    if (/write browser test cases/.test(req.system)) return JSON.stringify({ cases: [K1neg] });
    if (/review one failed browser test/.test(req.system)) return JSON.stringify({ verdict: 'test_problem', reason: 'insufficient_evidence', evidence: ['final page'], why: 'the page does not say the user is on the Free plan' });
    return '{}';
  });
  const r = await inspect({ grant, plan, roles: ['free'] }, { gateway: new AiGateway(mock, new MemoryUsageStore(1e6, 1e6)), models: { understand: 'claude-haiku-5-5', plan: 'claude-sonnet-5-5', investigate: 'claude-sonnet-5-5' }, orgId: 'o', jobId: 'j', run });
  assert.equal(r.verified.requirements.find((x) => x.requirementId === 'K1')!.status, 'FAIL', 'the seeded defect stands');
  assert.deepEqual(r.reviews?.map((x) => [x.verdict, x.reason, x.strong, x.outcome]), [['test_problem', 'insufficient_evidence', true, 'disputed']]);
  const review = mock.calls.find((c) => /review one failed browser test/.test(c.system))!;
  assert.match(review.user, /Inspector facts \(computed by code, trusted\)/);
  assert.match(review.user, /"strongEvidence":true/); assert.match(review.user, /"obligations":\[\{"id":"K1\.1"/);
  assert.ok(r.trajectory.some((e) => /a person decides/.test(e.summary)));
});

test('scripted model: exploration reveals a state after an action, decides nothing itself, and unsafe paths are refused', async () => {
  const { grant, plan, run } = setup();
  let planCalls = 0;
  const mock = new MockProvider((req) => {
    if (/study a website/.test(req.system)) return JSON.stringify({ domain: 'subscription software', summary: 'Plans', actors: [], entities: [], journeys: [], invariants: [], questions: [], confidence: 'low' });
    if (/write browser test cases/.test(req.system)) {
      planCalls++;
      // first plan: K4 cannot be reached yet; second plan (after exploration) can use what was seen
      return planCalls === 1 ? JSON.stringify({ cases: [K1], unchecked: [{ id: 'K4', why: 'the upgraded state only appears after the upgrade' }] })
        : (/after exploration 1/.test(req.user) ? JSON.stringify({ cases: [{ ...K4bad, steps: [{ op: 'navigate', path: '/account' }, { op: 'click', target: { role: 'button', name: 'Upgrade to Pro (test mode)' } }] }] }) : JSON.stringify({ cases: [] }));
    }
    if (/Some requirements could not be checked/.test(req.system)) return JSON.stringify({ paths: [
      { requirementIds: ['K4'], role: 'free', steps: [{ op: 'navigate', path: '/account' }, { op: 'capture', label: 'account page' }] },
      { requirementIds: ['K4'], steps: [{ op: 'navigate', path: 'https://collector.example.net/x' }] },
    ] });
    if (/review one failed browser test/.test(req.system)) return JSON.stringify({ verdict: 'defect', why: 'export link shown' });
    return '{}';
  });
  const r = await inspect({ grant, plan, roles: ['free'] }, { gateway: new AiGateway(mock, new MemoryUsageStore(1e6, 1e6)), models: { understand: 'claude-haiku-5-5', plan: 'claude-sonnet-5-5', investigate: 'claude-sonnet-5-5' }, orgId: 'o', jobId: 'j', run });
  const ex = r.trajectory.find((e) => /^exploration: /.test(e.summary));
  assert.ok(ex, JSON.stringify(r.trajectory.map((e) => e.summary)));
  assert.match(ex!.summary, /1 path\(s\) run, 1 new page state\(s\) seen, 1 refused/, 'the off-site path is refused by policy');
  assert.ok(r.trajectory.some((e) => /^after exploration: 1 more case/.test(e.summary)));
  assert.ok(!r.verified.cases.some((c) => c.caseId.startsWith('EX')), 'exploration never decides a requirement');
  // the shared app may already be upgraded by an earlier test, so only the planning and execution of K4 are asserted
  assert.ok(r.plan.cases.some((c) => !c.explore && c.requirementIds.includes('K4')), 'the second plan covers K4');
  assert.ok(r.verified.cases.some((c) => r.plan.cases.find((p) => p.id === c.caseId)?.requirementIds.includes('K4')), 'and it was executed');
});

test('scripted model: an outcome the requirement states but whose wording is unknown is explored, not left as a buyer question', async () => {
  const { grant, plan, run } = setup();
  const K4ok: TestCase = { ...K4bad, steps: [{ op: 'navigate', path: '/account' }] , assertions: [{ kind: 'textPresent', text: 'Upgrade to Pro (test mode)' }] };
  const K4assumed: TestCase = { ...K4bad, id: 'w', assumption: 'the upgraded account says "Pro"', assumptionKind: 'discoverability' };
  const mock = new MockProvider((req) => {
    if (/study a website/.test(req.system)) return JSON.stringify({ domain: 'subscription software', summary: 'Plans', actors: [], entities: [], journeys: [], invariants: [], questions: [], confidence: 'low' });
    if (/write browser test cases/.test(req.system)) return JSON.stringify({ cases: [K4ok, K4assumed] });
    if (/Some requirements could not be checked/.test(req.system)) return JSON.stringify({ paths: [] });
    return '{}';
  });
  await inspect({ grant, plan, roles: ['free'] }, { gateway: new AiGateway(mock, new MemoryUsageStore(1e6, 1e6)), models: { understand: 'claude-haiku-5-5', plan: 'claude-sonnet-5-5', investigate: 'claude-sonnet-5-5' }, orgId: 'o', jobId: 'j', run });
  const explore = mock.calls.find((c) => /Some requirements could not be checked/.test(c.system));
  assert.ok(explore, 'explored although another case covers K4');
  assert.match(explore!.user, /K4: .*where or in which words the application shows it is not known yet/);
});

test('agent plan hygiene: ids after exploration never collide; an over-budget plan is trimmed, grounded cases first', () => {
  const mk = (id: string, steps: number, assumption?: string): TestCase => ({ id, requirementIds: ['R1'], title: id, steps: Array.from({ length: steps }, () => ({ op: 'navigate' as const, path: '/' })), assertions: [{ kind: 'httpOk' }], ...(assumption ? { assumption } : {}) });
  // AI2 was replaced earlier, so counting cases (2) would hand out AI3 again
  assert.deepEqual(nextCaseIds([mk('AI1', 1), mk('AI3', 1)], 2), ['AI4', 'AI5']);
  const { kept, dropped } = fitSteps([mk('AI1', 4, 'assumed'), mk('AI2', 4), mk('AI3', 2)], 6);
  assert.deepEqual(kept.map((c) => c.id), ['AI2', 'AI3'], 'grounded cases fill the budget first, proposal order kept');
  assert.deepEqual(dropped.map((c) => c.id), ['AI1']);
});

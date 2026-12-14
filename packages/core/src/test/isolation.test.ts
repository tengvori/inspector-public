// Requirement isolation (directive 2026-12-14b §1), deterministic, no model. Each assertion speaks only for the
// requirement whose promise it can show; the requirement ids and "covers" claims a model wrote decide nothing. The first
// test replays the 2026-12-14 S5 false finding with the plan recorded in docs/eval/2026-12-14T07-22-51-agent-anthropic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertionOwners, isolateCases, linkPlausible, oracleValues, verify, type Assertion, type CaseObservation, type InspectionPlan, type Obligation, type Observations, type TestCase } from '../index.js';

const O = 'http://127.0.0.1:9';
const req = (id: string, statement: string) => ({ id, statement, importance: 'important' as const, source: { kind: 'buyer_answer' as const }, method: 'browser' as const });
// recorded obligations of store-dev-seeded-b (S5 every product page works; S6 list and page prices agree)
const OBL: Obligation[] = [
  { id: 'S5.1', requirementId: 'S5', span: 'Every product in the list has a working product page.', text: 'From the product list, each product can be opened and leads to its own product page.', kind: 'navigation', mandatory: true, evidence: 'browser', origin: 'ai' },
  { id: 'S5.2', requirementId: 'S5', span: 'working product page', text: 'Each product page loads without error and shows the product it belongs to.', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'ai' },
  { id: 'S6.1', requirementId: 'S6', span: 'A product shows the same price in the list', text: 'The product list shows the product price (Mug $12.00).', kind: 'visible', mandatory: true, oracle: { type: 'money', expr: { fixture: 'price.Mug' } }, evidence: 'browser', origin: 'ai' },
  { id: 'S6.2', requirementId: 'S6', span: 'A product shows the same price in the list and on its product page', text: 'The product page shows the product price (Mug $12.00).', kind: 'visible', mandatory: true, oracle: { type: 'money', expr: { fixture: 'price.Mug' } }, evidence: 'browser', origin: 'ai' },
  { id: 'S6.3', requirementId: 'S6', span: 'shows the same price in the list and on its product page', text: 'For every product, the price in the list equals the price on its product page.', kind: 'value', mandatory: true, evidence: 'browser', origin: 'ai' },
];
const open = (name: string, path: string, extra: Assertion[]): Pick<TestCase, 'steps' | 'assertions'> => ({
  steps: [{ op: 'navigate', path: '/products' }, { op: 'click', target: { role: 'link', name } }],
  assertions: [{ kind: 'urlPath', equals: path }, { kind: 'visible', target: { role: 'heading', name } }, { kind: 'httpOk' }, ...extra] });
// AI5 as the planner wrote it: serves S5 and S6, claims assertion 4 covers S6.2 and S6.3
const AI5: TestCase = { id: 'AI5', requirementIds: ['S5', 'S6'], title: 'Mug opens from the list, shows Mug and the list price $12.00', ...open('Mug', '/item/1', [{ kind: 'textPresent', text: '$12.00' }]),
  covers: [{ obligation: 'S5.1', assertions: [0] }, { obligation: 'S5.2', assertions: [1, 2] }, { obligation: 'S6.2', assertions: [3] }, { obligation: 'S6.3', assertions: [3] }] };
const AI10: TestCase = { id: 'AI10', requirementIds: ['S5'], title: 'Mug opens from the product list and its page loads', ...open('Mug', '/item/1', [{ kind: 'noConsoleErrors' }]) };
const store = (cases: TestCase[]): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'store-dev-seeded-b', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [req('S5', 'Every product in the list has a working product page.'), req('S6', 'A product shows the same price in the list and on its product page.')],
  obligations: OBL, fixtureFacts: { 'price.Mug': '$12.00', 'price.T-shirt': '$25.00', 'price.Cap': '$18.00' }, oracleDate: '2026-12-12', cases });
const att = (c: TestCase, attempt: number, failing: Record<number, string> = {}): CaseObservation => ({ caseId: c.id, attempt, completed: true, consoleErrors: [], finalUrl: O + '/item/1', finalStatus: 200, pageText: 'Mug $14.00',
  assertions: c.assertions.map((_, index) => (index in failing ? { index, observed: false, detail: failing[index]!, evidence: `E-${c.id}-${index}` } : { index, observed: true, detail: 'held' })) });
const run = (plan: InspectionPlan, cases: CaseObservation[]): Observations => ({ jobId: 'J', grantId: 'G', grantVersion: 1, planDigest: 'd', startedAt: '2026-12-14T00:00:00Z', finishedAt: '2026-12-14T00:01:00Z', browser: 'chromium', stopReason: 'completed', pages: [], notVisited: [], steps: [], cases, evidence: [], requestCount: cases.length });
const status = (v: ReturnType<typeof verify>, id: string) => v.requirements.find((r) => r.requirementId === id)!.status;

test('S5 false finding (2026-12-14): a failed price check of S6 inside a case that also serves S5 fails S6 only', () => {
  const plan = store([AI5, AI10]);
  const own = assertionOwners(plan, AI5);
  assert.deepEqual(own.map((o) => o.shared ? 'shared' : o.owners.join('+') || 'none'), ['S5', 'none', 'shared', 'S6'], 'the $12.00 check belongs to S6 by its computed value, whatever "covers" claims');
  const obs = run(plan, [att(AI5, 1, { 3: 'the page says $14.00' }), att(AI5, 2, { 3: 'the page says $14.00' }), att(AI10, 1), att(AI10, 2)]);
  const v = verify(plan, obs);
  assert.equal(v.cases.find((c) => c.caseId === 'AI5')!.status, 'FAIL', 'the case itself still failed');
  assert.equal(status(v, 'S6'), 'FAIL');
  assert.equal(status(v, 'S5'), 'INCONCLUSIVE', 'S5 is not failed by an S6 price (its own coverage gate still applies)');
  const alone = verify(store([AI5]), run(store([AI5]), [att(AI5, 1, { 3: 'the page says $14.00' }), att(AI5, 2, { 3: 'the page says $14.00' })]));
  assert.equal(status(alone, 'S5'), 'INCONCLUSIVE');
  assert.match(alone.requirements.find((r) => r.requirementId === 'S5')!.reason, /AI5 failed only on checks that are not about S5 \(check 4 belongs to S6\)/);
  const f = v.findings.find((x) => x.caseId === 'AI5')!;
  assert.deepEqual(f.requirementIds, ['S6']); assert.equal(f.title, 'A product shows the same price in the list and on its product page.');
});

test('a failure on a check S5 owns still fails S5 in the same shared case', () => {
  const plan = store([AI5]);
  const v = verify(plan, run(plan, [att(AI5, 1, { 0: 'on /404' }), att(AI5, 2, { 0: 'on /404' })]));
  assert.equal(status(v, 'S5'), 'FAIL'); assert.notEqual(status(v, 'S6'), 'FAIL');
  assert.deepEqual(v.findings.find((x) => x.caseId === 'AI5')!.requirementIds, ['S5']);
});

test('page health is shared: an HTTP error fails every requirement the case serves', () => {
  const plan = store([AI5]);
  const v = verify(plan, run(plan, [att(AI5, 1, { 2: 'HTTP 500' }), att(AI5, 2, { 2: 'HTTP 500' })]));
  assert.deepEqual(v.findings.find((x) => x.caseId === 'AI5')!.requirementIds, ['S5', 'S6']);
});

test('an assertion showing only another requirement\'s expected value is removed before the case runs; covers is renumbered', () => {
  const only5: TestCase = { ...AI5, id: 'AI9', requirementIds: ['S5'], covers: [{ obligation: 'S5.1', assertions: [0] }, { obligation: 'S5.2', assertions: [3, 1] }] };
  const iso = isolateCases(store([only5, AI5]));
  assert.equal(iso.changes.length, 1, 'AI5 serves S6, so its price check stays');
  assert.deepEqual(iso.changes[0]!.removedAssertions.map((r) => [r.index, r.belongsTo]), [[3, ['S6']]]);
  const c = iso.plan.cases.find((x) => x.id === 'AI9')!;
  assert.equal(c.assertions.length, 3); assert.ok(!c.assertions.some((a) => 'text' in a && a.text === '$12.00'));
  assert.deepEqual(c.covers, [{ obligation: 'S5.1', assertions: [0] }, { obligation: 'S5.2', assertions: [1] }]);
});

test('oracle provenance: an amount links only to a promise that states it or computes it, never by a shared word', () => {
  const plan = store([]);
  const c: TestCase = { id: 'X', requirementIds: ['S5'], title: 'x', steps: [{ op: 'navigate', path: '/item/1' }], assertions: [{ kind: 'textPresent', text: 'Product price $12.00' }] };
  const l = linkPlausible(OBL[1]!, c, 0);
  assert.equal(l.ok, false); assert.match(l.why, /asserts the amount \$12\.00, which this promise neither states nor has an independent expected value for/);
  const v = oracleValues(plan).get('S6.2')!;
  assert.ok(!('error' in v)); assert.equal(linkPlausible(OBL[3]!, { ...c, requirementIds: ['S6'] }, 0, v).ok, true);
  // a promise that states the amount itself owns it
  const fee: Obligation = { id: 'F.1', requirementId: 'F', span: 'Orders under $50 show a $5.00 delivery fee', text: '', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'rule' };
  assert.equal(linkPlausible(fee, { ...c, assertions: [{ kind: 'textPresent', text: 'Delivery fee $5.00' }] }, 0).ok, true);
});

// clinic-dev-seeded-b: C1 "book a free time and sees a confirmation", C4 "booked times are shown as taken"
const clinic = (cases: TestCase[]): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'clinic', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [req('C1', 'A signed-in patient can book a free time and sees a confirmation.'), req('C4', 'Booked times are shown as taken in the schedule.'), req('C5', 'Staff see every booking on the day list.')],
  access: [{ role: 'patient', loginPath: '/login', allowed: [], denied: [], crawl: true }, { role: 'staff', loginPath: '/login', allowed: [], denied: [], crawl: true }],
  obligations: [
    { id: 'C1.1', requirementId: 'C1', span: 'A signed-in patient can book a free time', text: '', kind: 'permission', mandatory: true, evidence: 'browser', origin: 'ai' },
    { id: 'C1.2', requirementId: 'C1', span: 'sees a confirmation', text: '', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'ai' },
    { id: 'C4.1', requirementId: 'C4', span: 'Booked times are shown as taken in the schedule.', text: '', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'ai' },
    { id: 'C5.1', requirementId: 'C5', span: 'Staff see every booking on the day list.', text: '', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'ai' },
  ], cases });
const book: TestCase = { id: 'AI3', requirementIds: ['C4'], role: 'patient', title: 'booked time shows as taken',
  steps: [{ op: 'navigate', path: '/schedule' }, { op: 'click', target: { role: 'button', name: 'Book 10:00' } }, { op: 'navigate', path: '/schedule' }],
  assertions: [{ kind: 'textInRow', row: '10:00', text: 'Booked' }, { kind: 'textInRow', row: '10:00', text: 'Taken' }] };

test('shared vocabulary never moves a check to another requirement: "Booked" in C4\'s case stays C4\'s', () => {
  const plan = clinic([book]);
  assert.deepEqual(isolateCases(plan).changes, [], 'nothing is removed on a shared word');
  const own = assertionOwners(plan, book);
  assert.deepEqual(own.map((o) => [o.owners, o.foreign]), [[['C4'], []], [['C4'], []]]);
  const v = verify(plan, run(plan, [att(book, 1, { 0: 'row says Taken' }), att(book, 2, { 0: 'row says Taken' })]));
  assert.equal(status(v, 'C4'), 'FAIL'); assert.notEqual(status(v, 'C1'), 'FAIL');
  // a single-requirement case: a check no requirement owns still counts against it (the evidence review judges that weak link)
  const loose: TestCase = { ...book, id: 'AI6', assertions: [{ kind: 'textPresent', text: 'Welcome back' }] };
  const p2 = clinic([loose]);
  assert.deepEqual(assertionOwners(p2, loose)[0]!.owners, []);
  assert.equal(status(verify(p2, run(p2, [att(loose, 1, { 0: 'missing' }), att(loose, 2, { 0: 'missing' })])), 'C4'), 'FAIL');
});

test('a case serving several requirements: a failed check none of them owns decides none of them', () => {
  const both: TestCase = { ...book, id: 'AI4', requirementIds: ['C4', 'C1'], assertions: [{ kind: 'notVisible', target: { role: 'button', name: 'Book 10:00' } }, { kind: 'textInRow', row: '10:00', text: 'Taken' }] };
  const plan = clinic([both]);
  const own = assertionOwners(plan, both);
  const v = verify(plan, run(plan, [att(both, 1, { 0: 'still shown' }), att(both, 2, { 0: 'still shown' })]));
  assert.deepEqual([own[0]!.owners, own[0]!.foreign], [[], []], 'an absent button shows no promise of C1 or C4');
  assert.notEqual(status(v, 'C4'), 'FAIL'); assert.notEqual(status(v, 'C1'), 'FAIL'); assert.equal(v.findings.length, 0);
  assert.match(v.requirements.find((r) => r.requirementId === 'C4')!.reason, /check 1 shows no promise of this requirement/);
});

test('actor: a check run as a patient cannot show what a requirement promises staff', () => {
  const asPatient: TestCase = { id: 'AI5', requirementIds: ['C5'], role: 'patient', title: 'day list', steps: [{ op: 'navigate', path: '/day' }], assertions: [{ kind: 'textPresent', text: 'every booking on the day list' }] };
  const own = assertionOwners(clinic([asPatient]), asPatient);
  assert.deepEqual(own[0]!.owners, []); assert.match(own[0]!.why, /C5 is about staff, but the case acts as patient/);
  assert.deepEqual(assertionOwners(clinic([{ ...asPatient, role: 'staff' }]), { ...asPatient, role: 'staff' })[0]!.owners, ['C5']);
});

test('phase 1 §3C: non-numeric contamination — another requirement\'s words or another record never fail this one', () => {
  const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'x', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
    requirements: [req('A', 'The pricing page shows the opening hours.'), req('B', 'The team page lists the dentists.')],
    obligations: [
      { id: 'A.1', requirementId: 'A', span: 'The pricing page shows the opening hours.', text: '', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'rule' },
      { id: 'B.1', requirementId: 'B', span: 'The team page lists the dentists.', text: '', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'rule' },
    ], cases: [] };
  const both: TestCase = { id: 'AI1', requirementIds: ['A', 'B'], title: 'x', steps: [{ op: 'navigate', path: '/pricing' }],
    assertions: [{ kind: 'textPresent', text: 'opening hours' }, { kind: 'textPresent', text: 'dentists' }] };
  const p = { ...plan, cases: [both] };
  const own = assertionOwners(p, both);
  assert.deepEqual(own.map((o) => o.owners), [['A'], ['B']]);
  const v = verify(p, run(p, [{ ...att(both, 1, { 1: 'not found' }), isolated: true }, { ...att(both, 2, { 1: 'not found' }), isolated: true }]));
  assert.equal(v.requirements.find((r) => r.requirementId === 'B')!.status, 'FAIL');
  assert.notEqual(v.requirements.find((r) => r.requirementId === 'A')!.status, 'FAIL', 'a word of B never fails A');
  // another record: the case booked 10:00, a check on the 11:00 row cannot show what happened to the booked time
  const outcome: Obligation = { id: 'C.1', requirementId: 'C', span: 'the booked time becomes taken', text: '', kind: 'outcome', mandatory: true, evidence: 'browser', origin: 'rule' };
  const acted: TestCase = { id: 'AI2', requirementIds: ['C'], title: 'x', steps: [{ op: 'navigate', path: '/s' }, { op: 'click', target: { role: 'button', name: 'Book 10:00' } }],
    assertions: [{ kind: 'textInRow', row: '11:00', text: 'taken' }, { kind: 'textInRow', row: '10:00', text: 'taken' }] };
  assert.equal(linkPlausible(outcome, acted, 0).ok, false, 'wrong record');
  assert.equal(linkPlausible(outcome, acted, 1).ok, true);
});

// Requirement compiler, independent oracle and obligation gate (deterministic; no model involved).
// Includes the replay of the two recorded false passes of the frozen library run (docs/eval/2026-12-12T19-15-31-…):
// the exact cases the agent proposed then must not pass any more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  OracleError, clauses, evaluateOracle, finalizeObligations, linkPlausible, obligationCoverage, promiseWords, ruleCompile, showsValue, uncoveredWords, verify,
  type InspectionPlan, type Obligation, type Observations, type TestCase,
} from '../index.js';

const ctx = { requirement: 'The late fee is $0.50 for each day a book is overdue.', fixtures: { 'overdueDays.The Old Map': 5, 'price.Mug': '$12.00', 'loan.1': 'The Old Map', 'loan.2': 'River Songs', renewal: '2027-01-31' }, inputs: { quantity: '3' }, today: '2026-12-12' };

test('oracle: dates, money and counts are computed from the requirement, approved test data and inputs only', () => {
  const due = evaluateOracle({ type: 'date', base: { today: true }, addDays: { req: '14 days' } }, { ...ctx, requirement: 'The due date is 14 days after checkout.' });
  assert.equal(due.canonical, '2026-12-26'); assert.ok(due.renderings.includes('Dec 26, 2026')); assert.deepEqual(due.sources.sort(), ['requirement', 'run_date']);
  const fee = evaluateOracle({ type: 'money', expr: { mul: [{ req: '$0.50' }, { fixture: 'overdueDays.The Old Map' }] } }, ctx);
  assert.equal(fee.canonical, '$2.50'); assert.match(fee.derivation, /\$0\.50 × overdueDays\.The Old Map \(5\) = \$2\.50/);
  const total = evaluateOracle({ type: 'money', expr: { percentOff: [{ mul: [{ fixture: 'price.Mug' }, { input: 'quantity' }] }, { req: '10%' }] } }, { ...ctx, requirement: 'SAVE10 takes 10% off.' });
  assert.equal(total.canonical, '$32.40', '$12 × 3 less 10%, exact');
  assert.equal(evaluateOracle({ type: 'number', expr: { count: 'loan.' } }, ctx).canonical, '2');
  assert.equal(evaluateOracle({ type: 'money', expr: { mul: [{ req: '2,500₮' }, { input: 'quantity' }] } }, { ...ctx, requirement: 'Each ticket costs 2,500₮.' }).canonical, '7,500₮');
  assert.equal(evaluateOracle({ type: 'money', expr: { mul: [{ req: '$0.125' }, { req: '1 item' }] } }, { ...ctx, requirement: 'A fee of $0.125 per 1 item.' }).canonical, '$0.13', 'half-up to the cent, once, at the end');
  assert.equal(evaluateOracle({ type: 'date', base: { fixture: 'renewal' }, addDays: { req: '0 days' } }, { ...ctx, requirement: 'renews after 0 days' }).canonical, '2027-01-31');
});

test('oracle: values the requirement does not state, unknown facts and page values are refused', () => {
  assert.throws(() => evaluateOracle({ type: 'money', expr: { mul: [{ req: '$1.00' }, { fixture: 'overdueDays.The Old Map' }] } }, ctx), OracleError, 'a rate the requirement does not state');
  assert.throws(() => evaluateOracle({ type: 'money', expr: { fixture: 'fees shown on the page' } }, ctx), /no approved test-data fact/);
  assert.throws(() => evaluateOracle({ type: 'money', expr: { page: 'Late fees owed' } } as never, ctx), /unknown oracle expression/, 'there is no way to read the page');
  assert.throws(() => evaluateOracle({ type: 'date', base: { today: true }, addDays: { req: '$0.50' } }, ctx), /whole days/);
});

test('oracle: a value is shown only by an exact, bounded rendering', () => {
  const fee = evaluateOracle({ type: 'money', expr: { mul: [{ req: '$0.50' }, { fixture: 'overdueDays.The Old Map' }] } }, ctx);
  assert.ok(showsValue('Late fees owed: $2.50', fee));
  assert.ok(!showsValue('Late fees owed: $12.50', fee), '$12.50 is not $2.50');
  assert.ok(!showsValue('Late fees owed: $2.505', fee));
  assert.ok(!showsValue('Late fees owed: $5.00', fee));
});

test('compiler: a requirement becomes atomic obligations; nothing promised is dropped', () => {
  assert.deepEqual(clauses('A signed-in member can borrow an available book and sees the date it is due back.'), ['A signed-in member can borrow an available book', 'sees the date it is due back']);
  const l1 = ruleCompile({ id: 'L1', statement: 'A signed-in member can borrow an available book and sees the date it is due back.' });
  assert.deepEqual(l1.map((o) => [o.id, o.kind]), [['L1.1', 'action'], ['L1.2', 'visible']]);
  assert.equal(ruleCompile({ id: 'S6', statement: 'A product shows the same price in the list and on its product page.' }).length, 1, 'a verbless tail stays with its clause');
  assert.equal(ruleCompile({ id: 'M', statement: 'Нэвтэрсэн гишүүн боломжтой ном зээлж, буцаах огноог нь харна.' }).length, 2, 'Mongolian clauses split on the converb');

  // a decomposition that skips "sees the date it is due back" is completed by the coverage review
  const stmt = 'A signed-in member can borrow an available book and sees the date it is due back.';
  const f = finalizeObligations({ id: 'L1', statement: stmt }, [{ span: 'can borrow an available book', text: 'borrow a book', kind: 'action' }, { span: 'a member may renew twice', kind: 'action' }]);
  assert.equal(f.dropped.length, 1, 'a span that is not in the requirement is dropped');
  assert.ok(f.obligations.some((o) => o.origin === 'coverage_review' && /due back/.test(o.span)));
  assert.deepEqual(uncoveredWords(stmt, f.obligations), []);
  // an obligation may not be made optional when nothing else covers it
  const g = finalizeObligations({ id: 'X', statement: 'The customer receives an email.' }, [{ span: 'receives an email', kind: 'message', mandatory: false }]);
  assert.equal(g.obligations[0]!.mandatory, true);
});

// the founder's example: checkout, a computed due date, shown, and kept
const DUE = 'A borrowed book must display and persist a due date 14 days after checkout.';
const dueObligations = (): Obligation[] => finalizeObligations({ id: 'D1', statement: DUE }, [
  { span: 'A borrowed book', text: 'the member checks out a book', kind: 'action' },
  { span: 'a due date 14 days after checkout', text: 'the due date is checkout + 14 days', kind: 'value', oracle: { type: 'date', base: { today: true }, addDays: { req: '14 days' } } },
  { span: 'display', text: 'the due date is shown', kind: 'visible' },
  { span: 'persist', text: 'the due date is kept after reopening', kind: 'persisted' },
]).obligations;
const borrow = (extra: TestCase['steps'], assertions: TestCase['assertions']): TestCase => ({ id: 'AI1', requirementIds: ['D1'], title: 'borrow', role: 'member',
  steps: [{ op: 'navigate', path: '/catalogue' }, { op: 'click', target: { role: 'button', name: 'Borrow Night Garden' } }, ...extra], assertions });
const planOf = (cases: TestCase[], obligations: Obligation[], statement = DUE, id = 'D1'): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases, obligations, oracleDate: '2026-12-12',
  requirements: [{ id, statement, importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }], websiteCheck: { enabled: false, viewports: [] }, syntheticValues: {}, access: [{ role: 'member', loginPath: '/login', allowed: [], denied: [], crawl: false }] });
const passed = (cases: TestCase[]): Observations => ({ jobId: 'j', grantId: 'G', grantVersion: 1, planDigest: 'x', startedAt: '', finishedAt: '', browser: '', stopReason: 'completed', pages: [], notVisited: [], steps: [], evidence: [], requestCount: 0,
  cases: cases.map((c) => ({ caseId: c.id, attempt: 1, completed: true, consoleErrors: [], finalUrl: '/x', finalStatus: 200, pageText: '…', isolated: true, assertions: c.assertions.map((_, index) => ({ index, observed: true, detail: '', evidence: 'E' })) })) });

test('obligation gate: a successful checkout is not evidence for the computed, shown and kept due date', () => {
  const obs = dueObligations();
  const only = [borrow([], [{ kind: 'textPresent', text: 'Borrowed' }])];
  const r1 = verify(planOf(only, obs), passed(only)).requirements[0]!;
  assert.equal(r1.status, 'INCONCLUSIVE'); assert.match(r1.reason, /D1\.2/); assert.equal(r1.obligations!.filter((o) => !o.covered).length, 3);

  const shown = [borrow([], [{ kind: 'textPresent', text: 'Borrowed' }, { kind: 'textPresent', text: 'Due back on 2026-12-26' }])];
  const r2 = verify(planOf(shown, obs), passed(shown)).requirements[0]!;
  assert.equal(r2.status, 'INCONCLUSIVE', 'shown right after checkout, but never re-opened'); assert.match(r2.reason, /opened again/);

  const wrongDate = [borrow([{ op: 'navigate', path: '/my-loans' }], [{ kind: 'textPresent', text: 'Due back on 2026-12-25' }])];
  assert.equal(verify(planOf(wrongDate, obs), passed(wrongDate)).requirements[0]!.status, 'INCONCLUSIVE', 'a date other than the independently computed one shows nothing');

  const general = [borrow([{ op: 'navigate', path: '/my-loans' }], [{ kind: 'textPresent', text: 'Borrowed' }, { kind: 'textPresent', text: 'Due back on' }])];
  assert.match(verify(planOf(general, obs), passed(general)).requirements[0]!.reason, /record the case acted on/, 'a list page: the text must be on the borrowed book (the recorded false pass)');
  const full = [borrow([{ op: 'navigate', path: '/my-loans' }], [{ kind: 'textPresent', text: 'Borrowed' }, { kind: 'textInRow', row: 'Night Garden', text: 'Due back on 2026-12-26' }])];
  const r4 = verify(planOf(full, obs), passed(full)).requirements[0]!;
  assert.equal(r4.status, 'PASS', r4.reason); assert.ok(r4.obligations!.every((o) => o.covered));
});

test('obligation gate: vocabulary comes from the requirement, not from a word list', () => {
  for (const [statement, weak, strong] of [
    ['The customer sees the delivery date after placing an order.', 'Order received', 'Estimated delivery date: Friday'],
    ['The invoice shows the remaining balance after a partial payment.', 'Payment recorded', 'Remaining balance'],
    ['The policy page shows the insurance coverage of the patient.', 'Policy details', 'Insurance coverage: dental'],
    ['The receipt lists the tax amount.', 'Thank you', 'Tax amount'],
  ] as const) {
    const o = finalizeObligations({ id: 'V1', statement }, []).obligations;
    const c = (text: string): TestCase[] => [{ id: 'AI1', requirementIds: ['V1'], title: 't', steps: [{ op: 'navigate', path: '/x' }], assertions: [{ kind: 'textPresent', text }] }];
    assert.equal(verify(planOf(c(weak), o, statement, 'V1'), passed(c(weak))).requirements[0]!.status, 'INCONCLUSIVE', `${statement} / ${weak}`);
    assert.equal(verify(planOf(c(strong), o, statement, 'V1'), passed(c(strong))).requirements[0]!.status, 'PASS', `${statement} / ${strong}`);
  }
});

test('obligation gate: a change to one record must be seen on that record', () => {
  const stmt = 'Returning a book makes it available in the catalogue again.';
  const o = finalizeObligations({ id: 'L3', statement: stmt }, []).obligations;
  const ret = (assertions: TestCase['assertions']): TestCase[] => [{ id: 'AI3', requirementIds: ['L3'], title: 'return', role: 'member', steps: [{ op: 'navigate', path: '/my-loans' }, { op: 'click', target: { role: 'button', name: 'Return The Old Map' } }, { op: 'navigate', path: '/catalogue' }], assertions }];
  const page = ret([{ kind: 'textPresent', text: 'Available' }]);
  assert.equal(verify(planOf(page, o, stmt, 'L3'), passed(page)).requirements[0]!.status, 'INCONCLUSIVE', '"Available" is true of other books too');
  const row = ret([{ kind: 'textInRow', row: 'The Old Map', text: 'Available' }]);
  assert.equal(verify(planOf(row, o, stmt, 'L3'), passed(row)).requirements[0]!.status, 'PASS');
});

test('obligation gate: a calculation without an independent expected value cannot pass', () => {
  const stmt = 'The late fee is $0.50 for each day a book is overdue.';
  const noOracle = finalizeObligations({ id: 'L4', statement: stmt }, []).obligations;
  const c: TestCase[] = [{ id: 'AI4', requirementIds: ['L4'], title: 'fees', role: 'member', steps: [{ op: 'navigate', path: '/fees' }], assertions: [{ kind: 'textPresent', text: 'Late fees owed: $2.50' }] }];
  const r = verify(planOf(c, noOracle, stmt, 'L4'), passed(c)).requirements[0]!;
  assert.equal(r.status, 'INCONCLUSIVE'); assert.match(r.reason, /independent source/);
  const withOracle = finalizeObligations({ id: 'L4', statement: stmt }, [{ span: 'The late fee is $0.50 for each day a book is overdue', kind: 'value', oracle: { type: 'money', expr: { mul: [{ req: '$0.50' }, { fixture: 'overdueDays.The Old Map' }] } } }]).obligations;
  const p = { ...planOf(c, withOracle, stmt, 'L4'), fixtureFacts: ctx.fixtures };
  assert.equal(verify(p, passed(c)).requirements[0]!.status, 'PASS');
  const wrong: TestCase[] = [{ ...c[0]!, assertions: [{ kind: 'textPresent', text: 'Late fees owed: $5.00' }] }];
  assert.equal(verify({ ...p, cases: wrong }, passed(wrong)).requirements[0]!.status, 'INCONCLUSIVE', 'the circular $5.00 read from a defective page shows nothing');
  // adversarial: an oracle that smuggles a value the requirement does not state is refused, so the value has no source
  const smuggled = finalizeObligations({ id: 'L4', statement: stmt }, [{ span: 'The late fee is $0.50 for each day a book is overdue', kind: 'value', oracle: { type: 'money', expr: { req: '$5.00' } } }]).obligations;
  const r5 = verify({ ...p, obligations: smuggled, cases: wrong }, passed(wrong)).requirements[0]!;
  assert.equal(r5.status, 'INCONCLUSIVE'); assert.match(r5.reason, /not stated in the requirement/);
});

test('links: a page loading or a refusal-less check never shows a promise', () => {
  const [o] = ruleCompile({ id: 'R', statement: 'A member cannot have more than 3 books on loan at the same time.' });
  const c = (a: TestCase['assertions']): TestCase => ({ id: 'AI2', requirementIds: ['R'], title: 't', steps: [{ op: 'navigate', path: '/x' }], assertions: a });
  assert.equal(o!.kind, 'refusal');
  assert.equal(linkPlausible(o!, c([{ kind: 'httpOk' }]), 0).ok, false);
  assert.equal(linkPlausible(o!, c([{ kind: 'textPresent', text: 'You already have 3 books on loan. Return one first.' }]), 0).ok, true);
  assert.equal(linkPlausible(o!, c([{ kind: 'textAbsent', text: 'Borrowed' }]), 0).ok, true);
});

// replay of the two false passes of the frozen library run: the very cases the agent proposed and that passed
// The recorded run belongs to the private evaluation record (it includes held-out cases), so the public source copy has
// no such file: there the test is reported as skipped with this reason, never as passed.
const RECORDED_RUN = fileURLToPath(new URL('../../../../docs/eval/2026-12-12T19-15-31-agent-anthropic/results.jsonl', import.meta.url));
test('regression: the recorded false passes (library-bl-a L1, library-bl-mn L1) no longer pass', { skip: existsSync(RECORDED_RUN) ? false : 'needs the private evaluation record (not in the public source)' }, () => {
  const lines = readFileSync(RECORDED_RUN, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { scenario: string; cases: TestCase[]; rows: { id: string; outcome: string }[] });
  const LIB_L1 = { 'library-bl-a': 'A signed-in member can borrow an available book and sees the date it is due back.', 'library-bl-mn': 'Нэвтэрсэн гишүүн боломжтой ном зээлж, буцаах огноог нь харна.' } as Record<string, string>;
  let replayed = 0;
  for (const l of lines.filter((x) => x.rows.some((r) => r.id === 'L1' && r.outcome === 'FN_wrong_pass'))) {
    const cases = l.cases.filter((c) => c.requirementIds.includes('L1'));
    const plan: InspectionPlan = { ...planOf(cases, ruleCompile({ id: 'L1', statement: LIB_L1[l.scenario]! }), LIB_L1[l.scenario]!, 'L1') };
    const r = verify(plan, passed(cases)).requirements[0]!;
    assert.equal(r.status, 'INCONCLUSIVE', `${l.scenario}: ${r.reason}`);
    replayed++;
  }
  assert.equal(replayed, 2, 'both recorded false passes replayed');
});

test('links: a permission is an ability ("can borrow") or a refusal ("cannot open"), judged accordingly', () => {
  const can: Obligation = { id: 'P.1', requirementId: 'P', span: 'A signed-in member can borrow an available book', text: 'borrow', kind: 'permission', mandatory: true, evidence: 'browser', origin: 'ai' };
  const cannot: Obligation = { ...can, id: 'P.2', span: 'Members cannot open the staff inventory page' };
  const c = (a: TestCase['assertions']): TestCase => ({ id: 'AI1', requirementIds: ['P'], title: 't', steps: [{ op: 'navigate', path: '/catalogue' }, { op: 'click', target: { role: 'button', name: 'Borrow Night Garden' } }], assertions: a });
  assert.equal(linkPlausible(can, c([{ kind: 'textPresent', text: 'Borrowed: Night Garden' }]), 0).ok, true);
  assert.equal(linkPlausible(cannot, c([{ kind: 'textPresent', text: 'Borrowed: Night Garden' }]), 0).ok, false);
  assert.equal(linkPlausible(cannot, c([{ kind: 'textPresent', text: 'Staff only' }]), 0).ok, true, 'the requirement\'s own word "staff"');
});

test('links: the record a case created is found by the value it typed; Mongolian roots match across suffixes', () => {
  const stmt = 'A librarian can add a new book to the catalogue.';
  const o: Obligation = { id: 'L7.2', requirementId: 'L7', span: 'A librarian can add a new book to the catalogue', text: 'the new book appears', kind: 'outcome', mandatory: true, evidence: 'browser', origin: 'ai' };
  const c: TestCase = { id: 'AI7', requirementIds: ['L7'], title: 'add', role: 'librarian', steps: [{ op: 'navigate', path: '/staff/inventory' }, { op: 'fill', target: { label: 'Title' }, value: { synthetic: 'bookTitle' } }, { op: 'click', target: { role: 'button', name: 'Add book' } }, { op: 'navigate', path: '/catalogue' }], assertions: [{ kind: 'textPresent', text: 'Moonlit Atlas' }] };
  assert.equal(linkPlausible(o, c, 0, undefined, { bookTitle: 'Moonlit Atlas' }).ok, true);
  assert.equal(linkPlausible(o, c, 0, undefined, {}).ok, false, 'without knowing what was typed, the title says nothing');
  void stmt;
  const mn: Obligation = { id: 'M.1', requirementId: 'M', span: 'Нэвтэрсэн гишүүн боломжтой ном зээлж', text: 'зээлэх', kind: 'action', mandatory: true, evidence: 'browser', origin: 'rule' };
  const mc: TestCase = { id: 'AI1', requirementIds: ['M'], title: 't', steps: [{ op: 'navigate', path: '/catalogue' }, { op: 'click', target: { role: 'button', name: 'Зээлэх Night Garden' } }], assertions: [{ kind: 'textPresent', text: 'Зээллээ: Night Garden' }] };
  assert.equal(linkPlausible(mn, mc, 0).ok, true);
});

test('links: an approved test-data fact about the same kind of value is an independent expected value', () => {
  const o: Obligation = { id: 'S6.1', requirementId: 'S6', span: 'A product shows the same price in the list and on its product page', text: 'same price', kind: 'value', mandatory: true, evidence: 'browser', origin: 'rule' };
  const c: TestCase = { id: 'AI6', requirementIds: ['S6'], title: 'price', steps: [{ op: 'navigate', path: '/item/1' }], assertions: [{ kind: 'textPresent', text: '$12.00' }, { kind: 'textPresent', text: '$14.00' }] };
  const facts = { 'price.Mug': '$12.00', 'stock.Mug': 5 };
  assert.equal(linkPlausible(o, c, 0, undefined, {}, facts).ok, true, '$12.00 is the approved price');
  assert.equal(linkPlausible(o, c, 1, undefined, {}, facts).ok, false, '$14.00 read from a defective page is not');
  assert.equal(linkPlausible(o, c, 0, undefined, {}, { 'stock.Mug': '$12.00' }).ok, false, 'a fact about something else (stock) does not count');
});

test('links: a confirmation is the application\'s answer right after the action; a dated fact is an expected date', () => {
  const [, o] = ruleCompile({ id: 'C1', statement: 'A signed-in patient can book a free time and sees a confirmation.' });
  const c = (extra: TestCase['steps'], text: string): TestCase => ({ id: 'AI1', requirementIds: ['C1'], title: 't', steps: [{ op: 'navigate', path: '/schedule' }, { op: 'click', target: { role: 'button', name: 'Book 09:00' } }, ...extra], assertions: [{ kind: 'textPresent', text }] });
  assert.equal(linkPlausible(o!, c([], 'Your appointment is booked'), 0).ok, true, 'refers to the booking, right after it');
  assert.equal(linkPlausible(o!, c([{ op: 'navigate', path: '/schedule' }], 'Your appointment is booked'), 0).ok, false, 'on another page later it is not the answer to the action');
  assert.equal(linkPlausible(o!, c([], 'Welcome back'), 0).ok, false, 'unrelated text is not a confirmation');
  const k2: Obligation = { id: 'K2.1', requirementId: 'K2', span: 'Pro users see a renewal date in the future', text: 'renewal date in the future', kind: 'value', mandatory: true, evidence: 'browser', origin: 'rule' };
  const kc: TestCase = { id: 'AI2', requirementIds: ['K2'], title: 't', role: 'pro', steps: [{ op: 'navigate', path: '/account' }], assertions: [{ kind: 'textPresent', text: '2027-01-31' }, { kind: 'textPresent', text: '2020-01-31' }] };
  assert.equal(linkPlausible(k2, kc, 0, undefined, {}, { 'pro.renewalDate': '2027-01-31' }).ok, true);
  assert.equal(linkPlausible(k2, kc, 1, undefined, {}, { 'pro.renewalDate': '2027-01-31' }).ok, false);
});

test('compiler semantics: conjunctions, exceptions, conditions, negation, clarified scope, omissions and added promises', () => {
  const kinds = (s: string) => ruleCompile({ id: 'R', statement: s }).map((o) => [o.kind, o.span]);
  // a conjunction of two promises with their own verbs is two obligations; a verbless tail stays with its clause
  assert.deepEqual(kinds('After booking, the patient sees a confirmation message and the booking is listed in My bookings.'), [['message', 'After booking, the patient sees a confirmation message'], ['visible', 'the booking is listed in My bookings']]);
  assert.equal(kinds('A product shows the same price in the list and on its product page.').length, 1);
  // an exception is a promise of its own (a refusal), not a detail to drop
  assert.deepEqual(kinds('Every member can borrow books, except suspended members.'), [['action', 'Every member can borrow books'], ['refusal', 'except suspended members']]);
  // a condition says when, and its words never count as the promise
  const cond = ruleCompile({ id: 'R', statement: 'If the slot is taken, the booking is refused and the patient sees "This time is already taken".' });
  assert.equal(cond[0]!.trigger, 'If the slot is taken,'); assert.equal(cond[0]!.kind, 'refusal');
  assert.ok(!promiseWords(cond[0]!).includes('slot'), 'the condition does not link an assertion');
  // negation and scope keep their meaning
  assert.equal(kinds('Staff must not see patients of other clinics.')[0]![0], 'permission');
  // a clarified requirement: the answer (where it is shown) is a promise; the question is not
  const cl = 'Booking a check-up shows a confirmation — Where is it shown? On the My bookings page, with the booked time.';
  assert.deepEqual(kinds(cl), [['visible', 'Booking a check-up shows a confirmation'], ['visible', 'On the My bookings page, with the booked time']]);
  // every rule obligation quotes the statement word for word
  for (const s of [cl, 'The cart keeps items, and the total is updated.']) assert.ok(ruleCompile({ id: 'R', statement: s }).every((o) => s.includes(o.span)));
  // omission: a model decomposition that leaves out the exception is completed; an added promise is dropped
  const f = finalizeObligations({ id: 'E', statement: 'Every member can borrow books, except suspended members.' }, [{ span: 'Every member can borrow books', kind: 'action' }, { span: 'members get a reminder email', kind: 'message' }]);
  assert.ok(f.obligations.some((o) => /suspended/.test(o.span)), 'the left-out exception is added back');
  assert.ok(f.dropped.some((d) => /reminder/.test(d.span)), 'a promise the requirement does not make is not added');
});

test('regression: source files hold no control characters (a shell patch once turned \b into a backspace and silently broke two rules)', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const bad: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (f === 'node_modules' || f === 'dist') continue; if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|mjs|js)$/.test(f) && /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(readFileSync(p, 'utf8'))) bad.push(p); } };
  for (const pkg of ['core', 'ai', 'worker', 'agent', 'control']) walk(join(root, pkg, 'src'));
  assert.deepEqual(bad, []);
  // the rule it broke: "cannot" makes a permission a refusal, shown by the forbidden outcome being absent
  const o = { id: 'K1.1', requirementId: 'K1', span: 'Users on the Free plan cannot use advanced exports', text: 'x', kind: 'permission' as const, mandatory: true, evidence: 'browser' as const, origin: 'rule' as const };
  const c: TestCase = { id: 'C', requirementIds: ['K1'], title: 'x', role: 'free', steps: [{ op: 'navigate', path: '/exports' }], assertions: [{ kind: 'textAbsent', text: 'Export ready' }] };
  assert.equal(linkPlausible(o, c, 0).ok, true);
});

test('oracle semantics: calendar days in the plan time zone, month/year/leap boundaries, rounding once, exact money', async () => {
  const { todayIn } = await import('../index.js');
  // the business day, not the server's: 17:30 UTC is already the next day in Ulaanbaatar (UTC+8)
  const at = new Date('2026-12-12T17:30:00Z');
  assert.equal(todayIn('UTC', at), '2026-12-12'); assert.equal(todayIn('Asia/Ulaanbaatar', at), '2026-12-13');
  assert.equal(todayIn('America/Los_Angeles', new Date('2026-12-13T05:00:00Z')), '2026-12-12');
  assert.throws(() => todayIn('Mars/Base', at), /unknown time zone/);
  const day = (base: string, days: string, requirement: string) => evaluateOracle({ type: 'date', base: { fixture: 'start' }, addDays: { req: days } }, { ...ctx, fixtures: { start: base }, requirement }).canonical;
  assert.equal(day('2026-12-25', '14 days', 'due 14 days later'), '2027-01-08', 'across a year boundary');
  assert.equal(day('2028-02-20', '10 days', 'due 10 days later'), '2028-03-01', 'a leap year has 29 February');
  assert.equal(day('2027-02-20', '10 days', 'due 10 days later'), '2027-03-02');
  // money: rounded once at the end (3 × $0.335 = $1.005 → $1.01), never per item ($0.34 × 3 = $1.02), no binary float error
  assert.equal(evaluateOracle({ type: 'money', expr: { mul: [{ req: '$0.335' }, { input: 'quantity' }] } }, { ...ctx, requirement: 'Each sticker costs $0.335.' }).canonical, '$1.01');
  assert.equal(evaluateOracle({ type: 'money', expr: { add: [{ req: '$0.10' }, { req: '$0.20' }] } }, { ...ctx, requirement: 'A $0.10 fee plus a $0.20 fee.' }).canonical, '$0.30');
  // a value the requirement does not state is refused, never guessed
  assert.throws(() => evaluateOracle({ type: 'money', expr: { req: '$9.99' } }, { ...ctx, requirement: 'A small fee applies.' }), OracleError);
});

// Phase 4.6 obligation register: one state per obligation with a reason and a next action; exact funnel counts; no PASS
// from absent evidence, no FAIL from failed discovery; critical unresolved obligations stay visible; retest trends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { obligationRegister, type RegisterInput } from '../index.js';

const req = (id: string, statement: string, readiness: RegisterInput['requirements'][number]['readiness'] = 'ready', importance = 'important', unclear = false) => ({ id, statement, importance, readiness, ...(unclear ? { unclear } : {}) });
const run = (jobId: string, at: string, rs: [string, string, string?, string?][], stopReason = 'completed') => ({ jobId, at, stopReason, requirements: rs.map(([id, status, reason = '', state]) => ({ id, status: status as never, reason, ...(state ? { state } : {}) })) });

test('each state with its reason and next action; failed discovery is never a failure; a person decides machine failures', () => {
  const r = obligationRegister({
    documentItems: [{ id: 'A', excerpt: 'a', approved: true }, { id: 'X', excerpt: 'The app should feel modern.', candidate: 'ambiguous', approved: false }, { id: 'Y', excerpt: 'Hosting is paid yearly.', approved: false }],
    requirements: [req('A', 'Guests can book a table'), req('B', 'The total includes 10% VAT'), req('C', 'Admins see the audit log', 'ready', 'critical'), req('D', 'Staff export invoices', 'ready'),
      req('E', 'Support answers within one day', 'needs_person'), req('F', 'Refunds appear in the history', 'needs_access'), req('G', 'Coupons reduce the price', 'no_check'), req('H', 'Login works for patients'), req('I', 'Search answers in time', 'ready', 'important', true)],
    runs: [run('j2', '2026-12-02', [['A', 'PASS', 'shown by C1#1'], ['B', 'FAIL', 'total was 100.00, expected 110.00'], ['C', 'FAIL', 'the log page shows nothing', 'under_review'],
      ['D', 'NOT_TESTED', 'the export button could not be found'], ['H', 'BLOCKED_ACCESS', 'the test account password was refused'], ['I', 'INCONCLUSIVE', 'unstable result']])],
  });
  const s = Object.fromEntries(r.rows.map((x) => [x.id, [x.state, x.next]]));
  assert.deepEqual(s, {
    A: ['verified', 'none'], B: ['confirmed_failure', 'fix_and_retest'], C: ['human_review', 'review_finding'], D: ['not_found', 'locate_feature'],
    E: ['untested', 'person_judges'], F: ['blocked', 'give_access'], G: ['untested', 'add_check'], H: ['blocked', 'give_access'], I: ['untested', 'clarify'],
    X: ['human_review', 'decide_inclusion'], Y: ['out_of_scope', 'none'],
  });
  for (const x of r.rows.filter((y) => y.state !== 'verified')) assert.ok(x.reason.length > 5, `${x.id} has a reason`);
  assert.deepEqual(r.criticalOpen.map((x) => x.id), ['C'], 'a critical obligation under review stays visible');
});

test('funnel counts are exact: found, approved, testable, attempted, proven', () => {
  const r = obligationRegister({
    documentItems: [{ id: 'A', excerpt: 'a', approved: true }, { id: 'B', excerpt: 'b', approved: true }, { id: 'X', excerpt: 'x', candidate: 'potential', approved: false }],
    requirements: [req('A', 'a'), req('B', 'b', 'no_check'), req('T', 'typed by the buyer', 'website_check')],
    runs: [run('j1', '2026-12-01', [['A', 'PASS'], ['T', 'NOT_TESTED', 'not executed']])],
  });
  assert.deepEqual(r.funnel, { found: 4, approved: 3, testable: 2, attempted: 1, proven: 1 });
  assert.equal(Object.values(r.byState).reduce((a, b) => a + b, 0), r.rows.length, 'every row has exactly one state');
});

test('no PASS from absent evidence: with no run, nothing is verified; a stop on our side is blocked with a free recovery', () => {
  const none = obligationRegister({ documentItems: [], requirements: [req('A', 'a'), req('B', 'b')], runs: [] });
  assert.equal(none.byState.verified, 0); assert.deepEqual(none.rows.map((x) => x.next), ['run_inspection', 'run_inspection']);
  const ours = obligationRegister({ documentItems: [], requirements: [req('A', 'a')], runs: [run('j', 't', [['A', 'INCONCLUSIVE', 'the inspection could not run: worker lost']], 'the inspection could not run: worker lost')] });
  assert.deepEqual([ours.rows[0]!.state, ours.rows[0]!.next], ['blocked', 'recovery_run']);
});

test('possible gap: nothing the inspection read mentions the feature; it is a question for the developer, never a failure', () => {
  const inventory = { pages: [{ path: '/', title: 'Clinic', controls: [{ name: 'Book an appointment' }] }, { path: '/doctors', title: 'Our doctors' }] };
  const r = obligationRegister({ documentItems: [], requirements: [req('A', 'Patients download invoices as PDF', 'no_check'), req('B', 'Patients book an appointment with a doctor', 'no_check')], runs: [], inventory });
  assert.deepEqual(r.rows.map((x) => [x.id, x.state]), [['A', 'possible_gap'], ['B', 'untested']]);
  assert.match(r.rows[0]!.reason, /none of the 2 page\(s\)/); assert.equal(r.rows[0]!.next, 'locate_feature');
  assert.equal(r.byState.confirmed_failure, 0);
});

test('retest trends: fixed, regressed, persistent, new failure, still verified', () => {
  const r = obligationRegister({ documentItems: [], requirements: ['A', 'B', 'C', 'D', 'E'].map((x) => req(x, x)),
    runs: [run('j2', '2', [['A', 'PASS'], ['B', 'FAIL'], ['C', 'FAIL'], ['D', 'FAIL'], ['E', 'PASS']]), run('j1', '1', [['A', 'FAIL'], ['B', 'PASS'], ['C', 'FAIL'], ['E', 'PASS']])] });
  assert.deepEqual(r.rows.map((x) => x.trend), ['fixed', 'regressed', 'persistent', 'new_failure', 'still_verified']);
  assert.equal(r.rows[0]!.last!.jobId, 'j2');
});

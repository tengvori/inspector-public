import { test } from 'node:test';
import assert from 'node:assert/strict';
import { businessResult, decimal, evaluate, oracleProblem, parsePath, selectPath, type ApiExpectation, type ApiObservation, type Finding, type Requirement } from '../index.js';

const DATA = [{ id: 1, date: '2027-01-10T20:30:00Z', price: 50, currency: 'MNT', status: 'booked', tags: ['vip'] }, { id: 2, date: '2027-01-11', price: '1,250.50', status: 'cancelled', tags: [] }];

test('JSON paths: keys, indexes, every item and one record by a field', () => {
  assert.deepEqual(selectPath(DATA, '$[id=1].price'), [50]);
  assert.deepEqual(selectPath(DATA, '$[*].status'), ['booked', 'cancelled']);
  assert.deepEqual(selectPath(DATA, '$[1].price'), ['1,250.50']);
  assert.deepEqual(selectPath({ a: { b: [{ c: true }] } }, '$.a.b[0].c'), [true]);
  assert.deepEqual(selectPath(DATA, '$[id=9].price'), []);
  assert.equal(parsePath('$.a; drop'), null); assert.equal(parsePath('price'), null);
});

test('decimal-safe numbers: formats and currencies compare exactly, without floating point', () => {
  assert.equal(decimal('$1,250.50'), '1250.5'); assert.equal(decimal(1250.5), '1250.5'); assert.equal(decimal('50.00'), '50'); assert.equal(decimal('12 500₮'), '12500');
  assert.equal(evaluate({ op: 'number_equals', expected: '50' }, [50]).ok, true);
  assert.equal(evaluate({ op: 'number_equals', expected: '50' }, [5000]).ok, false, 'a valid number of the wrong size fails');
  assert.equal(evaluate({ op: 'number_equals', expected: '0.3' }, [0.1 + 0.2]).ok, false, '0.30000000000000004 is not 0.3 for money');
  assert.equal(evaluate({ op: 'equals', expected: '1250.5' }, ['1,250.50']).ok, true);
  assert.equal(evaluate({ op: 'between', min: '10', max: '100' }, [50]).ok, true);
  assert.equal(evaluate({ op: 'between', min: '10', max: '100' }, [100.01]).ok, false);
});

test('strings, booleans, collections, required and forbidden values, dates in a time zone', () => {
  assert.equal(evaluate({ op: 'equals', expected: 'booked' }, ['booked']).ok, true);
  assert.equal(evaluate({ op: 'equals', expected: 'true' }, [true]).ok, true);
  assert.equal(evaluate({ op: 'count', expected: '2' }, [DATA]).ok, true);
  assert.equal(evaluate({ op: 'contains', expected: 'vip' }, [['vip']]).ok, true);
  assert.equal(evaluate({ op: 'every_equals', expected: 'booked' }, ['booked', 'cancelled']).ok, false);
  assert.equal(evaluate({ op: 'present' }, []).ok, false); assert.equal(evaluate({ op: 'absent' }, []).ok, true); assert.equal(evaluate({ op: 'absent' }, ['x']).ok, false);
  assert.equal(evaluate({ op: 'date_equals', expected: '2027-01-11', tz: 'Asia/Ulaanbaatar' }, ['2027-01-10T20:30:00Z']).ok, true, '20:30 UTC is the next day in Ulaanbaatar');
  assert.equal(evaluate({ op: 'date_equals', expected: '2027-01-10' }, ['2027-01-10T20:30:00Z']).ok, true, 'UTC by default');
  assert.equal(evaluate({ op: 'equals', expected: '50' }, []).ok, null, 'a missing value is not verified, not failed');
});

test('the oracle rule: an expected value must be written in the requirement or be a declared test fact', () => {
  const st = 'The booking API must return booking 1 with the price 50 and the status booked.';
  assert.equal(oracleProblem({ op: 'number_equals', expected: '50', source: 'requirement', sourceText: '' }, st), null);
  assert.equal(oracleProblem({ op: 'equals', expected: 'booked', source: 'requirement', sourceText: '' }, st), null);
  assert.match(oracleProblem({ op: 'number_equals', expected: '5000', source: 'requirement', sourceText: '' }, st) ?? '', /not written in the requirement/);
  assert.match(oracleProblem({ op: 'number_equals', expected: '45', source: 'test_fact', sourceText: '' }, st) ?? '', /where the test fact comes from/);
  assert.equal(oracleProblem({ op: 'number_equals', expected: '45', source: 'test_fact', sourceText: 'seeded test data: booking 2 costs 45' }, st), null);
});

test('business verdict: a valid schema with a wrong value FAILS only when it reproduces; separate from the technical verdict', () => {
  const q: Requirement = { id: 'R1', statement: 'Booking 1 must cost 50.', importance: 'critical', source: { kind: 'document' }, method: 'api', apiExpectations: ['E1'] };
  const e: ApiExpectation = { id: 'E1', checkId: 'c1', requirementId: 'R1', path: '$[id=1].price', op: 'number_equals', expected: '50', source: 'requirement', sourceText: '' };
  const o = (attempt: number, v: unknown): ApiObservation => ({ checkId: 'c1', attempt, status: 200, contentType: 'application/json', schemaErrors: [], ms: 1, values: { E1: { values: [v] } } });
  const f: Finding[] = [];
  const bad = businessResult(q, [e], [o(1, 5000), o(2, 5000)], f, '/api', new Map([['c1', '/bookings']]));
  assert.equal(bad.status, 'FAIL'); assert.match(bad.reason, /reproduced/); assert.equal(f.length, 1); assert.match(f[0]!.observed, /5000 \(the response format itself is valid\)/);
  assert.equal(businessResult(q, [e], [o(1, 5000), o(2, 50)], [], '/api', new Map([['c1', '/bookings']])).status, 'INCONCLUSIVE', 'a value that changed is not a defect');
  assert.equal(businessResult(q, [e], [o(1, 50)], [], '/api', new Map([['c1', '/bookings']])).status, 'PASS');
  assert.equal(businessResult(q, [e], [{ ...o(1, 50), status: 500 }], [], '/api', new Map([['c1', '/bookings']])).status, 'INCONCLUSIVE', 'no readable answer: not verified');
});

test('a business check whose API request cannot run (no key) is missing access, not "not linked"', () => {
  const q: Requirement = { id: 'R1', statement: 'Booking 1 must cost 50.', importance: 'critical', source: { kind: 'document' }, method: 'api', apiExpectations: ['E1'] };
  const e: ApiExpectation = { id: 'E1', checkId: 'c1', requirementId: 'R1', path: '$[id=1].price', op: 'number_equals', expected: '50', source: 'requirement', sourceText: '' };
  const r = businessResult(q, [e], [], [], '/api', new Map());
  assert.equal(r.status, 'BLOCKED_ACCESS'); assert.match(r.reason, /test key/);
});

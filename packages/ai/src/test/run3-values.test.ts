// Run 3 P1 (independent review: contract parsing). Reproduced before the fix (scripts/repro-run3.mjs on 2d5724f):
// "USD 50" → count:50, "USD 1,200.50" → count:1, "EUR 99" → nothing, "2026-02-30" → the day number of 2026-03-02,
// "2026-13-01" → NaN, "2027-02-29" accepted. Now values keep their currency in prefix and suffix forms, dates are checked
// against the calendar, and impossible or ambiguous values are surfaced to the buyer instead of being compared or
// normalised. The same strict values back expected values (oracle) and API value checks. Synthetic sentences only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, evaluateOracle, parseQuantity, readNumber, type ParsedDocument } from '@tengvori/core';
import { buyerQuestions, contradictions, revisionDiff, valuesOf } from '../index.js';

const vals = (s: string) => valuesOf(s).map((v) => `${v.kind}:${v.value}${v.unit ? ' ' + v.unit : ''}${v.problem ? ' !' : ''}${v.ambiguous ? ' ?' : ''}`);
const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
const doc = (texts: string[]): ParsedDocument => ({ sha256: 'x'.repeat(64), filename: 'sow.md', kind: 'text', pages: null, truncated: false, blocks: texts.map((text) => ({ text })) });

test('currency identity is kept for prefix and suffix codes and for symbols (USD EUR GBP MNT JPY)', () => {
  assert.deepEqual(vals('The fee is USD 50 per month.'), ['money:50 USD']);
  assert.deepEqual(vals('The fee is USD 1,200.50.'), ['money:1200.5 USD']);
  assert.deepEqual(vals('Pay 1,200.50 USD or EUR 99 or 75 GBP.'), ['money:1200.5 USD', 'money:99 EUR', 'money:75 GBP']);
  assert.deepEqual(vals('Хүргэлт 5 000 MNT, үнэ 12 500 төгрөг, депозит ₮20,000.'), ['money:5000 MNT', 'money:12500 MNT', 'money:20000 MNT']);
  assert.deepEqual(vals('License JPY 5000, support £1,250.00, hosting $40, server €1.250,50'), ['money:5000 JPY', 'money:1250 GBP', 'money:40 USD', 'money:1250.5 EUR']);
  assert.deepEqual(vals('Pay ¥5000.'), ['money:5000 JPY ?'], '¥ alone is JPY or CNY: ambiguous');
});

test('separators: thousands with comma, point, space and no-break spaces; decimal comma or point', () => {
  assert.equal(readNumber('1,200.50')!.value, 1200.5); assert.equal(readNumber('1.200,50')!.value, 1200.5);
  assert.equal(readNumber('1 200 000')!.value, 1200000); assert.equal(readNumber("1'200")!.value, 1200);
  assert.equal(readNumber('1,200,000')!.value, 1200000); assert.equal(readNumber('0.250')!.value, 0.25); assert.equal(readNumber('12,5')!.value, 12.5);
  assert.match(readNumber('1.200')!.ambiguous!, /can mean 1200 or 1\.2/);
  assert.equal(readNumber('1,20,0'), null, 'malformed groups are not a number');
  assert.deepEqual(vals('Fee: USD 1 200.'), ['money:1200 USD']);
});

test('negative values, percentages and ranges keep their kind and unit at both ends', () => {
  assert.deepEqual(vals('A credit of -$50 and USD -20 is applied.'), ['money:-50 USD', 'money:-20 USD']);
  assert.deepEqual(vals('Discounts of 10–20% apply; refunds within 5 to 10 days.'), ['percent:10 %', 'percent:20 %', 'duration:5 day', 'duration:10 day']);
  assert.deepEqual(vals('Plans cost USD 50–100 a month.'), ['money:50 USD', 'money:100 USD']);
  assert.deepEqual(vals('Plans cost 50-100 EUR.'), ['money:50 EUR', 'money:100 EUR']);
  assert.deepEqual(vals('Хөнгөлөлт 15 хувь'), ['percent:15 %']);
});

test('dates are calendar dates: impossible ones are surfaced, never rolled over; leap years are right', () => {
  assert.deepEqual(vals('Go-live on 2026-02-30.'), ['date:NaN day !']);
  assert.match(valuesOf('Go-live on 2026-02-30.')[0]!.problem!, /February 2026 has 28 days/);
  assert.match(valuesOf('Go-live on 2026-13-01.')[0]!.problem!, /no month 13/);
  assert.deepEqual(vals('Go-live on 2028-02-29.'), [`date:${day('2028-02-29')} day`]);
  assert.deepEqual(vals('Go-live on 2027-02-29.'), ['date:NaN day !']);
  assert.deepEqual(vals('2100-02-29 and 2000-02-29'), ['date:NaN day !', `date:${day('2000-02-29')} day`], 'century rule');
  assert.deepEqual(vals('Хүлээлгэн өгөх: 2026 оны 2 сарын 30'), ['date:NaN day !']);
  assert.deepEqual(vals('Хүлээлгэн өгөх: 2026 оны 3 сарын 15'), [`date:${day('2026-03-15')} day`]);
  assert.deepEqual(vals('Delivery 15.03.2026'), [`date:${day('2026-03-15')} day`]);
});

test('ambiguous dates are marked: 03/04/2026 can be 3 April or 4 March; 25/03/2026 is not ambiguous', () => {
  const v = valuesOf('Deadline 03/04/2026.')[0]!;
  assert.equal(v.kind, 'date'); assert.match(v.ambiguous!, /3 April or 4 March 2026/);
  assert.deepEqual(vals('Deadline 25/03/2026.'), [`date:${day('2026-03-25')} day`]);
  assert.deepEqual(vals('Deadline 03/25/2026.'), [`date:${day('2026-03-25')} day`]);
});

test('impossible and ambiguous values reach the buyer as questions (English and Mongolian), not as contradictions', () => {
  const reqs = [{ id: 'R1', excerpt: 'The system must go live on 2026-02-30.', location: {} }, { id: 'R2', excerpt: 'The monthly fee is ¥5000.', location: {} }];
  const q = buyerQuestions(doc(reqs.map((r) => r.excerpt)), reqs);
  const r1 = q.find((x) => x.about.includes('R1'))!, r2 = q.find((x) => x.about.includes('R2'))!;
  assert.match(r1.en, /2026-02-30 is not a real date \(February 2026 has 28 days/); assert.match(r1.mn, /огноо байхгүй/);
  assert.match(r2.en, /JPY.*CNY.*Which is meant/); assert.match(r2.mn, /Алийг нь хэлсэн бэ/);
  // two statements about the same deadline, one impossible: a question, never a value contradiction built on a rolled-over date
  const c = contradictions([{ text: 'The system must go live on 2026-02-30.', location: {} }, { text: 'The system must go live on 2026-03-02.', location: {} }]);
  assert.equal(c.filter((x) => x.kind === 'value').length, 0);
});

test('a changed currency is a changed value; the same amount spelled differently is not', () => {
  const v = (excerpt: string) => ({ requirements: [{ id: 'R1', excerpt, location: { section: '4 Fees' } }] });
  assert.deepEqual(revisionDiff(v('The monthly fee must be USD 50 per user.'), v('The monthly fee must be EUR 50 per user.')).changed[0]!.values, ['-USD 50', '+EUR 50']);
  assert.deepEqual(revisionDiff(v('The monthly fee must be USD 50 per user.'), v('The monthly fee must be $50 per user.')).changed[0]!.values, []);
});

test('expected values and API checks use the same strict values: no rolled-over date, no lost currency', () => {
  assert.throws(() => evaluateOracle({ type: 'date', base: { fixture: 'go' }, addDays: { fixture: 'n' } }, { requirement: '', fixtures: { go: '2026-02-30', n: 1 }, inputs: {}, today: '' }));
  assert.equal(parseQuantity('JPY 5000').currency, 'JPY'); assert.equal(parseQuantity('£12.50').currency, 'GBP');
  assert.throws(() => parseQuantity('¥5000'), /JPY.*CNY/); assert.throws(() => parseQuantity('USD 5 EUR'), /more than one currency|exactly one number/);
  // a response date of 30 February is not 2 March
  assert.equal(evaluate({ op: 'date_equals', expected: '2026-03-02' }, ['2026-02-30T10:00:00Z']).ok, false);
  assert.equal(evaluate({ op: 'date_equals', expected: '2026-03-02' }, ['2026-03-02T10:00:00Z']).ok, true);
});

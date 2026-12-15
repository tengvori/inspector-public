// Phase 4.1 contract intelligence (rules only): typed values, clause digests, possible contradictions, buyer questions
// and revision diffs, on synthetic documents written for these tests (EN and MN).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ParsedDocument } from '@tengvori/core';
import { accountDocument, buyerQuestions, contradictions, dependenciesOf, revisionDiff, ruleExtract, sectionDigests, sectionKey, valuesOf } from '../index.js';

const doc = (blocks: { text: string; section?: string; page?: number }[], sha = 'x'.repeat(64)): ParsedDocument => ({ sha256: sha, filename: 'sow.md', kind: 'text', pages: null, truncated: false, blocks });
const vals = (s: string) => valuesOf(s).map((v) => `${v.kind}:${v.value}${v.unit ? ' ' + v.unit : ''}`);

test('typed values: money with currency, percent, durations, dates, times, tolerances and plain counts', () => {
  assert.deepEqual(vals('The Mug costs $12.00 and the Tote €1,250.50.'), ['money:12 USD', 'money:1250.5 EUR']);
  assert.deepEqual(vals('Delivery fee is 5 000 MNT, a 10% discount over 50000 ₮'), ['money:5000 MNT', 'percent:10 %', 'money:50000 MNT']);
  assert.deepEqual(vals('Search answers within 2 seconds; sessions expire after 30 minutes and backups are kept 14 days.'), ['duration:2 s', 'duration:30 min', 'duration:14 day']);
  assert.deepEqual(vals('Bookings open at 09:00 on 2027-01-15 for up to 8 guests.'), ['time:540 min', 'date:' + Date.parse('2027-01-15') / 864e5 + ' day', 'count:8']);
  assert.deepEqual(vals('Totals are rounded ±0.01 and stock counts within ±2%.'), ['tolerance:0.01', 'tolerance:2 %']);
  assert.deepEqual(vals('Захиалга 24 цагийн дотор баталгаажна, 15 хувийн хөнгөлөлт'), ['duration:24 h', 'percent:15 %']);
  assert.deepEqual(vals('See clause 4.2 of version v2'), [], 'clause numbers and version labels are not values');
});

test('section keys and digests: numbered clauses, annexes and appendices; a changed annex changes only its digest', () => {
  assert.equal(sectionKey('4.2 Booking rules'), '4.2'); assert.equal(sectionKey('Annex B — Price list'), 'b'); assert.equal(sectionKey('## Appendix 2: Roles'), '2'); assert.equal(sectionKey('Overview'), null);
  const a = doc([{ text: 'Customers must pay the price in Annex B.', section: '3 Checkout' }, { text: 'Mug — $12.00', section: 'Annex B — Price list' }]);
  const b = doc([{ text: 'Customers must pay the price in Annex B.', section: '3 Checkout' }, { text: 'Mug — $15.00', section: 'Annex B — Price list' }]);
  const da = sectionDigests(a), db = sectionDigests(b);
  assert.deepEqual(Object.keys(da).sort(), ['3', 'b']); assert.equal(da['3'], db['3']); assert.notEqual(da.b, db.b);
});

test('directive case: a price change in an annex with unchanged main wording marks the requirement as affected (re-approval)', () => {
  const mk = (price: string, sha: string) => {
    const d = doc([{ text: 'The shop must charge each product at the price listed in Annex B.', section: '3 Checkout' }, { text: 'The order confirmation must show the total.', section: '3 Checkout' }, { text: `| Product | Price |\n|---|---|\n| Mug | ${price} |`, section: 'Annex B — Price list' }], sha);
    const reqs = ruleExtract(d).map((r) => ({ ...r, dependsOn: dependenciesOf(r.excerpt, []) }));
    return { requirements: reqs, sections: sectionDigests(d), definitions: [] };
  };
  const v1 = mk('$12.00', '1'.repeat(64)), v2 = mk('$15.00', '2'.repeat(64));
  const diff = revisionDiff(v1, v2);
  assert.equal(diff.unchanged.length, 2, 'the main wording did not change'); assert.equal(diff.changed.length + diff.added.length + diff.removed.length, 0);
  assert.equal(diff.affected.length, 1);
  assert.match(diff.affected[0]!.requirement.excerpt, /price listed in Annex B/); assert.deepEqual(diff.affected[0]!.because, ['B changed']);
});

test('revision diff: added, removed and changed requirements (with the values that changed); a changed definition affects its users', () => {
  const v1 = { requirements: [
    { id: 'a', excerpt: 'Customers must be able to cancel a booking up to 24 hours before it starts.', location: { section: '2.1 Booking' } },
    { id: 'b', excerpt: 'The admin must export invoices as CSV.', location: { section: '5 Reports' } },
    { id: 'c', excerpt: 'Every Booking must send a confirmation email.', location: { section: '2.2' }, dependsOn: ['term:booking'] },
  ], definitions: [{ term: 'Booking', text: '"Booking" means a paid reservation.' }] };
  const v2 = { requirements: [
    { id: 'a2', excerpt: 'Customers must be able to cancel a booking up to 48 hours before it starts.', location: { section: '2.1 Booking' } },
    { id: 'c2', excerpt: 'Every Booking must send a confirmation email.', location: { section: '2.2' }, dependsOn: ['term:booking'] },
    { id: 'd2', excerpt: 'Staff must see a daily schedule.', location: { section: '6 Staff' } },
  ], definitions: [{ term: 'Booking', text: '"Booking" means a paid or free reservation.' }] };
  const d = revisionDiff(v1, v2);
  assert.deepEqual(d.changed.map((x) => [x.from.id, x.to.id, x.values]), [['a', 'a2', ['-24 hours', '+48 hours']]]);
  assert.deepEqual(d.added.map((x) => x.id), ['d2']); assert.deepEqual(d.removed.map((x) => x.id), ['b']);
  assert.deepEqual(d.affected.map((x) => [x.requirement.id, x.because]), [['c2', ['the definition of "booking" changed']]]);
});

test('possible contradictions: same subject with different values (main text vs annex), and opposite polarity; unrelated values are not', () => {
  const seg = (text: string, section?: string) => ({ text, location: section ? { section } : {} });
  const c = contradictions([seg('The Mug costs $12.00 on its product page.', '3 Prices'), seg('Mug product page price: $15.00', 'Annex B'), seg('Orders over $100 get free shipping.'), seg('Orders over $50 get a 10% discount.')]);
  assert.equal(c.length, 1); assert.equal(c[0]!.kind, 'value'); assert.equal(c[0]!.detail, '$12.00 vs $15.00');
  const p = contradictions([seg('Guests can cancel a booking online.'), seg('Guests cannot cancel a booking online.')]);
  assert.deepEqual(p.map((x) => x.kind), ['polarity']);
  assert.equal(contradictions([seg('Search must answer within 2 seconds.'), seg('Search must answer within 2 seconds.')]).length, 0, 'a repeated sentence is a duplicate, not a contradiction');
});

test('buyer questions: unclear quality words, contradictions, references to missing annexes and undefined quoted terms (EN and MN)', () => {
  const d = doc([
    { text: 'The booking page must be fast and user-friendly.', section: '1 General' },
    { text: 'Prices follow Annex C.', section: '1 General' },
    { text: 'The "Premium Member" must see a 10% discount.', section: '2 Prices' },
    { text: 'The Mug costs $12.00 on its product page.', section: '2 Prices' },
    { text: 'Mug product page price: $15.00', section: 'Annex B' },
  ]);
  const ex = ruleExtract(d); const acc = accountDocument(d, ex);
  const q = buyerQuestions(d, [...ex, ...acc.candidates], acc.definitions);
  const kinds = q.map((x) => x.kind).sort();
  assert.deepEqual(kinds, ['ambiguous', 'contradiction', 'missing_reference', 'undefined_term']);
  for (const x of q) { assert.ok(x.en.length > 20 && x.mn.length > 20, 'both languages'); assert.ok(/[Ѐ-ӿ]/.test(x.mn)); }
  assert.match(q.find((x) => x.kind === 'missing_reference')!.en, /"C"/);
  assert.match(q.find((x) => x.kind === 'ambiguous')!.en, /what counts as "fast"/);
});

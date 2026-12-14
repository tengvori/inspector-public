// Whole-document accounting (phase 1.6): no sentence of a requirements document is skipped silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountDocument, dependenciesOf, flagsOf, ruleExtract, segments } from '../index.js';
import type { ParsedDocument } from '@tengvori/core';

const doc = (text: string): ParsedDocument => ({ sha256: 'd'.repeat(64), filename: 'sow.md', kind: 'text', pages: null, truncated: false, blocks: [{ text, section: 'Scope' }] });
const SOW = `# Statement of work
"Customer" means a person who places an order on the shop.
The system must calculate VAT.
VAT is calculated automatically at checkout.
The checkout should be fast and modern.
Orders over $100 get free shipping, except orders to other countries.
Unless the customer is signed in, the cart must not be saved; the order page must show the order number.
| Product | Price |
|---|---|
| Mug | $12.00 |
This agreement is governed by the laws of Mongolia.
Хэрэглэгч онлайнаар цаг захиална.
@@##$$%%^^&&**
Refunds are processed as described in section 4.`;

test('every sentence ends in exactly one class; the VAT sentence without "must" is a possible requirement, never lost', () => {
  const d = doc(SOW); const ex = ruleExtract(d); const a = accountDocument(d, ex);
  const kind = (s: string) => a.accounted.find((x) => x.text.includes(s))?.kind;
  assert.equal(a.accounted.length, segments(d).length, 'every segment is accounted for');
  assert.equal(kind('The system must calculate VAT'), 'requirement');
  assert.equal(kind('VAT is calculated automatically at checkout'), 'potential');
  assert.equal(kind('should be fast and modern'), 'ambiguous');
  assert.equal(kind('"Customer" means'), 'definition');
  assert.equal(kind('governed by the laws'), 'excluded');
  assert.equal(kind('Statement of work'), 'context');
  assert.equal(kind('@@##'), 'unreadable');
  assert.equal(kind('Хэрэглэгч онлайнаар цаг захиална'), 'potential', 'a Mongolian sentence without "ёстой" is a possible requirement');
  assert.equal(kind('Mug — $12.00'), 'potential', 'a table row is read as its own segment');
  assert.ok(a.candidates.some((x) => x.excerpt.startsWith('VAT is calculated') && x.candidate === 'potential'));
  assert.deepEqual(a.definitions.map((x) => x.term), ['Customer']);
});

test('one sentence with two requirements becomes two segments; flags name conditions, exceptions, money, negatives and references', () => {
  const s = segments(doc('Unless the customer is signed in, the cart must not be saved; the order page must show the order number.')).map((x) => x.text);
  assert.equal(s.length, 2);
  assert.deepEqual(flagsOf('Orders over $100 get free shipping, except orders to other countries.').sort(), ['exception', 'money']);
  assert.ok(flagsOf('Unless the customer is signed in, the cart must not be saved').includes('negative'));
  assert.ok(flagsOf('A 10% discount applies to the total').includes('percent') && flagsOf('A 10% discount applies to the total').includes('calculation'));
  assert.deepEqual(dependenciesOf('Refunds are processed as described in section 4 for every Customer.', [{ term: 'Customer' }]), ['term:customer', 'ref:4']);
});

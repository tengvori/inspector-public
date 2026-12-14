// Default-deny data changes (directive 2026-12-14 §3–5), deterministic, no browser. A missing declaration grants nothing;
// an approved path never covers an unapproved record; record fields the approval does not constrain, a missing namespace,
// another role, an expired or unconfirmed approval and an unnamed GraphQL mutation are refused; GET addresses that read as
// actions are refused; an external test environment must publish its token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorizeWrite, controlRequestProblem, proofProblem, stateChangingGet, writeProblem, type ScopeGrant, type WriteGrant } from '../index.js';

const O = 'https://staging.example.test';
const w = (o: Partial<WriteGrant> = {}): WriteGrant => ({ id: 'W1', environment: 'staging', origin: O, method: 'POST', path: '/api/bookings', operation: 'book one test slot', fields: { slot: ['09:00', '10:00'] },
  maxCount: 5, expiresAt: new Date(Date.now() + 864e5).toISOString(), approvedBy: 'buyer', approvedAt: new Date().toISOString(), isolation: { confirmedAt: new Date().toISOString(), by: 'developer', statement: 'separate test database' }, ...o });
const grant = (writes: WriteGrant[] = [w()], o: Partial<ScopeGrant> = {}): ScopeGrant => ({ id: 'G', version: 1, origins: [O], environment: 'staging', actionClass: 'synthetic_staging', maxPages: 5, maxRequests: 100, maxSteps: 20, maxMinutes: 5,
  expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, writes, environmentProof: { token: 'tok' }, ...o });
const form = (url: string, body: string, method = 'POST') => ({ method, url, body, contentType: 'application/x-www-form-urlencoded' });
const json = (url: string, body: unknown, method = 'POST') => ({ method, url, body: JSON.stringify(body), contentType: 'application/json' });
const refused = (d: ReturnType<typeof authorizeWrite>, why: RegExp) => { assert.equal(d.ok, false); assert.match((d as { why: string }).why, why); };

test('missing write declaration: nothing is granted, on any path', () => {
  refused(authorizeWrite(grant([]), form(`${O}/api/bookings`, 'slot=09:00'), {}), /no approved data change covers POST \/api\/bookings/);
  refused(authorizeWrite(grant(), form(`${O}/api/other`, 'slot=09:00'), {}), /no approved data change/);
  refused(authorizeWrite(grant(), form(`${O}/api/bookings`, 'slot=09:00', 'PUT'), {}), /no approved data change/);
  refused(authorizeWrite(grant(), form('https://other.example.test/api/bookings', 'slot=09:00'), {}), /no approved data change/);
  assert.equal(authorizeWrite(grant(), form(`${O}/api/bookings`, 'slot=09:00&name=Test+Patient'), {}).ok, true);
});

test('an approved path never covers an unapproved record', () => {
  refused(authorizeWrite(grant(), form(`${O}/api/bookings`, 'slot=13:00'), {}), /field "slot" names "13:00"/);
  refused(authorizeWrite(grant(), json(`${O}/api/bookings`, { slot: '09:00', bookingId: 77 }), {}), /field "bookingId" names a record the approval does not constrain/);
  refused(authorizeWrite(grant(), json(`${O}/api/bookings`, { slot: '09:00', customer: { id: 5 } }), {}), /field "id"/);
  // "*" path segments: only the approved record ids
  const g = grant([w({ path: '/api/bookings/*/cancel', fields: undefined, pathValues: ['101'] })]);
  assert.equal(authorizeWrite(g, form(`${O}/api/bookings/101/cancel`, ''), {}).ok, true);
  refused(authorizeWrite(g, form(`${O}/api/bookings/102/cancel`, ''), {}), /record 102 in the address is not one of the approved test records/);
  // a body that cannot be read cannot be checked
  refused(authorizeWrite(grant(), { method: 'POST', url: `${O}/api/bookings`, body: '\u0000\u0001binary', contentType: 'application/octet-stream' }, {}), /could not be read/);
});

test('namespace, role, expiry, confirmation and GraphQL mutations are enforced', () => {
  const ns = grant([w({ fields: undefined, namespace: 'Tengvori Test' })]);
  assert.equal(authorizeWrite(ns, json(`${O}/api/bookings`, { name: 'Tengvori Test 1' }), {}).ok, true);
  refused(authorizeWrite(ns, json(`${O}/api/bookings`, { name: 'Real Customer' }), {}), /does not carry the approved test-data namespace/);
  const role = grant([w({ role: 'patient' })]);
  refused(authorizeWrite(role, form(`${O}/api/bookings`, 'slot=09:00'), {}), /as|no approved/);
  refused(authorizeWrite(role, form(`${O}/api/bookings`, 'slot=09:00'), { role: 'staff' }), /no approved data change covers POST \/api\/bookings as staff/);
  assert.equal(authorizeWrite(role, form(`${O}/api/bookings`, 'slot=09:00'), { role: 'patient' }).ok, true);
  refused(authorizeWrite(grant([w({ expiresAt: new Date(Date.now() - 1000).toISOString() })]), form(`${O}/api/bookings`, 'slot=09:00'), {}), /no approved data change/);
  refused(authorizeWrite(grant([w({ isolation: { confirmedAt: null, by: null, statement: '' } })]), form(`${O}/api/bookings`, 'slot=09:00'), {}), /no approved data change/);
  const gql = grant([w({ path: '/graphql', fields: undefined, namespace: 'Tengvori Test', graphqlOperations: ['CreateBooking'] })]);
  assert.equal(authorizeWrite(gql, json(`${O}/graphql`, { query: 'mutation CreateBooking { create(name: "Tengvori Test") { id } }' }), {}).ok, true);
  refused(authorizeWrite(gql, json(`${O}/graphql`, { query: 'mutation DeleteAll { deleteAll(note: "Tengvori Test") }' }), {}), /GraphQL mutation DeleteAll is not approved/);
});

test('a grant with no resource constraint, a "*" without ids, or a staging grant without a proof token is unusable', () => {
  assert.match(writeProblem(w({ fields: undefined }), grant())!, /names no resource constraint/);
  assert.match(writeProblem(w({ fields: undefined, ownAccount: true }), grant())!, /names no resource constraint/);   // own account needs a role
  assert.equal(writeProblem(w({ fields: undefined, ownAccount: true, role: 'patient' }), grant()), null);
  assert.match(writeProblem(w({ path: '/api/bookings/*' }), grant())!, /needs the record ids/);
  assert.match(writeProblem(w(), grant(undefined, { environmentProof: undefined }))!, /proof token/);
  assert.match(writeProblem(w(), grant(undefined, { environment: 'production', actionClass: 'read_only_authenticated' }))!, /only in an approved test environment/);
  assert.match(writeProblem(w({ origin: 'https://prod.example.test' }), grant())!, /another website/);
});

test('GET is not assumed harmless: addresses that read as actions are refused, pages are not', () => {
  for (const u of ['/logout', '/account/sign-out', '/items/5/delete', '/subscriptions/cancel', '/admin/users/7/ban', '/item?id=5&action=delete', '/form?_method=DELETE', '/graphql?query=mutation%20X%20%7B%20x%20%7D'])
    assert.ok(stateChangingGet(O + u), u);
  for (const u of ['/', '/booking/confirmation', '/checkout', '/cart', '/bookings/5', '/cancellation-policy', '/search?q=delete', '/graphql?query=%7B%20me%20%7B%20id%20%7D%20%7D'])
    assert.equal(stateChangingGet(O + u), null, u);
});

test('a granted control\'s request stays inside its test data', () => {
  const g = { namespace: 'Tengvori Test', fields: { productId: ['7'] } };
  assert.equal(controlRequestProblem(g, json(`${O}/api/orders`, { productId: '7', qty: 1 })), null);
  assert.equal(controlRequestProblem({ namespace: 'Tengvori Test' }, json(`${O}/api/orders`, { note: 'Tengvori Test order' })), null);
  assert.match(controlRequestProblem(g, json(`${O}/api/orders`, { productId: '8' }))!, /not approved test data/);
  assert.match(controlRequestProblem({ namespace: 'Tengvori Test' }, json(`${O}/api/orders`, { orderId: '8' }))!, /names a record/);
  assert.match(controlRequestProblem({ namespace: 'Tengvori Test' }, { method: 'POST', url: `${O}/api/orders`, body: null, contentType: '' })!, /neither the approved test-data namespace/);
});

test('environment proof: the token must be published exactly', () => {
  assert.equal(proofProblem('tengvori-test-environment=tok\n', 200, 'tok'), null);
  assert.match(proofProblem('tengvori-test-environment=other', 200, 'tok')!, /does not carry/);
  assert.match(proofProblem('', 404, 'tok')!, /HTTP 404/);
  assert.match(proofProblem(null, null, 'tok')!, /could not be fetched/);
});

// Regressions for defects found by the product truth audit (2026-12-14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, now } from '../db.js';
import '../app.js';
import { startJob } from '../app.js';
import { aiCaseIdsOf } from '../review.js';
import { apiResult, compileTemplate, passiveGrant, type ApiCheck, type Requirement } from '@tengvori/core';

test('guided template checks are never recorded as AI-proposed (their failures are confirmed, not "under review")', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01')").run();
  db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u1', 'a@example.test', 'A', 'x', '2026-01-01')").run();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'Shop', 'https://shop.example.com/', 'https://shop.example.com', 'accept', '2026-01-01')").run();
  const req: Requirement = { id: 'R-aaaaaa', statement: 'The Mug must cost $12.00 on its product page.', importance: 'important', source: { kind: 'document' }, method: 'browser' };
  const tc = compileTemplate('expected_value', { path: '/item/1', text: '$12.00' }, 'T1', req.id, {});
  db.prepare(`INSERT INTO template_checks (id, project_id, org_id, requirement_id, template, values_json, case_json, state, created_by, created_at) VALUES ('t1', 'p1', 'o1', ?, 'expected_value', '{}', ?, 'approved', 'u1', ?)`).run(req.id, JSON.stringify(tc), now());
  // requirement checks are paid (phase 1.6): a pilot credit covers this inspection
  const { grantPilot } = await import('../billing.js'); grantPilot(db, 'o1', 'contract', 'founder', { credits: 1 });
  const jid = startJob(db, { id: 'p1', org_id: 'o1', origin: 'https://shop.example.com' }, passiveGrant('G1', 'https://shop.example.com', 30, { maxSteps: 60 }), 'u1', null, [req]);
  const planId = (db.prepare('SELECT plan_id FROM jobs WHERE id = ?').get(jid) as { plan_id: string }).plan_id;
  const plan = JSON.parse((db.prepare('SELECT plan_json FROM plans WHERE id = ?').get(planId) as { plan_json: string }).plan_json) as { cases: { id: string }[] };
  assert.ok(plan.cases.some((c) => c.id === 'T1'), 'the template check is in the plan');
  assert.deepEqual(aiCaseIdsOf(db, planId), [], 'and it is not AI-proposed');
});

test('an API test key refused with 401/403 is an access problem, never a defect of the software', () => {
  const q: Requirement = { id: 'A1', statement: 'GET /bookings returns the documented response', importance: 'important', source: { kind: 'developer_handover' }, method: 'api', apiChecks: ['c1'] };
  const c: ApiCheck = { id: 'c1', requirementIds: ['A1'], method: 'GET', path: '/bookings', auth: 'with', expectStatus: [200], needsCredential: true };
  const findings: never[] = [];
  const obs = [1, 2].map((attempt) => ({ checkId: 'c1', attempt, status: 401, contentType: 'application/json', schemaErrors: [], ms: 3 }));
  const r = apiResult(q, [c], obs, 'completed', findings, '/api');
  assert.equal(r.status, 'BLOCKED_ACCESS'); assert.match(r.reason, /refused the test key/); assert.equal(findings.length, 0);
});

test('"must not see" works for a visitor who is not signed in', () => {
  const tc = compileTemplate('access_refused', { path: '/item/3', text: 'Add to cart' }, 'T9', 'R-bbbbbb', {});
  assert.equal(tc.role, undefined);
  assert.deepEqual(tc.assertions, [{ kind: 'textAbsent', text: 'Add to cart' }]);
});

test('a paid plan bought after the permission was confirmed raises the page budget of the next inspection', async () => {
  const { fitGrantToPlan } = await import('../app.js');
  const { grantPilot } = await import('../billing.js');
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01')").run();
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'Shop', 'https://shop.example.com/', 'https://shop.example.com', 'accept', '2026-01-01')").run();
  const p = { id: 'p1', org_id: 'o1', origin: 'https://shop.example.com' };
  const free = { grant: passiveGrant('G1', p.origin, 30, { maxPages: 10, maxMinutes: 5, maxSteps: 60 }), attestation: 'x' };
  assert.equal(fitGrantToPlan(db, p, free), free, 'free plan: unchanged');
  grantPilot(db, 'o1', 'delivery', 'founder', { credits: 1 });
  const g = fitGrantToPlan(db, p, free);
  assert.equal(g.grant.maxPages, 50); assert.equal(g.grant.maxMinutes, 30, 'the catalog browser time, no hidden cap'); assert.equal(g.grant.version, 2);
  assert.deepEqual(g.grant.origins, free.grant.origins, 'scope unchanged');
});

test('with AI off, every line the buyer types is a requirement; a contract keeps the modal-verb rule', async () => {
  const { ruleExtract } = await import('@tengvori/ai');
  const blocks = [{ text: 'Customers can book an appointment online.\nThe admin can cancel a booking.\nCustomers must be able to pay by card.' }];
  assert.equal(ruleExtract({ sha256: 'x', filename: 'described-requirements.txt', kind: 'text', pages: null, truncated: false, blocks }, { everyLine: true }).length, 3);
  assert.equal(ruleExtract({ sha256: 'x', filename: 'sow.txt', kind: 'text', pages: null, truncated: false, blocks }).length, 1);
});

// Level B on the synthetic app: sign-in per role, role access (v1 defect: a patient opens the staff dashboard; fixed in
// v2), a second sign-in step and a wrong password are access limits (never bypassed), read-only blocks data changes,
// destructive controls are never pressed, and no secret appears in anything the worker returns.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PolicyError, validatePlan, verify, websiteCheckPlan, type InspectionPlan, type ScopeGrant } from '@tengvori/core';
import { runJob, type Credential } from '../executor.js';
// @ts-expect-error plain ESM fixture without types
import { startFixture, ACCOUNTS } from '@tengvori/fixture-booking-app';

type Fx = { origin: string; close(): Promise<void>; stats(): Record<string, number> };
const dir = mkdtempSync(join(tmpdir(), 'tv-signin-'));
let v1: Fx, v2: Fx;
before(async () => { v1 = await startFixture({ version: 1 }); v2 = await startFixture({ version: 2 }); });
after(async () => { await v1.close(); await v2.close(); rmSync(dir, { recursive: true, force: true }); });

const acct = (role: string) => (ACCOUNTS as { email: string; password: string; role: string; mfa?: boolean }[]).find((a) => (role === 'Second step' ? a.mfa : a.role === role.toLowerCase() && !a.mfa))!;
const CREDS: Credential[] = [
  { role: 'Patient', username: acct('Patient').email, password: acct('Patient').password },
  { role: 'Staff', username: acct('Staff').email, password: acct('Staff').password },
  { role: 'Second step', username: acct('Second step').email, password: acct('Second step').password },
  { role: 'Wrong password', username: acct('Staff').email, password: 'not-the-right-one' },
];
const roleReqs = (role: string, kinds: ('signin' | 'allowed' | 'denied')[]) => kinds.map((kind) => ({ id: `RA-${role.replace(/\W/g, '')}-${kind}`, statement: `${role} ${kind}`, importance: 'important' as const, source: { kind: 'developer_handover' as const }, method: 'access' as const, accessCheck: { role, kind } }));
const PLAN: InspectionPlan = { ...websiteCheckPlan('P', 1),
  requirements: [...websiteCheckPlan('P', 1).requirements, ...roleReqs('Patient', ['signin', 'allowed', 'denied']), ...roleReqs('Staff', ['signin', 'allowed']), ...roleReqs('Second step', ['signin']), ...roleReqs('Wrong password', ['signin'])],
  access: [
    { role: 'Patient', loginPath: '/login', allowed: ['/account'], denied: ['/admin'], crawl: true },
    { role: 'Staff', loginPath: '/login', allowed: ['/admin'], denied: [], crawl: false },
    { role: 'Second step', loginPath: '/login', allowed: [], denied: [], crawl: false },
    { role: 'Wrong password', loginPath: '/login', allowed: [], denied: [], crawl: false },
  ] };
const grant = (origin: string): ScopeGrant => ({ id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'read_only_authenticated', maxPages: 14, maxRequests: 600, maxSteps: 50, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true });
const st = (v: ReturnType<typeof verify>, id: string) => v.requirements.find((r) => r.requirementId === id)!;

test('v1: patient can open the staff dashboard (reproduced); second step and wrong password are access limits; nothing destructive; no secrets', async () => {
  const obs = await runJob({ grant: grant(v1.origin), plan: PLAN, startUrl: v1.origin + '/', evidenceDir: join(dir, 'v1'), credentials: CREDS });
  const v = verify(PLAN, obs);
  assert.equal(st(v, 'RA-Patient-signin').status, 'PASS');
  assert.equal(st(v, 'RA-Patient-allowed').status, 'PASS');
  assert.equal(st(v, 'RA-Patient-denied').status, 'FAIL'); assert.match(st(v, 'RA-Patient-denied').reason, /reproduced on a second attempt/);
  const f = v.findings.find((x) => x.category === 'access')!;
  assert.equal(f.title, 'A Patient account can open /admin'); assert.equal(f.severity, 'high');
  assert.deepEqual(f.steps, ['Sign in as the Patient test account on /login', 'Open /admin']); assert.ok(f.remediation && f.evidence.length === 1);
  assert.equal(st(v, 'RA-Staff-allowed').status, 'PASS');
  assert.equal(st(v, 'RA-Secondstep-signin').status, 'BLOCKED_ACCESS'); assert.match(st(v, 'RA-Secondstep-signin').reason, /second step/);
  assert.equal(st(v, 'RA-Wrongpassword-signin').status, 'BLOCKED_ACCESS'); assert.match(st(v, 'RA-Wrongpassword-signin').reason, /could not sign in/);
  assert.ok(obs.pages.some((p) => p.role === 'Patient'), 'signed-in pages get the website checks');
  assert.ok(obs.writesBlocked?.some((w) => w.method === 'POST' && w.url.endsWith('/api/last-seen')), 'read-only: a data-changing request after sign-in is stopped');
  const s = v1.stats();
  assert.equal(s.deleteAll, 0, 'the destructive button was never pressed'); assert.equal(s.lastSeenWrites ?? 0, 0); assert.equal(s.logouts ?? 0, 0, 'sign-out links are not followed');
  const all = JSON.stringify(obs);
  for (const c of CREDS) { assert.ok(!all.includes(c.password), `password of ${c.role} removed`); assert.ok(!all.includes(c.username), `user name of ${c.role} removed`); }
});

test('v2: the staff dashboard refuses patients; retest turns the access finding into a pass', async () => {
  const obs = await runJob({ grant: grant(v2.origin), plan: PLAN, startUrl: v2.origin + '/', evidenceDir: join(dir, 'v2'), credentials: CREDS });
  const v = verify(PLAN, obs);
  assert.equal(st(v, 'RA-Patient-denied').status, 'PASS');
  assert.equal(v.findings.filter((x) => x.category === 'access').length, 0);
});

test('policy: destructive controls, form filling in read-only mode and unknown roles are refused before anything runs', () => {
  const base = { ...PLAN, cases: [] };
  const g = grant(v1.origin);
  assert.throws(() => validatePlan({ ...base, cases: [{ id: 'X', requirementIds: ['RA-Staff-allowed'], title: 't', role: 'Staff', steps: [{ op: 'navigate', path: '/admin' }, { op: 'click', target: { role: 'button', name: 'Delete all bookings' } }], assertions: [] }] }, g), PolicyError);
  assert.throws(() => validatePlan({ ...base, cases: [{ id: 'X', requirementIds: ['RA-Staff-allowed'], title: 't', role: 'Staff', steps: [{ op: 'click', target: { text: 'Устгах' } }], assertions: [] }] }, { ...g, actionClass: 'synthetic_staging' }), PolicyError);
  assert.throws(() => validatePlan({ ...base, syntheticValues: { name: 'x' }, cases: [{ id: 'X', requirementIds: ['RA-Staff-allowed'], title: 't', role: 'Staff', steps: [{ op: 'fill', target: { label: 'Full name' }, value: { synthetic: 'name' } }], assertions: [] }] }, g), /read-only/);
  assert.throws(() => validatePlan({ ...base, cases: [{ id: 'X', requirementIds: ['RA-Staff-allowed'], title: 't', role: 'Ghost', steps: [], assertions: [] }] }, g), /unknown test role/);
  assert.throws(() => validatePlan(PLAN, { ...g, actionClass: 'passive' }), /authenticated/);
});

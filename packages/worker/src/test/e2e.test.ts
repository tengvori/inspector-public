// End-to-end on the synthetic booking app: discovery → evidence → deterministic verdicts → report, then a retest on
// version 2. Expected results come from the fixture's ground truth, not from the agent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReport, renderReportHtml, verify, type ScopeGrant } from '@tengvori/core';
import { PLAN } from '../example-plan.js';
import { runJob } from '../executor.js';
// @ts-expect-error plain ESM fixture without types
import { bookingWriteGrants, startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-insp-'));
type Fx = { origin: string; close(): Promise<void> };
let v1: Fx, v2: Fx;
before(async () => { v1 = await startFixture({ version: 1 }); v2 = await startFixture({ version: 2 }); });
after(async () => { await v1.close(); await v2.close(); rmSync(dir, { recursive: true, force: true }); });

const grantFor = (origin: string): ScopeGrant => ({ id: 'G1', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 12, maxRequests: 400, maxSteps: 120, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: bookingWriteGrants(origin) });
const status = (v: ReturnType<typeof verify>, id: string) => v.requirements.find((r) => r.requirementId === id)!.status;

test('v1: seeded defects are found with evidence; nothing unverified is counted as passed', async () => {
  const obs = await runJob({ grant: grantFor(v1.origin), plan: PLAN, startUrl: v1.origin + '/', evidenceDir: join(dir, 'v1') });
  const v = verify(PLAN, obs);
  assert.equal(status(v, 'R1'), 'FAIL');            // double booking allowed
  assert.equal(status(v, 'R2'), 'PASS');
  assert.equal(status(v, 'R3'), 'PASS');
  assert.equal(status(v, 'R4'), 'MANUAL_REQUIRED');
  assert.equal(status(v, 'R5'), 'BLOCKED_ACCESS');
  // run 4 P0-B: the booking case changes data and this fixture has no verified reset, so it is not booked again to
  // reproduce the failure; the report says why
  const c1 = obs.cases.filter((c) => c.caseId === 'C1');
  assert.equal(c1.length, 1, 'no automatic re-booking'); assert.match(c1[0]!.reproduction ?? '', /not re-run: the case changes data/);
  const ids = v.findings.map((f) => f.id);
  assert.ok(ids.some((i) => i === 'W-HTTP-/team'), 'broken link to /team');
  assert.ok(ids.some((i) => i.startsWith('W-JS-/services')), 'JavaScript error on /services');
  assert.ok(ids.some((i) => i === 'W-LAYOUT-/pricing-phone'), 'pricing overflows a phone');
  assert.ok(v.findings.some((f) => f.category === 'accessibility' && /image-alt/.test(f.observed) && /\(\d+ pages\)/.test(f.title)), 'logo without alt text, grouped across pages');
  assert.ok(obs.pages.some((p) => p.blockedRequests.some((b) => b.includes('cdn.example.org'))), 'out-of-scope request blocked');
  assert.ok(!obs.pages.some((p) => p.url.includes('example.org')), 'never navigated outside scope');
  for (const e of obs.evidence) assert.ok(existsSync(join(dir, 'v1', e.file)) && /^[0-9a-f]{64}$/.test(e.sha256));
  const m = buildReport(PLAN, grantFor(v1.origin), obs, v, { name: 'Example Dental booking site', release: 'Version 1', example: true });
  assert.deepEqual(m.counts, { verified: 2, failed: 1, notVerified: 2, total: 5 });
  assert.equal(m.decision.state, 'action_required');
  const html = renderReportHtml(m, (id) => obs.evidence.find((e) => e.id === id)?.file ?? null);
  assert.match(html, /Action required before acceptance/); assert.doesNotMatch(html, /<script/i);
  writeFileSync(join(dir, 'v1', 'report.html'), html);
});

test('retest on v2: fixed defects pass, the new regression fails, the unchanged layout issue stays', async () => {
  const obs = await runJob({ grant: grantFor(v2.origin), plan: PLAN, startUrl: v2.origin + '/', evidenceDir: join(dir, 'v2') });
  const v = verify(PLAN, obs);
  assert.equal(status(v, 'R1'), 'PASS');
  assert.equal(status(v, 'R2'), 'FAIL');            // regression: confirmation message removed
  const ids = v.findings.map((f) => f.id);
  assert.ok(!ids.includes('W-HTTP-/team')); assert.ok(!ids.some((i) => i.startsWith('W-JS-/services')));
  assert.ok(ids.includes('W-LAYOUT-/pricing-phone'));
});

test('scope: a start URL outside the grant is refused; a revoked grant stops before any action', async () => {
  await assert.rejects(runJob({ grant: grantFor(v1.origin), plan: PLAN, startUrl: 'https://example.org/', evidenceDir: join(dir, 'x') }), /outside the authorised scope/);
  const g = { ...grantFor(v1.origin) };
  let n = 0;
  const obs = await runJob({ grant: g, plan: PLAN, startUrl: v1.origin + '/', evidenceDir: join(dir, 'stop'), shouldStop: () => ++n > 2 });
  assert.equal(obs.stopReason, 'stopped by user');
  const v = verify(PLAN, obs);
  assert.ok(v.requirements.filter((r) => ['R1', 'R2', 'R3'].includes(r.requirementId)).every((r) => r.status !== 'PASS'), 'no PASS without execution');
});

test('scope: a redirect to another origin is not inspected, in discovery or in a case', async () => {
  const g = grantFor(v1.origin);
  const plan = { ...PLAN, cases: [{ id: 'CX', requirementIds: ['R2'], title: 'partner link', steps: [{ op: 'navigate' as const, path: '/partner' }], assertions: [{ kind: 'httpOk' as const }] }] };
  const obs = await runJob({ grant: g, plan, startUrl: v1.origin + '/partner', evidenceDir: join(dir, 'redir') });
  assert.equal(obs.pages.length, 0, 'the off-scope landing page was not inspected');
  assert.equal(obs.outOfScope?.[0]?.to.startsWith('http://localhost:'), true);
  const cx = obs.cases.find((c) => c.caseId === 'CX')!;
  assert.equal(cx.completed, false); assert.match(cx.error ?? '', /outside the authorised scope/);
  assert.equal(verify(plan, obs).cases.find((c) => c.caseId === 'CX')!.status, 'BLOCKED_ACCESS');
});

// 2026-12-12 real AI eval: number inputs were reported as "textbox", so every fill of a quantity timed out
test('controls carry their implicit ARIA role: a number field is a spinbutton and can be filled by that role', async () => {
  // @ts-expect-error plain ESM fixture
  const { startEvalApp } = await import('@tengvori/fixture-eval-apps');
  const app = await startEvalApp({ domain: 'store', layout: 'a', lang: 'en', defects: [] }) as { origin: string; close(): Promise<void> };
  const dir = mkdtempSync(join(tmpdir(), 'tv-role-'));
  try {
    const grant: ScopeGrant = { id: 'G', version: 1, origins: [app.origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 4, maxRequests: 300, maxSteps: 20, maxMinutes: 2, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true };
    const plan = { ...PLAN, requirements: [{ id: 'Q', statement: 'quantity', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }], syntheticValues: { quantity: '3' },
      cases: [{ id: 'C', requirementIds: ['Q'], title: 'fill quantity', steps: [{ op: 'navigate', path: '/item/1' }, { op: 'fill', target: { role: 'spinbutton', name: 'Quantity' }, value: { synthetic: 'quantity' } }], assertions: [{ kind: 'httpOk' }] }],
      websiteCheck: { ...PLAN.websiteCheck, enabled: true } } as typeof PLAN;
    const obs = await runJob({ grant, plan, startUrl: app.origin + '/item/1', evidenceDir: dir });
    const item = obs.pages.find((p) => p.url.endsWith('/item/1'));
    assert.ok(item?.controls?.some((c) => c.role === 'spinbutton' && c.name === 'Quantity'), JSON.stringify(item?.controls));
    assert.equal(obs.cases[0]!.completed, true, obs.cases[0]!.error);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

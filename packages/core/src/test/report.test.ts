// Report truth: the banner never reads as a pass while required checks are unverified, a buyer's stop is reported as
// cancelled, and a complete clean run reads "no problems found within the inspected scope" (never "accepted").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, caseResult, classifyStop, renderReportHtml, verify, websiteCheckPlan, type InspectionPlan, type Observations, type ScopeGrant } from '../index.js';

const grant: ScopeGrant = { id: 'G', version: 1, origins: ['https://example.test'], environment: 'public', actionClass: 'passive', maxPages: 10, maxRequests: 100, maxSteps: 10, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false };
const page = (path: string) => ({ url: `https://example.test${path}`, status: 200, title: 't', lang: 'en', consoleErrors: [], failedRequests: [], blockedRequests: [], thirdPartyOrigins: [], overflow: [], axe: [], headers: { 'content-security-policy': "default-src 'self'", 'strict-transport-security': 'max-age=1', 'x-content-type-options': 'nosniff' }, links: [], evidence: [] });
const obs = (o: Partial<Observations>): Observations => ({ jobId: 'J', grantId: 'G', grantVersion: 1, planDigest: 'd', startedAt: '2026-12-12T00:00:00Z', finishedAt: '2026-12-12T00:00:05Z', browser: 'chromium', stopReason: 'completed', pages: [page('/')], notVisited: [], steps: [], cases: [], evidence: [], requestCount: 3, ...o }) as Observations;
const meta = { name: 'Example', release: 'test', example: true };

test('report truth: required requirement without access -> "Inspection incomplete" even with zero failures', () => {
  const base = websiteCheckPlan('P', 1);
  const plan: InspectionPlan = { ...base, requirements: [...base.requirements, { id: 'R-PAY', statement: 'A patient can pay a deposit', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }] } as InspectionPlan;
  const o = obs({});
  const v = verify(plan, o);
  // make the website requirements pass (no findings on a clean page)
  const r = buildReport(plan, grant, o, v, meta);
  assert.equal(v.requirements.find((x) => x.requirementId === 'R-PAY')!.status, 'NOT_TESTED');
  assert.equal(r.decision.state, 'incomplete');
  assert.match(r.decision.headline, /^Inspection incomplete — 1 requirement\(s\) remain unverified$/);
  assert.match(renderReportHtml(r, () => null, { lang: 'mn' }), /Шалгалт дутуу — 1 шаардлага баталгаажаагүй/);
});

test('report truth: a buyer stop marks unchecked requirements CANCELLED', () => {
  const base = websiteCheckPlan('P', 1);
  const plan: InspectionPlan = { ...base, requirements: [...base.requirements, { id: 'R-BOOK', statement: 'A patient can book a visit', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }] } as InspectionPlan;
  const o = obs({ stopReason: 'stopped by user', pages: [] });
  const v = verify(plan, o);
  assert.ok(v.requirements.every((x) => x.status === 'CANCELLED'), JSON.stringify(v.requirements.map((x) => x.status)));
  assert.equal(buildReport(plan, grant, o, v, meta).decision.state, 'incomplete');
});

// pilot review 2026-12-12: generic public-page checks alone are a website preview, never a software acceptance verdict
test('report truth: generic checks alone are a website preview, never acceptance; counts keep them apart', () => {
  const plan = websiteCheckPlan('P', 1);
  const o = obs({});
  const r = buildReport(plan, grant, o, verify(plan, o), meta);
  assert.equal(r.kind, 'website_preview');
  assert.equal(r.decision.state, 'preview');
  assert.equal(r.decision.headline, 'Website preview — not a software acceptance inspection');
  assert.deepEqual(r.buyerCounts, { approved: 0, verified: 0, failed: 0, notVerified: 0 });
  assert.deepEqual(r.websiteChecks, { total: 4, passed: 4, withIssues: 0, notChecked: 0 });
  assert.doesNotMatch(renderReportHtml(r, () => null, { lang: 'en' }), /\baccepted\b|\bcertified\b|\bsecure\b/i);
});

test('report truth: a withdrawn report shows the correction above its verdict', () => {
  const plan = websiteCheckPlan('P', 1);
  const o = obs({});
  const r = { ...buildReport(plan, grant, o, verify(plan, o), meta), corrections: [{ at: '2026-12-12T07:40:00Z', kind: 'withdrawn' as const, reason: 'A Tengvori network error was reported as a site failure.' }] };
  const html = renderReportHtml(r, () => null, { lang: 'en' });
  assert.ok(html.indexOf('This report was withdrawn') > 0 && html.indexOf('This report was withdrawn') < html.indexOf('Website preview'));
});

// Incident 2026-12-12 11:59 UTC: the broker refused the demo app, the page was recorded as HTTP 403 with a 403 console
// line, and the report said "the page does not open" (high). Our own refusal must never read as a site defect.
test('failure taxonomy: a stop on our side turns page problems into INCONCLUSIVE, never into site findings', () => {
  const plan = websiteCheckPlan('P', 1);
  const bad = { ...page('/'), status: 403, consoleErrors: ['Failed to load resource: the server responded with a status of 403 (Forbidden)'] };
  const o = obs({ stopReason: 'the inspection network refused the connection to the site (Tengvori error)', pages: [bad] });
  const v = verify(plan, o);
  assert.deepEqual(v.findings, []);
  assert.ok(v.requirements.every((r) => r.status === 'INCONCLUSIVE'), JSON.stringify(v.requirements.map((r) => r.status)));
  const r = buildReport(plan, grant, o, v, meta);
  assert.notEqual(r.decision.state, 'action_required');
  assert.match(renderReportHtml(r, () => null, { lang: 'en' }), /Tengvori network rules, not the software/);
  // the same page after a completed run is a real finding
  assert.ok(verify(plan, obs({ pages: [bad] })).findings.some((f) => f.id.startsWith('W-HTTP')));
});

test('failure taxonomy: stop reasons map to who they are attributable to', () => {
  assert.equal(classifyStop('completed'), 'none');
  assert.equal(classifyStop('stopped by user'), 'cancelled');
  assert.equal(classifyStop('the inspection network refused the connection to the site (Tengvori error)'), 'policy');
  assert.equal(classifyStop('grant revoked or expired'), 'policy');
  assert.equal(classifyStop('time budget exhausted'), 'timeout');
  assert.equal(classifyStop('request budget exhausted'), 'timeout');
  assert.equal(classifyStop('the AI provider has no credits'), 'provider');
  assert.equal(classifyStop('sign-in as staff failed: wrong_credentials'), 'credential');
  assert.equal(classifyStop('worker crashed'), 'worker');
});

test('report truth: a corrected report keeps its observations and shows the correction and the newer report first', () => {
  const plan = websiteCheckPlan('P', 1);
  const o = obs({});
  const r = { ...buildReport(plan, grant, o, verify(plan, o), meta), corrections: [{ at: '2026-12-12T13:00:00Z', kind: 'corrected' as const, reason: 'The verdict counted generic website checks as your requirements.', reasonMn: 'Дүгнэлт ерөнхий шалгалтыг таны шаардлага гэж тоолсон.', supersededBy: 'NEWER0000000001x' }] };
  const en = renderReportHtml(r, () => null, { lang: 'en' }), mnHtml = renderReportHtml(r, () => null, { lang: 'mn' });
  assert.ok(en.indexOf('This report was corrected') > 0 && en.indexOf('This report was corrected') < en.indexOf('Website preview'));
  assert.match(en, /observations below are unchanged.*NEWER0000000001x/s);
  assert.match(mnHtml, /Дүгнэлт ерөнхий шалгалтыг таны шаардлага гэж тоолсон/);
});

test('verifier: a case that asserts nothing never passes (held-out false passes came from capture-only cases)', () => {
  const c = { id: 'AI4', requirementIds: ['R3'], title: 'Open count', steps: [{ op: 'navigate' as const, path: '/jobs' }, { op: 'capture' as const, label: 'jobs' }], assertions: [] };
  const a = { caseId: 'AI4', attempt: 1, completed: true, assertions: [], consoleErrors: [], finalUrl: '/jobs', finalStatus: 200 };
  const r = caseResult(c, [a], obs({}));
  assert.equal(r.status, 'INCONCLUSIVE');
  assert.match(r.reason, /no expected outcome/);
});

test('report layout: a sticky contents bar links only to sections the report has', () => {
  const plan = websiteCheckPlan('P', 1); const o = obs({ pages: [page('/')] });
  const html = renderReportHtml(buildReport(plan, grant, o, verify(plan, o), meta), () => null, { lang: 'en' });
  assert.match(html, /<nav class="toc"[^>]*>.*href="#requirements".*<\/nav>/s);
  assert.match(html, /<div class="card" id="requirements">/);
  assert.doesNotMatch(html.match(/<nav class="toc".*?<\/nav>/s)![0], /#retest/, 'no retest section, no link');
});

test('AI-assisted pilot: no automatic recommendation; AI-check failures are observations until a person reviews them', () => {
  const base = websiteCheckPlan('P', 1);
  const plan: InspectionPlan = { ...base, websiteCheck: { enabled: false, viewports: [] }, requirements: [
    { id: 'R1', statement: 'A patient can book a visit', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' },
    { id: 'R2', statement: 'A patient can cancel a visit', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
    { id: 'R3', statement: 'A patient sees the clinic address', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }],
    cases: [
      { id: 'AI1', requirementIds: ['R1'], title: 'book', steps: [{ op: 'navigate', path: '/book' }], assertions: [{ kind: 'textPresent', text: 'Booked' }] },
      { id: 'AI2', requirementIds: ['R2'], title: 'cancel', steps: [{ op: 'navigate', path: '/cancel' }], assertions: [{ kind: 'textPresent', text: 'Cancelled' }] },
      { id: 'AI3', requirementIds: ['R3'], title: 'address', assumption: 'the address is on the contact page', steps: [{ op: 'navigate', path: '/contact' }], assertions: [{ kind: 'textPresent', text: 'Street' }] }] } as InspectionPlan;
  const att = (caseId: string, ok: boolean) => [1, 2].map((attempt) => ({ caseId, attempt, completed: true, consoleErrors: [], finalUrl: '/', finalStatus: 200, pageText: '…', assertions: [{ index: 0, observed: ok, detail: '', evidence: 'E1' }] }));
  const o = obs({ cases: [...att('AI1', true), ...att('AI2', false), ...att('AI3', true)] });
  const v = verify(plan, o);
  const draft = buildReport(plan, { ...grant, environment: 'staging', actionClass: 'synthetic_staging' }, o, v, { ...meta, assisted: { reviewed: false, aiCaseIds: ['AI1', 'AI2', 'AI3'] } });
  assert.equal(draft.decision.state, 'assisted_review');
  assert.match(draft.decision.headline, /human review required/);
  // a pass of an AI-proposed check is an observation too: a person confirms it with evidence
  assert.deepEqual(draft.requirements.map((r) => r.label), ['observed', 'observed', 'suggested']);
  assert.deepEqual(draft.requirements.map((r) => r.evidence), [['E1'], ['E1'], ['E1']]);
  // provenance decides, not the id: a check called "AI1" that the server did not record as AI-proposed is deterministic
  const forged = buildReport(plan, { ...grant, environment: 'staging', actionClass: 'synthetic_staging' }, o, v, { ...meta, assisted: { reviewed: false, aiCaseIds: ['AI2'] } });
  assert.deepEqual(forged.requirements.map((r) => r.label), ['verified', 'observed', 'suggested']);
  assert.ok(forged.findings.every((f) => f.caseId !== 'AI1' || f.confidence === 'deterministic'));
  assert.ok(draft.findings.filter((f) => f.caseId === 'AI2').every((f) => f.confidence === 'ai_assisted'));
  const html = renderReportHtml(draft);
  assert.match(html, /This inspection may not identify every issue/); assert.match(html, /Observed by an AI-proposed check — a person must confirm/); assert.doesNotMatch(html, /No problems found within the inspected scope/);
  // even a clean, reviewed assisted run never reads as an acceptance recommendation
  const clean = { ...plan, cases: plan.cases.slice(0, 1), requirements: plan.requirements.slice(0, 1) };
  const ok = buildReport(clean, { ...grant, environment: 'staging', actionClass: 'synthetic_staging' }, obs({ cases: att('AI1', true) }), verify(clean, obs({ cases: att('AI1', true) })), { ...meta, assisted: { reviewed: true, reviewedAt: '2026-12-13T10:00:00Z', aiCaseIds: ['AI1'] } });
  assert.equal(ok.decision.state, 'assisted_review');
  assert.match(renderReportHtml(ok), /Reviewed by a person on 2026-12-13\. No automatic acceptance recommendation/);
  // without AI the report is unchanged
  assert.notEqual(buildReport(clean, grant, obs({ cases: att('AI1', true) }), verify(clean, obs({ cases: att('AI1', true) })), meta).decision.state, 'assisted_review');
});

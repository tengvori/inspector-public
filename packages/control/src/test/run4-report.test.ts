// Run 4 Design B: the flagship report screen. The same verdicts as the document, in a workspace screen: decision with its
// reasoning, next actions that follow from the verdicts (never a recommendation the report does not support), the
// requirement workbench (filter counts, every requirement with its reason), findings with expected vs observed, evidence
// thumbnails that open in a lightbox, the developer/buyer history, and the empty, partial and failing states. No inline
// script or style (CSP); complete without script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, renderReportApp, verify, type InspectionPlan, type Observations, type ScopeGrant } from '@tengvori/core';

const grant: ScopeGrant = { id: 'G', version: 1, origins: ['https://shop.example'], environment: 'staging', actionClass: 'synthetic_staging', maxPages: 10, maxRequests: 100, maxSteps: 10, maxMinutes: 5, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false };
const req = (id: string, statement: string) => ({ id, statement, importance: 'critical' as const, source: { kind: 'buyer_answer' as const }, method: 'browser' as const });
const plan: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [req('R-PAY', 'The page shows Total'), req('R-CONF', 'The page shows Delivery'), req('R-DUP', 'The page shows Returns')],
  cases: [['R-PAY', 'Total'], ['R-CONF', 'Delivery'], ['R-DUP', 'Returns']].map(([r, w], i) => ({ id: `C${i}`, requirementIds: [r!], title: r!, steps: [{ op: 'navigate' as const, path: '/' }], assertions: [{ kind: 'textPresent' as const, text: w! }] })) };
const obs = (values: (boolean | null)[]): Observations => ({ jobId: 'J', grantId: 'G', grantVersion: 1, planDigest: 'd'.repeat(40), startedAt: '2026-12-16T00:00:00Z', finishedAt: '2026-12-16T00:00:09Z', browser: 'chromium', stopReason: 'completed',
  pages: [], notVisited: [], evidence: [{ id: 'E1', kind: 'screenshot', file: 'E1-home.png', sha256: 'x', bytes: 10 }], requestCount: 3,
  cases: values.flatMap((v, i) => [1, 2].map((attempt) => ({ caseId: `C${i}`, attempt, completed: true, assertions: [{ index: 0, observed: v, detail: v === false ? '"Total" not found on /checkout' : v === null ? 'no record list was approved for this check, so duplicate prevention is not verified' : '"Total" present', ...(v === false ? { evidence: 'E1' } : {}) }], consoleErrors: [], finalUrl: 'https://shop.example/', finalStatus: 200, pageText: 'x' }))) } as unknown as Observations);
const report = (values: (boolean | null)[]) => { const o = obs(values); return buildReport(plan, grant, o, verify(plan, o), { name: 'Shop', release: 'v1.4', example: false }); };

test('failing report: decision, next actions, workbench counts, expected vs observed, evidence thumbnail and lightbox, history', () => {
  const m = report([false, true, null]);
  const html = renderReportApp(m, { evidenceHref: () => '/p/X/i/Y/ev/1', evidenceImage: () => '/p/X/i/Y/e/E1-home.png',
    notes: { [m.findings[0]!.id]: [{ kind: 'developer_response', state: 'will_fix', note: 'Fixing in 1.4.1', role: 'reviewer', at: '2026-12-16T10:00:00Z' }, { kind: 'buyer_resolution', state: 'still_open', note: '', role: 'owner', at: '2026-12-16T11:00:00Z' }] },
    links: { findings: '/f', compare: '/c', export: '/x', actions: '/a', print: '/p' } });
  assert.match(html, /rb-tone-bad/); assert.match(html, /Action required before acceptance/);
  assert.match(html, /What to do next/); assert.match(html, /Send the 1 failed requirement\(s\) to your developer/); assert.match(html, /1 requirement\(s\) were not verified\. Do not treat them as accepted/);
  assert.match(html, /data-chip="req" data-value="failed"[^>]*>Failed <b>1<\/b>/); assert.match(html, /data-value="open"[^>]*>Not verified <b>1<\/b>/); assert.match(html, /data-value="verified"[^>]*>Verified <b>1<\/b>/);
  assert.match(html, /<small>Expected<\/small>/); assert.match(html, /&quot;Total&quot; not found on \/checkout/);
  assert.match(html, /data-lightbox="\/p\/X\/i\/Y\/e\/E1-home\.png"/); assert.match(html, /href="\/p\/X\/i\/Y\/ev\/1"/);
  assert.match(html, /Developer<\/span><b>Will fix<\/b><q>Fixing in 1\.4\.1<\/q>/); assert.match(html, /Buyer decision<\/span><b>Still open<\/b>/);
  assert.match(html, /duplicate prevention is not verified/, 'the reason of an undecided requirement is shown');
  assert.doesNotMatch(html, /<script|<style| style=| on[a-z]+=/i, 'no inline script or style (CSP)');
  assert.doesNotMatch(html, /No problems found within the inspected scope/);
});

test('all verified: the decision says so for the inspected scope only, no failure actions, a clear empty findings state', () => {
  const html = renderReportApp(report([true, true, true]));
  assert.match(html, /rb-tone-ok/); assert.match(html, /No problems found within the inspected scope/); assert.match(html, /the acceptance decision is yours/);
  assert.doesNotMatch(html, /Send the \d+ failed/); assert.match(html, /No issues were found by the selected checks/);
  assert.match(html, /Make your acceptance decision for what was checked/);
});

test('partial: unverified requirements are never counted as passed, in the ring and the next actions', () => {
  const m = report([true, null, null]); const html = renderReportApp(m);
  assert.notEqual(m.decision.state, 'ready_for_review');
  assert.match(html, /aria-label="1 of 3 requirements verified"/); assert.match(html, /2 requirement\(s\) were not verified/);
});

test('Mongolian: decision, sections and labels in Mongolian; buyer-written statements stay as written', () => {
  const html = renderReportApp(report([false, true, true]), { lang: 'mn' });
  assert.match(html, /Хүлээн авахаас өмнө засвар шаардлагатай/); assert.match(html, /Дараагийн алхам/); assert.match(html, /Хүлээгдэж буй ажиллагаа/); assert.match(html, /The page shows Total/);
});

test('without evidence images or links the screen stays complete (no broken controls)', () => {
  const html = renderReportApp(report([false, true, true]));
  assert.doesNotMatch(html, /data-lightbox="/); assert.doesNotMatch(html, /href="undefined"|href="null"/);
});

test('B1: a search or filter with no match has an empty detail state and reset actions (no stale requirement detail)', () => {
  const html = renderReportApp(report([false, true, null]));
  assert.match(html, /<div class="rb-detail-empty" data-detail-empty hidden role="status"><b>No requirement matches your search or filter\.<\/b>/);
  assert.match(html, /data-empty="req" hidden><p>No requirement matches\.<\/p><button type="button" class="btn ghost small" data-reset="req">Clear search and filters<\/button>/);
  assert.match(html, /data-empty="find" hidden><p>No finding matches\.<\/p><button type="button" class="btn ghost small" data-reset="find">/);
  assert.equal((html.match(/class="rb-req"/g) ?? []).length, 3, 'every requirement detail is still in the page (complete without script)');
  const mn = renderReportApp(report([false, true, null]), { lang: 'mn' });
  assert.match(mn, /Хайлт, шүүлтүүрт тохирох шаардлага алга\./); assert.match(mn, /Хайлт, шүүлтүүрийг арилгах/);
});

test('B1: requirement importance is translated in the workbench (English labels, Mongolian words)', () => {
  assert.match(renderReportApp(report([false, true, true])), /<span class="rb-imp">Critical<\/span>/);
  const mn = renderReportApp(report([false, true, true]), { lang: 'mn' });
  assert.match(mn, /<span class="rb-imp">ноцтой<\/span>/); assert.match(mn, /R-PAY · ноцтой/); assert.doesNotMatch(mn, /rb-imp">critical/);
});

test('B1: an empty report (no requirements) shows its own empty state and no detail-empty placeholder', () => {
  const m = report([true, true, true]); const html = renderReportApp({ ...m, requirements: [] });
  assert.match(html, /This inspection has no requirements yet\./); assert.doesNotMatch(html, /data-detail-empty/);
});

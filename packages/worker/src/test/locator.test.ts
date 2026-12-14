// Locators that match twice (held-out misses): a link named the same in the menu and the page body that leads to the
// same address is one destination; two different targets with the same name stay ambiguous and are never guessed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify, websiteCheckPlan, type InspectionPlan, type ScopeGrant } from '@tengvori/core';
import { runJob } from '../executor.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-loc-'));
let srv: Server, origin = '';
const PAGES: Record<string, string> = {
  '/': '<nav><a href="/reports">Reports</a><a href="/help">Help</a></nav><main><h1>Home</h1><p><a href="/reports">Reports</a></p><a href="/help">Help</a><a href="/other-help">Help</a></main>',
  '/reports': '<h1>Reports</h1><p>Open orders: 3</p>',
  '/help': '<h1>Help</h1>', '/other-help': '<h1>Other help</h1>',
};
before(async () => {
  srv = createServer((q, s) => { const b = PAGES[(q.url ?? '/').split('?')[0]!]; s.writeHead(b ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }); s.end(`<!doctype html><html lang="en"><head><title>t</title></head><body>${b ?? 'not found'}</body></html>`); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); origin = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });

test('locator: same-destination duplicate links are followed; different destinations with one name are not guessed', async () => {
  const base = websiteCheckPlan('P', 1);
  const plan: InspectionPlan = { ...base, websiteCheck: { ...base.websiteCheck, enabled: false },
    requirements: [{ id: 'R1', statement: 'Reports open from the home page', importance: 'important', method: 'browser', source: 'buyer' }, { id: 'R2', statement: 'Help opens', importance: 'important', method: 'browser', source: 'buyer' }],
    cases: [
      { id: 'AI1', requirementIds: ['R1'], title: 'open reports', steps: [{ op: 'navigate', path: '/' }, { op: 'click', target: { role: 'link', name: 'Reports' } }], assertions: [{ kind: 'urlPath', equals: '/reports' }, { kind: 'textPresent', text: 'Open orders: 3' }] },
      { id: 'AI2', requirementIds: ['R2'], title: 'open help', steps: [{ op: 'navigate', path: '/' }, { op: 'click', target: { role: 'link', name: 'Help' } }], assertions: [{ kind: 'urlPath', equals: '/help' }] },
    ] } as unknown as InspectionPlan;
  const grant: ScopeGrant = { id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 10, maxRequests: 200, maxSteps: 50, maxMinutes: 3, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true } as ScopeGrant;
  const obs = await runJob({ grant, plan, startUrl: origin + '/', evidenceDir: dir });
  const v = verify(plan, obs);
  assert.equal(v.requirements.find((r) => r.requirementId === 'R1')!.status, 'PASS', 'menu and body link to the same page');
  assert.notEqual(v.requirements.find((r) => r.requirementId === 'R2')!.status, 'PASS', 'three "Help" links to two places stay ambiguous');
  assert.equal(v.findings.length, 0, 'an ambiguous control is no finding about the site');
});

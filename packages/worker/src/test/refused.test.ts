// A refused sign-in must never count as signed in (held-out wrong decision): the app answers the wrong password with a
// 401 page that has no password field; the role's "must not see reports" check must then be blocked, not passed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify, websiteCheckPlan, type InspectionPlan, type ScopeGrant } from '@tengvori/core';
import { runJob } from '../executor.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-refused-'));
let srv: Server, origin = '';
const doc = (b: string) => `<!doctype html><html lang="en"><head><title>t</title></head><body><nav><a href="/">Home</a> <a href="/login">Log in</a></nav>${b}</body></html>`;
before(async () => {
  srv = createServer((q, s) => {
    const p = (q.url ?? '/').split('?')[0];
    if (p === '/login' && q.method === 'POST') { s.writeHead(401, { 'content-type': 'text/html' }); return s.end(doc('<p role="alert">Wrong email or password</p>')); }
    s.writeHead(200, { 'content-type': 'text/html' });
    s.end(doc(p === '/login' ? '<form method="post" action="/login"><label>Email <input name="email" type="email"></label><label>Password <input name="password" type="password"></label><button>Sign in</button></form>' : '<h1>Welcome</h1>'));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); origin = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });

test('sign-in: a 401 refusal page without a password field is a refused sign-in; role checks are blocked, never passed', async () => {
  const base = websiteCheckPlan('P', 1);
  const plan = { ...base, websiteCheck: { ...base.websiteCheck, enabled: false },
    requirements: [{ id: 'R1', statement: 'Staff cannot see the reports page', importance: 'important', method: 'browser', source: 'buyer' }],
    access: [{ role: 'staff', loginPath: '/login', allowed: [], denied: [], crawl: false }],
    cases: [{ id: 'AI1', requirementIds: ['R1'], title: 'staff does not see reports', role: 'staff', steps: [{ op: 'navigate', path: '/reports' }], assertions: [{ kind: 'textAbsent', text: 'Monthly revenue' }] }] } as unknown as InspectionPlan;
  const grant = { id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 10, maxRequests: 200, maxSteps: 50, maxMinutes: 3, expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true } as ScopeGrant;
  const obs = await runJob({ grant, plan, startUrl: origin + '/', evidenceDir: dir, credentials: [{ role: 'staff', username: 'staff@example.test', password: 'not-the-right-one' }] });
  assert.equal(obs.signIns?.find((s) => s.role === 'staff')?.outcome, 'wrong_credentials');
  const r = verify(plan, obs).requirements.find((x) => x.requirementId === 'R1')!;
  assert.equal(r.status, 'BLOCKED_ACCESS', `got ${r.status}: ${r.reason}`);
});

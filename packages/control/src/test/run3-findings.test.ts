// Phase 4.7 (run 3) through the real HTTP app and in-process worker against the synthetic booking app: developer
// responses and buyer resolutions on findings (append-only, never changing the report), the side-by-side retest, and the
// share-safe export (no emails, user ids, credentials or paths).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { compareReports } from '../findings.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-r3find-'));
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>;
before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, workerToken: 'w'.repeat(43) });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, new Date().toISOString());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); if (/Max-Age=0/.test(sc)) this.jar.delete(p!.slice(0, i)); else this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}

test('findings: a developer response and a buyer decision are recorded with history, the report is unchanged, export is share-safe, retests compare side by side', async () => {
  const c = new Client(); await c.get('/signup');
  assert.equal((await c.post('/signup', { name: 'Buyer', email: 'buyer.r3@example.test', password: 'correct horse battery', terms: '1' })).status, 303);
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(new Date().toISOString(), 'buyer.r3@example.test');
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Clinic' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await c.get(`/p/${pid}/review`); const jid = (await c.post(`/p/${pid}/start`, {})).location!.match(/\/i\/([\w-]{16})/)![1]!;
  assert.equal(await workOnce(db, { dataDir: dir, baseUrl: base }, 'w'), true);
  const before = (db.prepare('SELECT report_json FROM jobs WHERE id = ?').get(jid) as { report_json: string }).report_json;
  const findings = (JSON.parse(before) as { findings: { id: string }[] }).findings;
  assert.ok(findings.length > 0, 'the synthetic app version 1 has findings');
  const fid = findings[0]!.id;

  const report = await c.get(`/p/${pid}/i/${jid}/report`);
  assert.match(report.body, /Findings, responses and decisions/); assert.match(report.body, /Compare with the earlier run/);
  const pageA = await c.get(`/p/${pid}/i/${jid}/findings`);
  assert.equal(pageA.status, 200); assert.match(pageA.body, /No responses yet/);
  assert.equal((await c.post(`/p/${pid}/i/${jid}/findings/1`, { kind: 'developer_response', state: 'fixed_in_build', note: 'Fixed in build 1.0.1' })).status, 303);
  assert.equal((await c.post(`/p/${pid}/i/${jid}/findings/1`, { kind: 'buyer_resolution', state: 'accepted_risk', note: 'Known; launch anyway' })).status, 303);
  assert.equal((await c.post(`/p/${pid}/i/${jid}/findings/1`, { kind: 'buyer_resolution', state: 'approve_everything' })).status, 400, 'unknown decision refused');
  assert.equal((await c.post(`/p/${pid}/i/${jid}/findings/999`, { kind: 'developer_response', state: 'will_fix' })).status, 404, 'unknown finding refused');
  const pageB = await c.get(`/p/${pid}/i/${jid}/findings`);
  assert.match(pageB.body, /Fixed in a new build/); assert.match(pageB.body, /Accepted as a known risk/); assert.match(pageB.body, /Known; launch anyway/);
  const after = (db.prepare('SELECT report_json FROM jobs WHERE id = ?').get(jid) as { report_json: string }).report_json;
  assert.equal(after, before, 'responses and decisions never change the stored report');

  // run 4: the old export link opens the preview; the private report (owner) keeps the history with notes
  assert.equal((await c.get(`/p/${pid}/i/${jid}/export.json`)).status, 303);
  const ex = await fetch(`${base}/p/${pid}/i/${jid}/export.private.json`, { headers: { cookie: [...c.jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
  const body = await ex.text(); const out = JSON.parse(body) as { history: { state: string; role: string }[]; findings: unknown[] };
  assert.equal(ex.status, 200); assert.match(ex.headers.get('content-disposition') ?? '', /attachment/);
  assert.deepEqual(out.history.map((x) => x.state), ['fixed_in_build', 'accepted_risk']); assert.equal(out.history[0]!.role, 'owner');
  assert.doesNotMatch(body, /buyer\.r3@example\.test|"by_user"|password|evidence\/|\\\\|vault/i, 'no account email, user id, secrets or paths');

  // side-by-side: a repeat of the same checks
  assert.equal((await c.post(`/p/${pid}/i/${jid}/retest`, { kind: 'repeat' })).status, 303);
  assert.equal(await workOnce(db, { dataDir: dir, baseUrl: base }, 'w'), true);
  const rid = (db.prepare('SELECT id FROM jobs WHERE retest_of = ?').get(jid) as { id: string }).id;
  const cmp = await c.get(`/p/${pid}/i/${rid}/compare`);
  assert.equal(cmp.status, 200); assert.match(cmp.body, /the same checks were re-run/); assert.match(cmp.body, /Still failing|Still verified/);
  assert.match((await c.get(`/p/${pid}/i/${jid}/compare`)).body, /not a re-run/);
});

test('compare: fixed only when the same checks were re-run; a requirement in one run only is not comparable', () => {
  const r = (xs: [string, string][]) => ({ requirements: xs.map(([id, status]) => ({ id, statement: id, importance: 'important', status, reason: '' })) }) as never;
  const same = compareReports(r([['A', 'FAIL'], ['B', 'PASS'], ['C', 'FAIL'], ['D', 'PASS']]), r([['A', 'PASS'], ['B', 'FAIL'], ['C', 'FAIL'], ['E', 'FAIL']]), true);
  assert.deepEqual(Object.fromEntries(same.map((x) => [x.id, x.state])), { A: 'fixed', B: 'regressed', C: 'persistent', D: 'not_comparable', E: 'not_comparable' });
  const fresh = compareReports(r([['A', 'FAIL']]), r([['A', 'PASS']]), false);
  assert.equal(fresh[0]!.state, 'not_comparable'); assert.match(fresh[0]!.why, /new plan/);
});

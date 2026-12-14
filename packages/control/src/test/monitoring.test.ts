// Business Monitoring: schedules in the buyer's time zone, run comparison (fewer checks are never an improvement), and
// the real loop through the app and the worker against the synthetic app: baseline → regression mailed → recovery
// mailed; expired permission pauses and asks the buyer to act; the plan decides whether monitoring is available.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReportModel } from '@tengvori/core';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { memoryMailer } from '../mail.js';
import { grantPilot } from '../billing.js';
import { MEANINGFUL, compareRuns, localTime, nextRun, tickSchedules, validZone } from '../monitoring.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

test('schedule: next run in the buyer time zone, half-hour zones and daylight saving', () => {
  const from = Date.parse('2026-12-12T08:00:00Z');   // Saturday
  assert.equal(nextRun(from, { cadence: 'weekly', weekday: 1, hour: 3, tz: 'Asia/Ulaanbaatar' }), '2026-12-13T19:00:00.000Z', 'Monday 03:00 in Ulaanbaatar');
  assert.equal(nextRun(from, { cadence: 'daily', weekday: 0, hour: 3, tz: 'Asia/Kolkata' }), '2026-12-12T21:30:00.000Z');
  assert.equal(nextRun(from, { cadence: 'daily', weekday: 0, hour: 9, tz: 'UTC' }), '2026-12-12T09:00:00.000Z');
  assert.equal(nextRun(Date.parse('2026-12-12T09:00:00Z'), { cadence: 'daily', weekday: 0, hour: 9, tz: 'UTC' }), '2026-12-13T09:00:00.000Z', 'strictly after');
  // New York: 03:00 is EDT (UTC-4) before the November change and EST (UTC-5) after it
  assert.equal(nextRun(Date.parse('2026-10-30T12:00:00Z'), { cadence: 'weekly', weekday: 1, hour: 3, tz: 'America/New_York' }), '2026-11-02T08:00:00.000Z');
  assert.equal(nextRun(Date.parse('2026-10-28T12:00:00Z'), { cadence: 'weekly', weekday: 6, hour: 3, tz: 'America/New_York' }), '2026-10-31T07:00:00.000Z');
  assert.equal(localTime('2026-12-13T19:00:00Z', 'Asia/Ulaanbaatar', 'mn'), '12-р сарын 14, Даваа 03:00 (Asia/Ulaanbaatar)');
  assert.equal(localTime('2026-12-13T19:00:00Z', 'Asia/Ulaanbaatar', 'en'), 'Monday 14 December at 03:00 (Asia/Ulaanbaatar)');
  assert.equal(validZone('Asia/Ulaanbaatar'), true); assert.equal(validZone('Mars/Base'), false); assert.equal(validZone('../etc'), false);
});

const report = (o: Partial<ReportModel>): ReportModel => ({ schema: 'tengvori.report/2', project: { name: 'x', release: '', example: false }, generatedAt: '2026-12-12T00:00:00Z', environment: 'production', scopeOrigins: [], planDigest: 'd1', jobId: 'j', browser: 'c',
  decision: { state: 'ready_for_review', headline: '', detail: '' }, counts: { verified: 2, failed: 0, notVerified: 0, total: 2 }, pages: { discovered: 3, inspected: 3, signedIn: 0 }, coverage: [{ key: 'website', area: 'Website quality', state: 'verified', label: 'Verified within scope', note: '' }],
  requirements: [{ id: 'R1', statement: 'Pages load', importance: 'critical', status: 'PASS', reason: '' }, { id: 'R2', statement: 'Booking works', importance: 'critical', status: 'PASS', reason: '' }],
  findings: [], visited: ['https://a.test/', 'https://a.test/services'], notVisited: [], blocked: [], thirdParty: [], limitations: [], ...o });
const finding = (where: string) => ({ id: 'f', title: 'Script error', severity: 'high' as const, status: 'FAIL' as const, requirementIds: [], expected: '', observed: '', where, evidence: [], category: 'website' as const, confidence: 'deterministic' as const });

test('comparison: new failures, recoveries only where checked again, reduced coverage, access, unfinished runs', () => {
  assert.deepEqual(compareRuns(null, report({}), 'completed', null).map((t) => t.kind), ['baseline']);
  assert.deepEqual(compareRuns(report({}), null, 'failed', 'worker lost').map((t) => t.kind), ['infrastructure']);
  assert.deepEqual(compareRuns(report({}), report({}), 'completed', null), [], 'no change, no transition');
  const broken = report({ requirements: [{ id: 'R1', statement: 'Pages load', importance: 'critical', status: 'FAIL', reason: '' }, { id: 'R2', statement: 'Booking works', importance: 'critical', status: 'PASS', reason: '' }], findings: [finding('https://a.test/services')] });
  const nf = compareRuns(report({}), broken, 'completed', null);
  assert.deepEqual(nf.map((t) => t.kind), ['new_failure']); assert.match(nf[0]!.text.en, /Pages load; Script error \(https:\/\/a\.test\/services\)/);
  assert.deepEqual(compareRuns(broken, broken, 'completed', null), [], 'still failing is not mailed again');
  assert.deepEqual(compareRuns(broken, report({}), 'completed', null).map((t) => t.kind), ['recovered']);
  // the page with the finding was not inspected this time: not a recovery, and less coverage is reported
  const thin = report({ visited: ['https://a.test/'], pages: { discovered: 3, inspected: 1, signedIn: 0 }, counts: { verified: 1, failed: 0, notVerified: 1, total: 2 }, requirements: [{ id: 'R1', statement: 'Pages load', importance: 'critical', status: 'FAIL', reason: '' }, { id: 'R2', statement: 'Booking works', importance: 'critical', status: 'NOT_TESTED' as never, reason: '' }], coverage: [{ key: 'website', area: 'Website quality', state: 'pending', label: 'Not yet verified', note: '' }] });
  const t = compareRuns(broken, thin, 'partial', null);
  assert.deepEqual(t.map((x) => x.kind), ['not_verifiable', 'reduced_coverage']); assert.match(t[1]!.text.en, /not counted as fixed/);
  assert.match(t[0]!.text.en, /Script error \(https:\/\/a\.test\/services, not inspected this time\)/, 'the open finding is named, not dropped');
  const acc = compareRuns(report({ signIns: [{ role: 'Patient', outcome: 'signed_in' }] as never }), report({ signIns: [{ role: 'Patient', outcome: 'invalid_credentials' }] as never, planDigest: 'd2', softwareVersion: '1.1' }), 'completed', null);
  assert.deepEqual(acc.map((x) => x.kind), ['missing_access', 'changed_requirements', 'changed_environment']);
});

// ── the real loop ──
const dir = mkdtempSync(join(tmpdir(), 'tv-mon-'));
let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>, fx: { origin: string; close(): Promise<void> }, port = 0;
before(async () => {
  fx = await startFixture({ version: 2 }); port = Number(new URL(fx.origin).port);
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true });
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
const due = (pid: string) => db.prepare(`UPDATE schedules SET next_run_at = ? WHERE project_id = ?`).run(new Date().toISOString(), pid);

test('monitoring loop: plan gate, baseline, regression and recovery mailed once each, permission expiry pauses, turn off', async () => {
  const mailer = memoryMailer(); const cfg = { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, mailer };
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Buyer', email: 'buyer@example.test', password: 'correct horse battery', terms: '1' });
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'monitor' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, new Date().toISOString());
  // not part of the free plan
  const off = await c.get(`/p/${pid}/monitoring`); assert.match(off.body, /not on sale yet/); assert.doesNotMatch(off.body, /Turn on monitoring/);
  assert.equal((await c.post(`/p/${pid}/monitoring`, { op: 'save', cadence: 'weekly', weekday: '1', hour: '3', tz: 'Asia/Ulaanbaatar' })).status, 402);
  const orgId = (db.prepare("SELECT m.org_id FROM users u JOIN memberships m ON m.user_id = u.id WHERE u.email = 'buyer@example.test'").get() as { org_id: string }).org_id;
  grantPilot(db, orgId, 'monitoring', 'founder', { months: 1 });
  const on = await c.get(`/p/${pid}/monitoring`); assert.match(on.body, /Turn on monitoring/); assert.match(on.body, /<option value="daily" disabled>Every day \(not in this plan/, '4 runs a month: daily shown but disabled');
  assert.equal((await c.post(`/p/${pid}/monitoring`, { op: 'save', cadence: 'daily', weekday: '1', hour: '3', tz: 'Nowhere/Zone' })).status, 400);
  // a cadence the plan does not include is refused with its reason, never silently changed (truth audit D7)
  const daily = await c.post(`/p/${pid}/monitoring`, { op: 'save', cadence: 'daily', weekday: '1', hour: '3', tz: 'Asia/Ulaanbaatar' });
  assert.equal(daily.status, 400); assert.match(daily.body, /Daily monitoring needs a run every day/);
  await c.get(`/p/${pid}/monitoring`);
  assert.equal((await c.post(`/p/${pid}/monitoring`, { op: 'save', cadence: 'weekly', weekday: '1', hour: '3', tz: 'Asia/Ulaanbaatar' })).status, 303);
  const s = db.prepare('SELECT cadence, state, next_run_at FROM schedules WHERE project_id = ?').get(pid) as { cadence: string; state: string; next_run_at: string };
  assert.equal(s.cadence, 'weekly'); assert.equal(s.state, 'active');
  assert.match((await c.get(`/p/${pid}/monitoring`)).body, /Next run.*Monday.*Asia\/Ulaanbaatar/s);
  assert.match((await c.get(`/p/${pid}`)).body, /Manage monitoring/);
  assert.deepEqual((await tickSchedules(db, cfg)).started, [], 'nothing before the time');

  const run = async () => { due(pid); const r = await tickSchedules(db, cfg); assert.equal(r.started.length, 1); await workOnce(db, { dataDir: dir, baseUrl: base }, 'w'); const e = await tickSchedules(db, cfg); assert.deepEqual(e.evaluated, r.started); return JSON.parse((db.prepare('SELECT transitions_json FROM schedule_runs WHERE job_id = ?').get(r.started[0]!) as { transitions_json: string }).transitions_json) as { kind: string; text: { en: string } }[]; };
  // 1. baseline on the fixed version: no mail
  assert.deepEqual((await run()).map((t) => t.kind), ['baseline']); assert.equal(mailer.sent.length, 0);
  assert.ok(Date.parse((db.prepare('SELECT next_run_at FROM schedules WHERE project_id = ?').get(pid) as { next_run_at: string }).next_run_at) > Date.now(), 'next occurrence scheduled');
  // 1b. a run that stopped on Tengvori's side is never a comparison base (incident 2026-12-12: the 09:00 demo baseline)
  const first = (db.prepare('SELECT job_id FROM schedule_runs WHERE project_id = ? ORDER BY due_at LIMIT 1').get(pid) as { job_id: string }).job_id;
  db.prepare('UPDATE jobs SET stop_reason = ? WHERE id = ?').run('the inspection network refused the connection to the site (Tengvori error)', first);
  assert.deepEqual((await run()).map((t) => t.kind), ['baseline'], 'nothing to compare with: a new baseline, not a change');
  assert.equal(mailer.sent.length, 0);
  db.prepare("UPDATE jobs SET stop_reason = 'completed' WHERE id = ?").run(first);
  db.prepare('DELETE FROM schedule_runs WHERE project_id = ? AND job_id <> ?').run(pid, first);   // keep this month's allowance as before
  // 2. the developer ships the old, broken build on the same address: a regression mail, kept in the outbox while the
  // mail provider is down and sent exactly once when it is back
  await fx.close(); fx = await startFixture({ version: 1, port });
  mailer.fail = true;
  const reg = await run();
  assert.ok(reg.some((t) => t.kind === 'new_failure'), JSON.stringify(reg));
  assert.equal(mailer.sent.length, 0, 'the provider refused it');
  mailer.fail = false;
  await tickSchedules(db, cfg); await tickSchedules(db, cfg);
  assert.equal(mailer.sent.length, 1, 'retried from the outbox, once'); assert.match(mailer.sent[0]!.subject, /Monitoring: changes in/); assert.match(mailer.sent[0]!.text, /New failure/);
  // 3. the same broken build again: still failing, nothing new to mail
  await run(); assert.equal(mailer.sent.length, 1, 'no repeated alert');
  // 4. fixed again: a recovery mail
  await fx.close(); fx = await startFixture({ version: 2, port });
  assert.ok((await run()).some((t) => t.kind === 'recovered')); assert.equal(mailer.sent.length, 2); assert.match(mailer.sent[1]!.text, /Recovered/);
  const hist = await c.get(`/p/${pid}/monitoring`); assert.match(hist.body, /New failure/); assert.match(hist.body, /Recovered/); assert.match(hist.body, /Baseline/);

  // 4 runs used this month: the next occurrence is skipped and shown; the schedule stays on (phase 1.6, truth audit D8)
  due(pid); const b = await tickSchedules(db, cfg); assert.deepEqual(b.skipped, [pid]); assert.deepEqual(b.started, []); assert.deepEqual(b.paused, []);
  assert.equal((db.prepare('SELECT state FROM schedules WHERE project_id = ?').get(pid) as { state: string }).state, 'active');
  assert.equal(mailer.sent.length, 2, 'a skipped run is not a pause: no mail');
  assert.match((await c.get(`/p/${pid}/monitoring`)).body, /Skipped runs/);
  db.prepare('DELETE FROM schedule_runs WHERE project_id = ?').run(pid);   // the next period: runs again by itself

  // permission withdrawn: the scheduled run does not start, the buyer is asked to confirm again
  db.prepare('UPDATE scope_grants SET revoked_at = ? WHERE project_id = ?').run(new Date().toISOString(), pid);
  due(pid); const p = await tickSchedules(db, cfg);
  assert.deepEqual(p.started, []); assert.deepEqual(p.paused, [pid]);
  assert.match((await c.get(`/p/${pid}/monitoring`)).body, /Paused\..*permission to check this website expired/s);
  assert.match(mailer.sent.at(-1)!.text, /Confirm it again/);
  // pausing by the buyer sends nothing; turning off removes the schedule at once
  await c.get(`/p/${pid}/monitoring`); assert.equal((await c.post(`/p/${pid}/monitoring`, { op: 'off' })).status, 303);
  assert.equal(db.prepare('SELECT 1 FROM schedules WHERE project_id = ?').get(pid), undefined);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM schedule_runs WHERE project_id = ?').get(pid) as { n: number }).n, 0);
});

test('comparison: a failure under review is neither a new failure nor a recovery (directive 2026-12-14 §2)', () => {
  const rep = (rows: { status: 'PASS' | 'FAIL'; state?: 'confirmed' | 'under_review' }[]): ReportModel => ({ schema: 'tengvori.report/2', project: { name: 'P', release: 'r', example: false }, generatedAt: '', environment: 'staging', scopeOrigins: [], planDigest: 'd', jobId: 'j', browser: 'b',
    decision: { state: 'incomplete', headline: '', detail: '' }, counts: { verified: 0, failed: 0, notVerified: 0, total: rows.length }, coverage: [], findings: [], visited: [], notVisited: [], blocked: [], thirdParty: [], limitations: [],
    requirements: rows.map((r, i) => ({ id: `R${i}`, statement: `req ${i}`, importance: 'important', status: r.status, reason: '', ...(r.state ? { state: r.state } : {}) })) });
  const prev = rep([{ status: 'PASS' }, { status: 'FAIL' }]);
  const cur = rep([{ status: 'FAIL', state: 'under_review' }, { status: 'FAIL', state: 'under_review' }]);
  const t = compareRuns(prev, cur, 'completed', null);
  assert.ok(!t.some((x) => x.kind === 'new_failure'), JSON.stringify(t));
  assert.ok(!t.some((x) => x.kind === 'recovered'));
  assert.match(t.find((x) => x.kind === 'under_review')!.text.en, /req 0; req 1/);
  // once confirmed, the same failure is a new failure (R0 passed before)
  const confirmed = rep([{ status: 'FAIL', state: 'confirmed' }, { status: 'FAIL' }]);
  assert.match(compareRuns(prev, confirmed, 'completed', null).find((x) => x.kind === 'new_failure')!.text.en, /req 0/);
});

test('comparison: an open issue never disappears silently; unverifiable stays open, under review stays open (directive 2026-12-14b §4)', () => {
  const rep = (rows: { id: string; status: 'PASS' | 'FAIL' | 'INCONCLUSIVE'; state?: 'confirmed' | 'under_review' }[]): ReportModel => ({ schema: 'tengvori.report/2', project: { name: 'P', release: 'r', example: false }, generatedAt: '', environment: 'staging', scopeOrigins: [], planDigest: 'd', jobId: 'j', browser: 'b',
    decision: { state: 'incomplete', headline: '', detail: '' }, counts: { verified: 0, failed: 0, notVerified: 0, total: rows.length }, coverage: [], findings: [], visited: [], notVisited: [], blocked: [], thirdParty: [], limitations: [],
    requirements: rows.map((r) => ({ id: r.id, statement: `req ${r.id}`, importance: 'important', status: r.status, reason: '', ...(r.state ? { state: r.state } : {}) })) });
  const prev = rep([{ id: 'A', status: 'FAIL' }, { id: 'B', status: 'FAIL', state: 'under_review' }, { id: 'C', status: 'FAIL' }]);
  const cur = rep([{ id: 'A', status: 'INCONCLUSIVE' }, { id: 'B', status: 'PASS' }]);
  const t = compareRuns(prev, cur, 'completed', null);
  assert.ok(!t.some((x) => x.kind === 'recovered'), 'nothing is counted as fixed');
  assert.match(t.find((x) => x.kind === 'not_verifiable')!.text.en, /could not be checked again \(still open, not counted as fixed\): req A; req C \(no longer in the approved checks\)/);
  assert.match(t.find((x) => x.kind === 'under_review')!.text.en, /stays open until a reviewer decides, although this run did not fail it: req B/);
  assert.ok(MEANINGFUL.includes('not_verifiable'));
});

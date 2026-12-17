// Buyer journey through the real HTTP app and worker against the synthetic booking app (loopback only in tests).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { totpAt } from '../auth.js';
import { openDb, setSetting, type Db } from '../db.js';
import { createApp, checkTarget } from '../app.js';
import { purgeRetention } from '../retention.js';
import { workOnce } from '../worker.js';
import { remoteOnce } from '@tengvori/worker';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-ctl-'));
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> };
before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, workerToken: 'w'.repeat(43) });
  // the synthetic fixture is an approved target (shared-host gate); the gate itself is tested below
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'synthetic', ?)").run(fx.origin, new Date().toISOString());
});
let app: ReturnType<typeof createApp>;
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = ''; last = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); if (/Max-Age=0/.test(sc)) this.jar.delete(p!.slice(0, i)); else this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = r.headers.get('content-type')?.includes('image') ? '' : await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; this.last = b; return { status: r.status, body: b, location: r.headers.get('location'), type: r.headers.get('content-type') }; }
  async post(path: string, f: Record<string, string>, csrf: string | null = this.csrf) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...(csrf !== null ? { _csrf: csrf } : {}), ...f }), redirect: 'manual' }); this.keep(r); const b = await r.text(); return { status: r.status, body: b, location: r.headers.get('location') }; }
}
async function signup(email: string) { const c = new Client(); await c.get('/signup'); const r = await c.post('/signup', { name: 'Buyer One', email, password: 'correct horse battery', terms: '1' }); assert.equal(r.status, 303, r.body.slice(0, 200)); await c.get('/'); return c; }

test('buyer journey: add software → permission → review → inspection → report → evidence → retest', async () => {
  const c = await signup('buyer@example.test');
  assert.match((await c.get('/')).body, /Add the software you want to check\./);
  await c.get('/new');
  const r = await c.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Clinic booking site' });
  assert.match(r.location!, /^\/p\/[\w-]{16}\/permission$/);
  const pid = r.location!.split('/')[2]!;
  await c.get(`/p/${pid}/review`).then((x) => assert.equal(x.location, `/p/${pid}/permission`, 'no plan before permission'));
  await c.get(`/p/${pid}/permission`);
  assert.equal((await c.post(`/p/${pid}/permission`, { owner: '1' })).status, 400, 'both statements required');
  await c.get(`/p/${pid}/permission`);
  assert.equal((await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' })).status, 303);
  const review = await c.get(`/p/${pid}/review`);
  assert.match(review.body, /Review what we’ll check\./); assert.match(review.body, /No sign-in, no forms submitted/);
  const st = await c.post(`/p/${pid}/start`, {});
  const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  assert.match((await c.get(`/p/${pid}/i/${jid}`)).body, /Inspection in progress/);
  assert.equal(await workOnce(db, { dataDir: dir, baseUrl: base }, 'w1'), true);
  const done = await c.get(`/p/${pid}/i/${jid}`);
  assert.match(done.body, /Your inspection report/); assert.match(done.body, /Website preview — not a software acceptance inspection/); assert.doesNotMatch(done.body, /Action required before acceptance/, 'generic checks never block acceptance');
  assert.match(done.body, /Page \/team does not load/);
  // run 4 Design B: the report is a workspace screen; the self-contained document is the printable version
  const app2 = await c.get(`/p/${pid}/i/${jid}/report`);
  assert.match(app2.body, /data-report/); assert.match(app2.body, /Software acceptance report/); assert.match(app2.body, /Page \/team does not load/); assert.doesNotMatch(app2.body, /<style>/);
  const full = await c.get(`/p/${pid}/i/${jid}/report/print`);
  assert.match(full.body, /Software acceptance report/); assert.match(full.body, /href="\/static\/report.css\?v=[0-9a-f]{10}"/); assert.doesNotMatch(full.body, /<style>/);
  // evidence opens in the viewer; the image itself is served from the viewer page
  const viewer = full.body.match(/href="(\/p\/[^"]+\/ev\/\d+)"/)![1]!;
  const img = (await c.get(viewer)).body.match(/src="(\/p\/[^"]+\/e\/[^"]+\.png)"/)![1]!;
  const ev = await c.get(img); assert.equal(ev.status, 200); assert.equal(ev.type, 'image/png');
  assert.equal((await c.get(img.replace(/E\d+-/, '../../x'))).status, 404);
  await c.get(`/p/${pid}/i/${jid}`);
  const rt = await c.post(`/p/${pid}/i/${jid}/retest`, {});
  const jid2 = rt.location!.match(/\/i\/([\w-]{16})/)![1]!;
  await workOnce(db, { dataDir: dir, baseUrl: base }, 'w1');
  assert.match((await c.get(`/p/${pid}`)).body, /Retest/);
  assert.equal((db.prepare('SELECT state FROM jobs WHERE id = ?').get(jid2) as { state: string }).state, 'completed');
  assert.equal((db.prepare('SELECT COUNT(*) n FROM plans WHERE project_id = ?').get(pid) as { n: number }).n, 1, 'retest reuses the approved plan');
});

test('tenant isolation, CSRF and stop', async () => {
  const a = await signup('alice@example.test');
  await a.get('/new'); const r = await a.post('/new', { url: fx.origin + '/', purpose: 'fix' }); const pid = r.location!.split('/')[2]!;
  const b = await signup('bob@example.test');
  for (const p of [`/p/${pid}`, `/p/${pid}/review`, `/p/${pid}/permission`]) assert.equal((await b.get(p)).status, 404, p);
  await b.get('/');
  assert.equal((await b.post(`/p/${pid}/permission`, { owner: '1', scope: '1' })).status, 404);
  await a.get(`/p/${pid}/permission`);
  assert.equal((await a.post(`/p/${pid}/permission`, { owner: '1', scope: '1' }, 'wrong-token')).status, 403);
  assert.equal((await a.post(`/p/${pid}/permission`, { owner: '1', scope: '1' }, null)).status, 403);
  await a.get(`/p/${pid}/permission`); await a.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await a.get(`/p/${pid}/review`); const st = await a.post(`/p/${pid}/start`, {});
  const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  await a.get(`/p/${pid}/i/${jid}`); await a.post(`/p/${pid}/i/${jid}/stop`, {});
  assert.equal((db.prepare('SELECT state FROM jobs WHERE id = ?').get(jid) as { state: string }).state, 'cancelled', 'stopped before a worker took it');
  assert.equal(await workOnce(db, { dataDir: dir, baseUrl: base }, 'w2'), false, 'nothing left to run');
});

test('targets: private, loopback, credentialed and non-http addresses are refused outside tests', async () => {
  for (const u of ['http://127.0.0.1:8080/', 'http://localhost/', 'http://10.0.0.1/', 'http://192.168.1.10/', 'http://169.254.169.254/', 'ftp://example.com/', 'https://user:pw@example.com/', 'http://printer.local/'])
    assert.equal(typeof await checkTarget(u, false), 'string', u);
  const ok = await checkTarget('93.184.215.14', false);
  assert.equal(typeof ok, 'object');
});

test('remote worker: works only through the internal API with its token; cannot touch other jobs', async () => {
  const c = await signup('remote@example.test');
  await c.get('/new'); const r = await c.post('/new', { url: fx.origin + '/', purpose: 'accept' }); const pid = r.location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, {}); const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  const bad = await fetch(base + '/internal/worker/lease', { method: 'POST', headers: { authorization: 'Bearer nope', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(bad.status, 401);
  const other = await fetch(base + '/internal/worker/heartbeat', { method: 'POST', headers: { authorization: 'Bearer ' + 'w'.repeat(43), 'x-worker-id': 'intruder', 'content-type': 'application/json' }, body: JSON.stringify({ jobId: jid }) });
  assert.equal(other.status, 409, 'a worker cannot act on a job it did not lease');
  assert.equal(await remoteOnce({ control: base, token: 'w'.repeat(43), workerId: 'remote-1' }), true);
  const done = await c.get(`/p/${pid}/i/${jid}`);
  assert.match(done.body, /Your inspection report/);
  const viewer = (await c.get(`/p/${pid}/i/${jid}/report`)).body.match(/href="(\/p\/[^"]+\/ev\/\d+)"/)![1]!;
  const img = (await c.get(viewer)).body.match(/src="(\/p\/[^"]+\.png)"/)![1]!;
  assert.equal((await c.get(img)).status, 200, 'evidence uploaded by the remote worker is served to the owner');
  // after the retention period: the report stays and says the evidence is gone; the viewer explains; no broken image
  purgeRetention(db, { dataDir: dir }, Date.now() + 400 * 864e5);
  const after = (await c.get(`/p/${pid}/i/${jid}/report`)).body;
  assert.match(after, /was removed on \d{4}-\d{2}-\d{2}, at the end of its retention period/);
  assert.match((await c.get(viewer)).body, /no longer kept/);
  assert.doesNotMatch((await c.get(viewer)).body, /<img id="vimg"/, 'no image element pointing at a removed file');
  assert.equal((await c.get(img)).status, 404);
});

test('bounded capture (C24): with the allowance full, screenshots from the remote worker are not stored; the report and viewer say so', async () => {
  const c = await signup('capture@example.test');
  db.prepare("DELETE FROM login_failures WHERE key LIKE 'signup:%'").run();   // the tests share one address: keep the later signups within its limit
  await c.get('/new'); const r = await c.post('/new', { url: fx.origin + '/', purpose: 'accept' }); const pid = r.location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, {}); const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  setSetting(db, 'evidence_capture_cap', '1', 'founder');   // provisional policy, off by default
  db.prepare('UPDATE jobs SET evidence_bytes = ? WHERE id = ?').run(25 * 1024 * 1024 - 1, jid);   // one byte left of the free 25 MB
  assert.equal(await remoteOnce({ control: base, token: 'w'.repeat(43), workerId: 'remote-c' }), true);
  const j = db.prepare('SELECT state, evidence_bytes b, evidence_omitted o, evidence_json FROM jobs WHERE id = ?').get(jid) as { state: string; b: number; o: number; evidence_json: string };
  assert.equal(j.state, 'completed', 'the inspection completes: verdicts do not depend on stored images');
  assert.equal(j.b, 25 * 1024 * 1024 - 1, 'nothing over the allowance was stored'); assert.ok(j.o > 0);
  assert.ok((JSON.parse(j.evidence_json) as { omitted?: boolean }[]).every((e) => e.omitted));
  const rep = (await c.get(`/p/${pid}/i/${jid}/report`)).body;
  assert.ok(rep.includes(`${j.o} screenshot(s) were not kept: this inspection reached its plan`), 'the count and the reason, at the top of the report');
  const viewer = rep.match(/href="(\/p\/[^"]+\/ev\/\d+)"/)![1]!;
  const v = (await c.get(viewer)).body;
  assert.match(v, /was not kept: the inspection had reached its plan’s evidence storage allowance/); assert.doesNotMatch(v, /<img id="vimg"/);
  setSetting(db, 'evidence_capture_cap', '0', 'founder');
});

test('shared-host gate: unapproved websites wait for a platform admin; emergency stop; job-scoped worker tokens', async () => {
  const fx2 = await startFixture({ version: 2 });
  try {
    const c = await signup('gate@example.test');
    await c.get('/new'); const r = await c.post('/new', { url: fx2.origin + '/', purpose: 'accept' }); const pid = r.location!.split('/')[2]!;
    await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
    assert.match((await c.get(`/p/${pid}`)).body, /Waiting for approval/);
    assert.match((await c.get(`/p/${pid}/review`)).body, /waiting for approval/);
    assert.equal((await c.post(`/p/${pid}/start`, {})).status, 403, 'cannot start before approval');
    assert.equal((await c.get('/admin')).status, 404, 'admin pages are hidden from ordinary users');
    const uid = (db.prepare('SELECT id FROM users WHERE email = ?').get('gate@example.test') as { id: string }).id;
    db.prepare('INSERT INTO platform_admins (user_id, granted_at) VALUES (?, ?)').run(uid, new Date().toISOString());
    // platform admin needs two-step verification and a fresh step-up (product-experience §2)
    assert.equal((await c.get('/admin')).location, '/account?tab=security&m=admin_mfa', 'no admin area without two-step verification');
    const enrol = await c.get('/account?tab=security&enrol=1');
    const secret = enrol.body.match(/name="secret" value="([A-Z2-7]{32})"/)![1]!;
    const step = Math.floor(Date.now() / 30_000);
    assert.equal((await c.post('/account/mfa/enable', { secret, code: totpAt(secret, step) })).status, 303);
    assert.match((await c.get('/admin')).location ?? '', /^\/admin\/stepup\?next=%2Fadmin$/, 'a step-up is required');
    await c.get('/admin/stepup');
    assert.equal((await c.post('/admin/stepup', { code: totpAt(secret, step), next: '/admin' })).status, 400, 'a used code cannot be replayed');
    assert.equal((await c.post('/admin/stepup', { code: totpAt(secret, step + 1), next: '/admin' })).location, '/admin');
    const adm = await c.get('/admin?s=security'); assert.equal(adm.status, 200); assert.ok(adm.body.includes(fx2.origin), 'pending origin listed');
    for (const s of ['', '?s=commerce', '?s=ai', '?s=jobs', '?s=audit']) assert.equal((await c.get('/admin' + s)).status, 200, 'admin section ' + s);
    assert.match((await c.get('/admin?s=audit')).body, /admin.stepup/, 'the step-up is in the audit log');
    // AI-assisted pilot: a draft report waits for a person (per-item review is tested in review.test.ts)
    const done = db.prepare('SELECT id FROM jobs WHERE report_json IS NOT NULL ORDER BY finished_at LIMIT 1').get() as { id: string };
    db.prepare(`UPDATE jobs SET review_state = 'pending' WHERE id = ?`).run(done.id);
    assert.ok((await c.get('/admin?s=jobs')).body.includes(`/review/${done.id}`), 'listed for review');
    assert.equal((await c.post(`/admin/reviews/${done.id}`, {})).status, 404, 'no whole-report acknowledgement');
    assert.equal((await c.post('/admin/targets/approve', { origin: fx2.origin, kind: 'synthetic', note: 'test fixture' })).status, 303);
    await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, {}); assert.equal(st.status, 303, 'starts after approval');
    const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
    // emergency stop: nothing is leased while paused
    await c.get('/admin'); await c.post('/admin/pause', { paused: '1' });
    const W = { authorization: 'Bearer ' + 'w'.repeat(43), 'x-worker-id': 'gate-w', 'content-type': 'application/json' };
    assert.deepEqual(await (await fetch(base + '/internal/worker/lease', { method: 'POST', headers: W, body: '{}' })).json(), { job: null });
    await c.get('/admin'); await c.post('/admin/pause', { paused: '0' });
    const lease = await (await fetch(base + '/internal/worker/lease', { method: 'POST', headers: W, body: '{}' })).json() as { job: { id: string; jobToken: string } };
    assert.equal(lease.job.id, jid);
    const hb = (tok: string) => fetch(base + '/internal/worker/heartbeat', { method: 'POST', headers: { ...W, 'x-job-token': tok }, body: JSON.stringify({ jobId: jid }) });
    assert.equal((await hb('')).status, 409, 'the worker token alone is not enough for a job');
    assert.equal((await hb('x'.repeat(43))).status, 409, 'a wrong job token is refused');
    assert.equal((await hb(lease.job.jobToken)).status, 200);
    await c.get('/admin'); await c.post('/admin/pause', { paused: '1' });
    assert.equal((await (await hb(lease.job.jobToken)).json() as { stop: boolean }).stop, true, 'running jobs are told to stop');
    await c.get('/admin'); await c.post('/admin/pause', { paused: '0' });
    await c.get('/admin'); await c.post('/admin/targets/revoke', { origin: fx2.origin });
    assert.equal((await (await hb(lease.job.jobToken)).json() as { stop: boolean }).stop, true, 'revoking a website stops its running job');
  } finally { await fx2.close(); }
});

// Broker authorisation and lease fencing: the broker admits only a running job with its current job token, and stops
// admitting it on cancellation, emergency stop or lease expiry; an expired lease cannot heartbeat or publish results.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, setSetting, heartbeat, leaseJob, type Db } from '../db.js';
import { createApp } from '../app.js';
import { Vault } from '../vault.js';
import { brokerPolicy } from '../internal.js';
import { sha256 } from '../auth.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-fence-'));
let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>;
const ORIGIN = 'https://example.com';   // resolvable public name; no request is made to it
before(async () => {
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, vault: Vault.random(), workerToken: 'w-token', brokerToken: 'b-token' });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'pilot', ?)").run(ORIGIN, new Date().toISOString());
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}

test('broker policy follows the job; fencing stops an expired lease', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'B', email: 'fence@example.test', password: 'correct horse battery', terms: '1' });
  await c.get('/new'); const pid = (await c.post('/new', { url: ORIGIN + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await c.get(`/p/${pid}/review`); await c.post(`/p/${pid}/start`, {});
  const j = leaseJob(db, 'w1')!; db.prepare('UPDATE jobs SET job_token_hash = ? WHERE id = ?').run(sha256('tok'), j.id);
  const cfg = { dataDir: dir, baseUrl: base, brokerToken: 'b-token' };
  const p = brokerPolicy(db, cfg, j.id, 'tok')!;
  assert.deepEqual(p.origins, [ORIGIN]); assert.equal(p.publicAssets, true); assert.ok(p.until > Date.now());
  assert.equal(brokerPolicy(db, cfg, j.id, 'other'), null, 'wrong job token');
  // over HTTP with the broker token only
  const call = (tok: string) => fetch(`${base}/internal/broker/authorize`, { method: 'POST', headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify({ jobId: j.id, jobToken: 'tok' }) });
  assert.equal((await call('w-token')).status, 401, 'the worker token is not a broker token');
  assert.ok(((await (await call('b-token')).json()) as { policy: unknown }).policy);
  setSetting(db, 'execution_paused', '1', null); assert.equal(brokerPolicy(db, cfg, j.id, 'tok'), null, 'emergency stop'); setSetting(db, 'execution_paused', '0', null);
  db.prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(j.id); assert.equal(brokerPolicy(db, cfg, j.id, 'tok'), null, 'cancelled'); db.prepare('UPDATE jobs SET cancel_requested = 0 WHERE id = ?').run(j.id);
  // lease expires: no broker access, no heartbeat, no publishing
  db.prepare('UPDATE jobs SET lease_until = ? WHERE id = ?').run(Date.now() - 1000, j.id);
  assert.equal(brokerPolicy(db, cfg, j.id, 'tok'), null, 'expired lease');
  assert.equal(heartbeat(db, j.id, 'w1'), false, 'an expired lease cannot be renewed');
  const fin = await fetch(`${base}/internal/worker/finish`, { method: 'POST', headers: { authorization: 'Bearer w-token', 'x-worker-id': 'w1', 'x-job-token': 'tok' }, body: JSON.stringify({ jobId: j.id, observations: {} }) });
  assert.equal(fin.status, 409, 'an expired lease cannot publish results');
});

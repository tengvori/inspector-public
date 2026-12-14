// Phase 2: AI processing consent, enforced server-side at the gateway. A counting fake provider records every request
// and its payload. With consent, credentials and source secrets never leave; with AI off, consent missing or withdrawn,
// nothing leaves at all: uploads, page views, AI planning, queued AI-assisted inspections and retries.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiGateway, BudgetExceeded, MockProvider } from '@tengvori/ai';
import { openDb, setSetting, now, type Db } from '../db.js';
import { createApp, startJob } from '../app.js';
import { workOnce } from '../worker.js';
import { SqliteUsageStore, aiRuntime, setAiFeatures } from '../aiops.js';
import { grantPilot } from '../billing.js';
import { Vault } from '../vault.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const SECRET_PW = 'Synthetic-Secret-PW-9', SECRET_KEY = 'sk-test-SECRET-123';
const mock = new MockProvider((req) => (/"excerpt":"\.\.\."/.test(req.system) ? JSON.stringify({ requirements: [{ excerpt: 'Patients must be able to book an appointment online.', interpretation: 'Book online', importance: 'critical', method: 'browser', access: 'public', acceptance: [] }] }) : '{}'));
const dir = mkdtempSync(join(tmpdir(), 'tv-p2-ai-')); const vault = Vault.random();
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>; const cfgW = () => ({ dataDir: dir, baseUrl: base, vault, ai: aiRuntime(db, mock) });
before(async () => {
  fx = await startFixture({ version: 1 }); db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault, ai: aiRuntime(db, mock) });
  setSetting(db, 'ai_enabled', '1', 'test'); setAiFeatures(db, 'test', { extract: true, plan: true, explain: true, adaptive: true, review: true });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, now());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
  async upload(path: string, text: string, fields: Record<string, string>) { const fd = new FormData(); fd.append('_csrf', this.csrf); for (const [k, v] of Object.entries(fields)) fd.append(k, v); fd.append('file', new Blob([text]), 'sow.md'); const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck() }, body: fd, redirect: 'manual' }); this.keep(r); return { status: r.status, location: r.headers.get('location') }; }
}
const SOW = '# SOW\n- Patients must be able to book an appointment online.\n';
const settle = async (did: string) => { for (let i = 0; i < 40 && (db.prepare('SELECT state FROM documents WHERE id = ?').get(did) as { state: string }).state !== 'ready'; i++) await new Promise((r) => setTimeout(r, 50)); };

test('with consent: AI is used, and test passwords, API keys and source secrets never appear in what is sent', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'B', email: 'ai2@example.test', password: 'correct horse battery', terms: '1' });
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), 'ai2@example.test');
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  const org = (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id;
  grantPilot(db, org, 'contract', 'founder', { credits: 5 });
  await c.get(`/p/${pid}/access`); await c.post(`/p/${pid}/access/add`, { env: 'staging', version: '1', att_dedicated: '1', att_data: '1', att_allowed: '1', role_1: 'Patient', login_1: '/login', user_1: 'patient@example.test', pass_1: SECRET_PW, allow_1: '', deny_1: '' });
  await c.get(`/p/${pid}/api`); await c.post(`/p/${pid}/api/credential`, { header: 'Authorization', value: `Bearer ${SECRET_KEY}` });
  await c.get('/account?tab=ai'); assert.equal((await c.post('/account/ai', { on: '1' })).status, 303);
  await c.get(`/p/${pid}/requirements`); const up = await c.upload(`/p/${pid}/requirements/upload`, SOW, { ai: '1' });
  await settle(up.location!.split('/')[4]!);
  assert.ok(mock.calls.length >= 1, 'AI was used with consent');
  const sent = JSON.stringify(mock.calls);
  for (const secret of [SECRET_PW, SECRET_KEY, 'patient@example.test']) assert.ok(!sent.includes(secret), `${secret} never leaves`);
  (globalThis as { __p2 ?: unknown }).__p2 = { c, pid, org };
});

test('withdrawn consent: zero requests from uploads, page views, AI planning, queued AI-assisted inspections and retries', async () => {
  const { c, pid, org } = (globalThis as { __p2?: { c: Client; pid: string; org: string } }).__p2!;
  // an AI-assisted inspection is queued while consent still exists
  const g = JSON.parse((db.prepare('SELECT grant_json FROM scope_grants WHERE project_id = ? ORDER BY created_at DESC, version DESC LIMIT 1').get(pid) as { grant_json: string }).grant_json);
  const queued = startJob(db, { id: pid, org_id: org, origin: fx.origin }, g, (db.prepare('SELECT id FROM users WHERE email = ?').get('ai2@example.test') as { id: string }).id, null, [], { access: [], requirements: [] }, { mode: 'agent' });
  await c.get('/account?tab=ai'); assert.equal((await c.post('/account/ai', { on: '0' })).status, 303, 'consent withdrawn');
  const n0 = mock.calls.length;
  await c.get(`/p/${pid}/requirements`); const up = await c.upload(`/p/${pid}/requirements/upload`, SOW, { ai: '1' }); await settle(up.location!.split('/')[4]!);
  for (const path of [`/p/${pid}`, `/p/${pid}/requirements`, `/p/${pid}/review`, `/p/${pid}/run`, `/p/${pid}/coverage`, `/p/${pid}/checks`, `/p/${pid}/api`, '/account?tab=ai', '/usage']) assert.ok((await c.get(path)).status < 500, path);
  await c.get(`/p/${pid}/review`); assert.equal((await c.post(`/p/${pid}/ai-plan`, {})).status, 409);
  await c.get(`/p/${pid}/review`); assert.equal((await c.post(`/p/${pid}/clarify`, {})).status, 409);
  await workOnce(db, cfgW(), 'w');
  const j = db.prepare('SELECT state, stop_reason FROM jobs WHERE id = ?').get(queued) as { state: string; stop_reason: string };
  assert.equal(j.state, 'failed'); assert.match(j.stop_reason, /not allowed AI processing/, 'the queued AI-assisted inspection stops with the reason');
  // a request that reaches the gateway anyway (a retry, a job already running) is refused before the provider
  await assert.rejects(() => aiRuntime(db, mock)!.gateway.call({ orgId: org, jobId: null, purpose: 'explain_findings', model: 'claude-haiku-5-5', system: 's', user: 'u', maxTokens: 10 }), (e: unknown) => e instanceof BudgetExceeded && e.scope === 'consent');
  assert.equal(mock.calls.length, n0, 'not one request after the withdrawal');
});

test('AI switched off platform-wide: zero requests even with consent; a provider that fails is retried only while allowed', async () => {
  const { c, pid, org } = (globalThis as { __p2?: { c: Client; pid: string; org: string } }).__p2!;
  await c.get('/account?tab=ai'); await c.post('/account/ai', { on: '1' });
  setSetting(db, 'ai_enabled', '0', 'test');
  const n0 = mock.calls.length;
  await c.get(`/p/${pid}/requirements`); const up = await c.upload(`/p/${pid}/requirements/upload`, SOW, { ai: '1' }); await settle(up.location!.split('/')[4]!);
  assert.equal(mock.calls.length, n0);
  // retries pass the gate on every attempt: consent withdrawn between attempts stops the next one
  setSetting(db, 'ai_enabled', '1', 'test');
  let attempts = 0;
  const flaky = new MockProvider(() => { attempts++; db.prepare('UPDATE org_settings SET ai_consent_at = NULL WHERE org_id = ?').run(org); throw Object.assign(new Error('overloaded'), { status: 529, retryable: true }); });
  const gw = new AiGateway(flaky, new SqliteUsageStore(db), 2, async () => {});
  await assert.rejects(() => gw.call({ orgId: org, jobId: null, purpose: 'explain_findings', model: 'claude-haiku-5-5', system: 's', user: 'u', maxTokens: 10 }));
  assert.equal(attempts, 1, 'the retry after consent was withdrawn never reached the provider');
});

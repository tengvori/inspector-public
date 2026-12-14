// AI plan in the app with a scripted model (plumbing, not an AI result): the first inspection stores what it saw;
// the AI proposes checks for an approved requirement; a proposal outside the scope is refused; the buyer approves;
// the next inspection runs the approved check and the requirement is decided by the verifier.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockProvider } from '@tengvori/ai';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { Vault } from '../vault.js';
import { aiRuntime, saveAiSettings, setAiFeatures } from '../aiops.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-aiplan-'));
const vault = Vault.random();
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>;
const mock = new MockProvider((req) => {
  if (/study a website/.test(req.system)) return JSON.stringify({ domain: 'dental clinic', summary: 'A clinic site with services, prices and booking', actors: ['patient'], entities: ['appointment'], journeys: [], invariants: [], questions: ['Can patients cancel online?'], confidence: 'medium' });
  if (/write browser test cases/.test(req.system)) return JSON.stringify({ cases: [
    { id: 'C1', requirementIds: ['REQ-PRICES'], title: 'Pricing page opens', steps: [{ op: 'navigate', path: '/pricing' }], assertions: [{ kind: 'httpOk' }, { kind: 'textPresent', text: 'Price' }] },
    { id: 'C2', requirementIds: ['REQ-PRICES'], title: 'leave the site', steps: [{ op: 'navigate', path: 'https://collector.example.net/' }], assertions: [{ kind: 'httpOk' }] },
  ] });
  return '{}';
});
before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault, ai: aiRuntime(db, mock) });
  saveAiSettings(db, 'admin', true, '1.00', '0.50'); setAiFeatures(db, 'admin', { plan: true, explain: true });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'synthetic', ?)").run(fx.origin, new Date().toISOString());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string> | URLSearchParams) { const body = f instanceof URLSearchParams ? (f.set('_csrf', this.csrf), f) : new URLSearchParams({ _csrf: this.csrf, ...f }); const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}

test('AI plan: propose from what the last inspection saw, refuse out-of-scope steps, approve, run, decide', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Buyer', email: 'plan@example.test', password: 'correct horse battery', terms: '1' });
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await c.get(`/p/${pid}/review`); await c.post(`/p/${pid}/start`, {});
  await workOnce(db, { dataDir: dir, baseUrl: base }, 'w');
  assert.ok((db.prepare('SELECT inventory_json FROM jobs WHERE project_id = ?').get(pid) as { inventory_json: string | null }).inventory_json, 'the inspection stored what it saw');
  // an approved requirement from a document, and workspace AI consent
  const org = (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id;
  db.prepare('INSERT INTO requirement_sets (id, org_id, project_id, version, requirements_enc, count, approved_by, approved_at) VALUES (?, ?, ?, 1, ?, 1, NULL, ?)').run('rs1', org, pid,
    vault.sealJson([{ id: 'REQ-PRICES', statement: 'Visitors can open a page with the prices.', excerpt: 'prices', importance: 'important', method: 'browser', access: 'public', acceptance: [], extractor: 'rule', source: { documentId: 'd1', document: 'sow.pdf', page: 1 } }]), new Date().toISOString());
  await c.get('/account'); await c.post('/account/ai', { on: '1' });
  let rv = await c.get(`/p/${pid}/review`); assert.match(rv.body, /Propose checks with AI/);
  assert.equal((await c.post(`/p/${pid}/ai-plan`, {})).status, 303);
  rv = await c.get(`/p/${pid}/review`);
  assert.match(rv.body, /Pricing page opens/); assert.doesNotMatch(rv.body, /leave the site/);
  assert.match(rv.body, /1 proposal\(s\) were refused by the safety policy/);
  assert.match(rv.body, /Some requirements need more information/);
  const ap = new URLSearchParams(); ap.append('case', 'AI1');
  assert.equal((await c.post(`/p/${pid}/ai-plan/approve`, ap)).status, 303);
  await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, {}); const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  await workOnce(db, { dataDir: dir, baseUrl: base }, 'w');
  const plan = JSON.parse((db.prepare('SELECT pl.plan_json FROM jobs j JOIN plans pl ON pl.id = j.plan_id WHERE j.id = ?').get(jid) as { plan_json: string }).plan_json);
  assert.equal(plan.cases.length, 1);
  const rep = JSON.parse((db.prepare('SELECT report_json FROM jobs WHERE id = ?').get(jid) as { report_json: string }).report_json) as { requirements: { id: string; status: string }[] };
  assert.equal(rep.requirements.find((r) => r.id === 'REQ-PRICES')!.status, 'PASS');
  assert.ok(!mock.calls.some((x) => /correct horse battery/.test(x.user)), 'no account secret in prompts');
});

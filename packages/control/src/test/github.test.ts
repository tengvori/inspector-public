// GitHub source review through the real app with a fake GitHub: install link with a signed state, callback, choosing
// repositories (only those granted), pinning to a commit, a job-scoped read-only token, and the review in the report.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createHash, createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { Vault } from '../vault.js';
import type { GitHubApp } from '../github.js';
import { MockProvider } from '@tengvori/ai';
import { aiRuntime, saveAiSettings, setAiFeatures } from '../aiops.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SHA = 'c'.repeat(40), TOKEN = 'ghs_' + 'Z'.repeat(36);
const FILES: Record<string, string> = { 'package.json': '{"name":"x","dependencies":{"a":"1"}}', 'package-lock.json': '{}', 'config/prod.json': '{"stripe":"sk_live_ABCDEFGHIJKLMNOPQRST"}', 'README.md': '# x', 'src/a.test.js': 'test()' };
const bsha = (p: string) => createHash('sha1').update(p).digest('hex');
const dir = mkdtempSync(join(tmpdir(), 'tv-gh-'));
const mock = new MockProvider((req) => JSON.stringify({ explanations: [...req.user.matchAll(/\\"id\\":\\"([\w-]+)\\"|"id":"([\w-]+)"/g)].map((m) => ({ id: m[1] ?? m[2], plain: 'PLAIN NOTE for the buyer', developerAction: 'Please rotate it.' })) }));
let gh: Server, ghBase = '', db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>, github: GitHubApp;
const tokenRequests: { repository_ids?: number[]; permissions?: Record<string, string> }[] = [];

before(async () => {
  gh = createServer((q, s) => { let body = ''; q.on('data', (d) => (body += d)).on('end', () => {
    const u = new URL(q.url!, 'http://x'); const json = (o: unknown) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
    const auth = String(q.headers.authorization ?? '').slice(7);
    if (q.method === 'POST' && u.pathname === '/app/installations/42/access_tokens') {
      const [hd, pl, sig] = auth.split('.');
      if (!createVerify('RSA-SHA256').update(`${hd}.${pl}`).verify(publicKey, Buffer.from(sig!, 'base64url'))) { s.writeHead(401); return s.end('{}'); }
      tokenRequests.push(JSON.parse(body || '{}')); return json({ token: TOKEN, expires_at: new Date(Date.now() + 3600e3).toISOString() });
    }
    if (q.method === 'POST' && u.pathname === '/login/oauth/access_token') { const b = JSON.parse(body); return json(b.code === 'good' && b.client_secret === 'csec' ? { access_token: 'gho_user' } : { error: 'bad_verification_code' }); }
    if (u.pathname === '/user/installations') return auth === 'gho_user' ? json({ installations: [{ id: 42 }] }) : (s.writeHead(401), s.end('{}'));
    if (auth !== TOKEN) { s.writeHead(401); return s.end('{}'); }
    if (u.pathname === '/installation/repositories') return json({ repositories: [{ id: 7, name: 'clinic', full_name: 'acme/clinic', owner: { login: 'acme' }, default_branch: 'main', private: true }, { id: 8, name: 'other', full_name: 'acme/other', owner: { login: 'acme' }, default_branch: 'main', private: true }] });
    if (u.pathname === '/repos/acme/clinic/commits/main') return json({ sha: SHA });
    if (u.pathname === `/repos/acme/clinic/git/trees/${SHA}`) return json({ truncated: false, tree: Object.entries(FILES).map(([path, c]) => ({ path, type: 'blob', size: c.length, sha: bsha(path) })) });
    const m = u.pathname.match(/blobs\/([0-9a-f]{40})$/); const f = m && Object.entries(FILES).find(([p]) => bsha(p) === m[1]);
    if (f) return json({ content: Buffer.from(f[1]).toString('base64'), encoding: 'base64', size: f[1].length });
    s.writeHead(404); s.end('{}');
  }); });
  await new Promise<void>((r) => gh.listen(0, '127.0.0.1', () => r()));
  const ga = gh.address(); ghBase = `http://127.0.0.1:${typeof ga === 'object' && ga ? ga.port : 0}`;
  github = { appId: '123', slug: 'tengvori-test', clientId: 'cid', clientSecret: 'csec', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), apiBase: ghBase, webBase: ghBase };
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault: Vault.random(), github, ai: aiRuntime(db, mock) });
  saveAiSettings(db, 'admin', true, '1.00', '0.50'); setAiFeatures(db, 'admin', { explain: true });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'synthetic', ?)").run(fx.origin, new Date().toISOString());
});
after(async () => { srv.closeAllConnections(); srv.close(); gh.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}

test('GitHub: install with a signed state, choose a granted repository, pin it, review it with a scoped read-only token', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Dev buyer', email: 'gh@example.test', password: 'correct horse battery', terms: '1' });
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  const page = await c.get(`/p/${pid}/source`);
  const state = decodeURIComponent(page.body.match(/installations\/new\?state=([^"&]+)/)![1]!);
  assert.equal((await c.get(`/github/callback?installation_id=42&setup_action=install&state=${encodeURIComponent(state.slice(0, -1) + (state.endsWith('x') ? 'y' : 'x'))}`)).status, 400, 'a forged state is refused');   // always a different last character (was flaky 1 in 64)
  assert.equal((await c.get(`/github/callback?installation_id=42&setup_action=install&code=bad&state=${encodeURIComponent(state)}`)).status, 403, 'the installing user must be confirmed by GitHub');
  assert.equal((await c.get(`/github/callback?installation_id=42&setup_action=install&code=good&state=${encodeURIComponent(state)}`)).status, 303);
  const listed = await c.get(`/p/${pid}/source`); assert.match(listed.body, /acme\/clinic/);
  await c.post(`/p/${pid}/source/select`, { repo: 'acme/clinic' });
  assert.match((await c.get(`/p/${pid}/source`)).body, /pinned to cccccccccccc \(main\)/);
  const review = await c.get(`/p/${pid}/review`); assert.match(review.body, /Source review of 1 repository\(ies\) at pinned commits/);
  await c.get('/account'); assert.equal((await c.post('/account/ai', { on: '1' })).status, 303, 'workspace consent for AI explanations');
  const st = await c.post(`/p/${pid}/start`, {}); const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  await workOnce(db, { dataDir: dir, baseUrl: base, github, ai: aiRuntime(db, mock) }, 'w');
  for (let i = 0; i < 50 && !mock.calls.length; i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 50));
  const shown = (await c.get(`/p/${pid}/i/${jid}/report`)).body;
  assert.match(shown, /Secret-like values are committed \(1\)/); assert.match(shown, /PLAIN NOTE for the buyer/); assert.ok(!shown.includes('sk_live_ABCDEF') && !shown.includes(TOKEN));
  const rep = await c.get(`/p/${pid}/i/${jid}/report/print`);
  assert.match(rep.body, /Secret-like values are committed \(1\)/); assert.match(rep.body, /Stripe live key in config\/prod\.json:1/);
  assert.ok(!rep.body.includes('sk_live_ABCDEF') && !rep.body.includes(TOKEN));
  assert.match(rep.body, /The deployed version is the reviewed commit<div class="fine">[^<]*could not be tied to a commit/);
  assert.match(rep.body, /PLAIN NOTE for the buyer/, 'AI explanation shown beside the finding');
  assert.ok(!mock.calls[0]!.user.includes('sk_live_ABCDEF'), 'no secret value is sent to AI');
  assert.deepEqual(tokenRequests.at(-1), { repository_ids: [7], permissions: { contents: 'read', metadata: 'read' } }, 'the job token is limited to the chosen repository and read access');
});

test('GitHub: an installation bound to one workspace cannot be claimed by another; unselected repositories are never pinned', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Other buyer', email: 'gh2@example.test', password: 'correct horse battery', terms: '1' });
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  const page = await c.get(`/p/${pid}/source`);
  const state = decodeURIComponent(page.body.match(/installations\/new\?state=([^"&]+)/)![1]!);
  assert.equal((await c.get(`/github/callback?installation_id=42&setup_action=install&code=good&state=${encodeURIComponent(state)}`)).status, 409);
  const links = db.prepare('SELECT repos_json FROM source_links').all() as { repos_json: string }[];
  assert.ok(links.every((l) => !l.repos_json.includes('acme/other') && !l.repos_json.includes('"other"')));
  assert.equal((await c.get('/admin/github')).status, 404, 'app setup is founder-only');
});

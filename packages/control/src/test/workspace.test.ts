// Workspace shell and pages (product-experience §2–§3): the overview, projects, inspections, monitoring and developer
// access show only the signed-in workspace's own records; zero states are truthful; customers never see admin links.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-ws-'));
let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>;
before(async () => {
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true });
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
const signup = async (name: string, email: string) => { const c = new Client(); await c.get('/signup'); await c.post('/signup', { name, email, password: 'correct horse battery', terms: '1' }); return c; };

test('workspace: the overview and lists show only this workspace, with truthful zero states and no admin link', async () => {
  const a = await signup('Ana Buyer', 'ana@example.test'), b = await signup('Bo Other', 'bo@example.test');
  // empty workspace: honest zero state, the plan card reads the free plan, no invented activity
  const empty = await a.get('/');
  assert.equal(empty.status, 200);
  assert.match(empty.body, /Good to see you, Ana\./);
  assert.match(empty.body, /Add the software you want to check\./);
  assert.match(empty.body, /Public website preview only/);
  assert.match(empty.body, /<a class="navitem" href="\/" aria-current="page">/);
  assert.doesNotMatch(empty.body, /Platform admin/, 'customers never see the admin area');
  // a project in workspace A
  await a.get('/new');
  const created = await a.post('/new', { url: 'http://127.0.0.1:9/', purpose: 'accept', name: 'Alpha booking site' });
  assert.equal(created.status, 303);
  const pid = created.location!.split('/')[2]!;
  const home = await a.get('/');
  assert.match(home.body, /Alpha booking site/);
  assert.match(home.body, /confirm that you may inspect it/, 'the action centre asks for the missing permission');
  assert.match(home.body, new RegExp(`href="/p/${pid}/permission"`));
  for (const path of ['/projects', '/developer']) assert.match((await a.get(path)).body, /Alpha booking site/, path);
  // rename and archive from the project's Settings tab; archived projects leave the lists and cannot start inspections
  await a.get(`/p/${pid}/delete`);
  assert.equal((await a.post(`/p/${pid}/rename`, { name: '  Alpha   shop ' })).status, 303);
  assert.match((await a.get('/projects')).body, /Alpha shop/);
  assert.equal((await a.post(`/p/${pid}/rename`, { name: '' })).status, 400);
  assert.equal((await a.post(`/p/${pid}/archive`, { archived: '1' })).status, 303);
  assert.doesNotMatch((await a.get('/projects')).body, /Alpha shop/, 'hidden from the list');
  assert.match((await a.get('/projects?archived=1')).body, /Alpha shop/, 'listed under archived');
  assert.match((await a.get(`/p/${pid}`)).body, /Archived\./);
  assert.equal((await a.post(`/p/${pid}/start`, {})).status, 409, 'an archived project starts nothing');
  assert.equal((await a.post(`/p/${pid}/archive`, { archived: '0' })).status, 303);
  assert.match((await a.get('/projects')).body, /Alpha shop/, 'restored');
  await a.post(`/p/${pid}/rename`, { name: 'Alpha booking site' });
  // project pages share one tab bar; the current tab is marked
  for (const [sfx, label] of [['', 'Overview'], ['/requirements', 'Requirements'], ['/monitoring', 'Monitoring'], ['/delete', 'Settings']] as const) {
    const r = await a.get(`/p/${pid}${sfx}`); assert.equal(r.status, 200, sfx);
    assert.match(r.body, new RegExp(`class="tabs ptabs"[^]*href="/p/${pid}${sfx}" aria-current="page">${label}<`), `tab ${label}`);
  }
  // workspace B sees none of it, on any page, and cannot open the project directly
  for (const path of ['/', '/projects', '/inspections', '/monitoring', '/developer']) {
    const r = await b.get(path);
    assert.equal(r.status, 200, path);
    assert.doesNotMatch(r.body, /Alpha booking site/, `${path} leaks another workspace`);
  }
  assert.notEqual((await b.get(`/p/${pid}`)).status, 200, 'direct request to another workspace\'s project is refused');
  // search narrows the list; billing and usage lead to the plan page for now
  assert.doesNotMatch((await a.get('/projects?q=zzz')).body, /Alpha booking site/);
  assert.match((await a.get('/billing')).body, /No payments yet./, 'no invented payment history');
  assert.match((await a.get('/usage')).body, /Usage this month/);
});

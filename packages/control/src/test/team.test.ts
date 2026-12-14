// Team invitations: only admins invite; the link works once, for the invited (confirmed) address only; the new member
// sees the workspace and acts within the role; the owner cannot be changed or removed; a person switches workspaces.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';
import { memoryMailer } from '../mail.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-team-'));
let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>;
const mailer = memoryMailer();
before(async () => {
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, mailer, allowLoopbackTargets: true });
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
const tokenIn = (to: string, path: string) => { const m = [...mailer.sent].reverse().find((x) => x.to === to && x.text.includes(path))!; return m.text.match(new RegExp(`${path}#([A-Za-z0-9_-]{43})`))![1]!; };
async function member(name: string, email: string) {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name, email, password: 'correct horse battery', terms: '1' });
  await c.get('/verify'); await c.post('/verify', { t: tokenIn(email, '/verify') }); await c.get('/'); return c;
}

test('team: invite by email, accept once with the invited confirmed address, act within the role, switch workspaces', async () => {
  const owner = await member('Olga Owner', 'olga@example.test');
  const created = await owner.post('/new', { url: 'http://127.0.0.1:9/', purpose: 'accept', name: 'Shared shop' });
  assert.equal(created.status, 303, created.body.replace(/<[^>]+>/g, ' ').replace(/s+/g, ' ').slice(0, 400));
  const pid = created.location!.split('/')[2]!;
  const bob = await member('Bob Builder', 'bob@example.test');
  const eve = await member('Eve Other', 'eve@example.test');
  // only admins invite; the owner invites Bob as reviewer
  await bob.get('/account?tab=team');
  assert.equal((await bob.post('/team/invite', { email: 'eve@example.test', role: 'viewer' })).status, 303, 'Bob may invite to his own workspace');
  await owner.get('/account?tab=team');
  assert.equal((await owner.post('/team/invite', { email: 'bob@example.test', role: 'owner' })).status, 400, 'nobody is invited as owner');
  assert.equal((await owner.post('/team/invite', { email: 'Bob@Example.test', role: 'reviewer' })).location, '/account?tab=team&m=invited');
  const t = tokenIn('bob@example.test', '/invite');
  // the link works only for the invited address
  await eve.get('/invite'); assert.equal((await eve.post('/invite', { t })).status, 403);
  await bob.get('/invite'); assert.equal((await bob.post('/invite', { t })).location, '/?m=joined');
  assert.equal((await bob.post('/invite', { t })).status, 400, 'single-use');
  // Bob now works in Olga's workspace with the reviewer role
  assert.match((await bob.get('/projects')).body, /Shared shop/);
  assert.equal((await bob.get(`/p/${pid}`)).status, 200);
  assert.match((await owner.get('/account?tab=team')).body, /Bob Builder/);
  // admins only: Bob cannot change the team or remove the owner
  const olgaId = (db.prepare("SELECT id FROM users WHERE email = 'olga@example.test'").get() as { id: string }).id;
  const bobId = (db.prepare("SELECT id FROM users WHERE email = 'bob@example.test'").get() as { id: string }).id;
  await bob.get('/account?tab=team');
  assert.equal((await bob.post(`/team/${olgaId}/remove`, {})).status, 403);
  // Olga makes Bob a viewer: he can still read, but no longer start new work
  assert.equal((await owner.post(`/team/${bobId}/role`, { role: 'viewer' })).status, 303);
  assert.equal((await bob.get(`/p/${pid}`)).status, 200);
  await bob.get('/new'); assert.equal((await bob.post('/new', { url: 'http://127.0.0.1:9/x', purpose: 'accept', name: 'Not allowed' })).status, 403, 'a viewer cannot add software');
  // Bob switches back to his own workspace, then Olga removes him: her project is gone for him
  const bobOrg = (db.prepare("SELECT m.org_id FROM memberships m WHERE m.user_id = ? AND m.role = 'owner'").get(bobId) as { org_id: string }).org_id;
  await bob.get('/account?tab=team'); assert.equal((await bob.post('/workspace/switch', { org: bobOrg })).location, '/');
  assert.doesNotMatch((await bob.get('/projects')).body, /Shared shop/);
  assert.equal((await owner.post(`/team/${bobId}/remove`, {})).status, 303);
  assert.equal((await bob.get(`/p/${pid}`)).status, 404, 'removed members lose access');
  assert.equal((await bob.post('/workspace/switch', { org: (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id })).status, 404);
});

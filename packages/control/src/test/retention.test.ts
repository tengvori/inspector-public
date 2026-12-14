// Retention and deletion through the real app: evidence and documents expire with the plan period, project deletion
// needs the password and removes evidence, a restored row is deleted again from its tombstone, the export carries no
// secrets, and deleting an account removes a workspace it owns alone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { Vault } from '../vault.js';
import { purgeRetention, reapplyDeletions } from '../retention.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-ret-'));
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>;
before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault: Vault.random() });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'synthetic', ?)").run(fx.origin, new Date().toISOString());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
const PW = 'correct horse battery';
async function projectWithJob(email: string) {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Buyer', email, password: PW, terms: '1' });
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, {}); const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  await workOnce(db, { dataDir: dir, baseUrl: base }, 'w');
  return { c, pid, jid };
}

test('retention: evidence expires after the plan period; the report stays', async () => {
  const { jid } = await projectWithJob('ret1@example.test');
  const ev = join(dir, 'evidence', jid);
  assert.ok(existsSync(ev) && readdirSync(ev).length > 0);
  assert.equal(purgeRetention(db, { dataDir: dir }).evidence, 0, 'nothing expires early');
  // charged to a Delivery Inspection credit (90 days) in a workspace with no plan now: an ended plan never shortens it
  db.prepare("UPDATE jobs SET product_id = 'delivery' WHERE id = ?").run(jid);
  assert.equal(purgeRetention(db, { dataDir: dir }, Date.now() + 31 * 864e5).evidence, 0, 'paid evidence outlives the free 30 days');
  assert.ok(existsSync(ev));
  db.prepare('UPDATE jobs SET product_id = NULL WHERE id = ?').run(jid);
  const r = purgeRetention(db, { dataDir: dir }, Date.now() + 31 * 864e5);   // free plan keeps evidence 30 days
  assert.ok(r.evidence >= 1); assert.ok(!existsSync(ev));
  const j = db.prepare('SELECT evidence_purged_at, report_json FROM jobs WHERE id = ?').get(jid) as { evidence_purged_at: string | null; report_json: string | null };
  assert.ok(j.evidence_purged_at && j.report_json);
  const spool = join(dir, 'spool'); mkdirSync(join(spool, 'in'), { recursive: true }); writeFileSync(join(spool, 'in', 'old.bin'), 'x');
  assert.equal(purgeRetention(db, { dataDir: dir, spoolDir: spool }, Date.now() + 2 * 864e5).spool, 1);
});

test('deletion: project needs the password, removes evidence, and stays deleted after a restore', async () => {
  const { c, pid, jid } = await projectWithJob('ret2@example.test');
  await c.get(`/p/${pid}/delete`);
  assert.equal((await c.post(`/p/${pid}/delete`, { password: 'wrong password here' })).status, 403);
  assert.equal((await c.post(`/p/${pid}/delete`, { password: PW })).status, 303);
  assert.ok(!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(pid)); assert.ok(!db.prepare('SELECT 1 FROM jobs WHERE id = ?').get(jid));
  assert.ok(!existsSync(join(dir, 'evidence', jid)));
  // a restored backup brings the row back; the tombstone removes it again
  const org = (db.prepare("SELECT org_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'ret2@example.test'").get() as { org_id: string }).org_id;
  db.prepare("INSERT INTO projects (id, org_id, name, purpose, url, origin, created_at) VALUES (?, ?, 'restored', 'accept', ?, ?, ?)").run(pid, org, fx.origin + '/', fx.origin, new Date().toISOString());
  assert.equal(reapplyDeletions(db, { dataDir: dir }), 1); assert.ok(!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(pid));
});

test('export carries reports but no secrets; account deletion removes a workspace owned alone', async () => {
  const { c } = await projectWithJob('ret3@example.test');
  const ex = await c.get('/account/export'); assert.equal(ex.status, 200);
  const j = JSON.parse(ex.body) as { schema: string; projects: { inspections: { report: unknown }[] }[] };
  assert.equal(j.schema, 'tengvori.export/1'); assert.ok(j.projects[0]!.inspections[0]!.report);
  assert.doesNotMatch(ex.body, /pw_hash|secret_enc|password/i);
  const org = (db.prepare("SELECT org_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'ret3@example.test'").get() as { org_id: string }).org_id;
  await c.get('/account/delete');
  assert.equal((await c.post('/account/delete-account', { password: PW })).status, 303);
  assert.ok(!db.prepare("SELECT 1 FROM users WHERE email = 'ret3@example.test'").get()); assert.ok(!db.prepare('SELECT 1 FROM orgs WHERE id = ?').get(org));
  assert.equal((await c.get('/account')).status, 303, 'the old session no longer signs in');
});

test('evidence viewer: report links open the viewer (not a raw image), with back, close, next and download; other workspaces get 404', async () => {
  const { c, pid, jid } = await projectWithJob('viewer@example.test');
  const rep = await c.get(`/p/${pid}/i/${jid}/report`);
  assert.match(rep.body, new RegExp(`/p/${pid}/i/${jid}/ev/1`)); assert.doesNotMatch(rep.body, /href="[^"]*\/e\/[^"]*\.png"/);
  const v = await c.get(`/p/${pid}/i/${jid}/ev/1`);
  assert.equal(v.status, 200); assert.match(v.body, /Back to report/); assert.match(v.body, /class="vclose"/); assert.match(v.body, /data-next=/); assert.match(v.body, /<img id="vimg"/);
  const dl = await fetch(`${base}/p/${pid}/i/${jid}/e/${encodeURIComponent((JSON.parse((db.prepare('SELECT evidence_json FROM jobs WHERE id = ?').get(jid) as { evidence_json: string }).evidence_json) as { file: string }[])[0]!.file)}?download=1`, { headers: { cookie: [...c.jar].map(([k, x]) => `${k}=${x}`).join('; ') } });
  assert.match(String(dl.headers.get('content-disposition')), /attachment/);
  const other = new Client(); await other.get('/signup'); await other.post('/signup', { name: 'Other', email: 'viewer2@example.test', password: PW, terms: '1' });
  assert.equal((await other.get(`/p/${pid}/i/${jid}/ev/1`)).status, 404);
});

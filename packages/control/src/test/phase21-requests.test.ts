// Phase 2.1 §5: privacy and refund requests with a status history and an admin workflow; policy-change notices with the
// promised notice period, previews in both languages, sending only when switched on, into a local mail sink. No real
// email, no real refund.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../app.js';
import { openDb, newId, now, type Db } from '../db.js';
import { totpAt } from '../auth.js';
import { memoryMailer } from '../mail.js';
import { activeVersion } from '../privacy.js';

let db: Db, srv: Server, base = ''; const dir = mkdtempSync(join(tmpdir(), 'tv-p21-req-')); const mail = memoryMailer();
before(async () => {
  db = openDb(':memory:'); const app = createApp(db, { baseUrl: 'http://127.0.0.1', dataDir: dir, mailer: mail });
  srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, location: r.headers.get('location'), body: b }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); const b = await r.text(); return { status: r.status, location: r.headers.get('location'), body: b }; }
}
async function signup(email: string, name: string) { const c = new Client(); await c.get('/signup'); await c.post('/signup', { name, email, password: 'correct horse battery', terms: '1' }); db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), email); await c.get('/'); return c; }
async function founder() {
  const c = await signup('founder@example.test', 'Founder');
  db.prepare(`INSERT INTO platform_admins (user_id, granted_at) VALUES ((SELECT id FROM users WHERE email = 'founder@example.test'), ?)`).run(now());
  const secret = (await c.get('/account?tab=security&enrol=1')).body.match(/name="secret" value="([A-Z2-7]{32})"/)![1]!;
  let step = Math.floor(Date.now() / 30_000); await c.post('/account/mfa/enable', { secret, code: totpAt(secret, step) });
  await c.get('/admin/stepup'); await c.post('/admin/stepup', { code: totpAt(secret, ++step) });
  return c;
}
let admin: Client;

test('privacy request: every state change is kept with its note, visible to the person and to the founder', async () => {
  const c = await signup('privacy@example.test', 'P'); admin = await founder();
  await c.get('/account?tab=data'); assert.equal((await c.post('/account/privacy-request', { kind: 'export', details: 'a copy please' })).status, 303);
  const id = (db.prepare(`SELECT id FROM privacy_requests`).get() as { id: string }).id;
  await admin.get('/admin?s=privacy'); await admin.post(`/admin/privacy/${id}`, { state: 'in_progress', outcome: 'preparing the export' });
  await admin.get('/admin?s=privacy'); await admin.post(`/admin/privacy/${id}`, { state: 'done', outcome: 'sent through the app' });
  assert.deepEqual((db.prepare('SELECT state, note FROM privacy_request_events WHERE request_id = ? ORDER BY id').all(id) as { state: string; note: string }[]).map((e) => [e.state, e.note]),
    [['received', ''], ['in_progress', 'preparing the export'], ['done', 'sent through the app']]);
  assert.match((await c.get('/account?tab=data')).body, /preparing the export/);
});

test('refund request: submitted by a workspace admin for its own purchase, reviewed by the founder; no money moves', async () => {
  const c = await signup('refund@example.test', 'R');
  const org = (db.prepare(`SELECT m.org_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'refund@example.test'`).get() as { org_id: string }).org_id;
  const ent = newId(); db.prepare(`INSERT INTO entitlements (id, org_id, product_id, kind, status, credits_total, credits_used, source, external_id, created_at, updated_at) VALUES (?, ?, 'delivery', 'credit', 'active', 1, 0, 'polar', 'ord_test_1', ?, ?)`).run(ent, org, now(), now());
  const page = await c.get('/billing'); assert.match(page.body, /Request a refund/); assert.match(page.body, /A restored credit is not a refund/);
  assert.equal((await c.post('/billing/refund-request', { entitlement: 'someone-elses', reason: 'x' })).status, 400);
  await c.get('/billing'); assert.equal((await c.post('/billing/refund-request', { entitlement: ent, reason: 'bought by mistake' })).status, 303);
  await c.get('/billing'); assert.equal((await c.post('/billing/refund-request', { entitlement: ent, reason: 'again' })).status, 409, 'one open request per purchase');
  const id = (db.prepare('SELECT id FROM refund_requests').get() as { id: string }).id;
  const q = await admin.get('/admin?s=refunds'); assert.match(q.body, /bought by mistake/); assert.match(q.body, /No money moves here/);
  await admin.post(`/admin/refunds/${id}`, { state: 'approved', note: 'unused credit within 14 days' });
  await admin.get('/admin?s=refunds'); await admin.post(`/admin/refunds/${id}`, { state: 'refunded_externally', note: 'refunded in Polar' });
  assert.deepEqual((db.prepare('SELECT state FROM refund_request_events WHERE request_id = ? ORDER BY id').all(id) as { state: string }[]).map((e) => e.state), ['received', 'approved', 'refunded_externally']);
  assert.equal((db.prepare('SELECT status FROM entitlements WHERE id = ?').get(ent) as { status: string }).status, 'active', 'the request never changes the purchase itself');
  assert.match((await c.get('/billing')).body, /refunded in Polar/);
});

test('policy notice: the notice period is enforced, previews in both languages, sending only when switched on, deliveries recorded, the version applies on its date', async () => {
  const soon = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), ok = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
  await admin.get('/admin?s=policy');
  const draft = (effective: string) => admin.post('/admin/policy/notices', { doc: 'terms', version: '2027-02-01', summary_en: 'Refunds can be requested in the app.', summary_mn: 'Буцаалтыг апп дотроос хүсэх боломжтой.', effective, published: '1' });
  assert.match((await draft(soon)).body, /at least 14 days away/);
  await admin.get('/admin?s=policy'); assert.equal((await draft(ok)).status, 303);
  const n = db.prepare('SELECT id FROM policy_notices').get() as { id: string };
  const pv = await admin.get(`/admin?s=policy&preview=${n.id}`);
  assert.match(pv.body, /Our terms of service change on/); assert.match(pv.body, /Үйлчилгээний нөхцөл .*-нд өөрчлөгдөнө/); assert.match(pv.body, /does not record any agreement/);
  const sentBefore = mail.sent.length;
  assert.equal((await admin.post(`/admin/policy/notices/${n.id}/send`, {})).status, 409, 'sending is off by default');
  assert.equal(mail.sent.length, sentBefore);
  await admin.get('/admin?s=policy'); await admin.post('/admin/policy/settings', { days: '14', mail: '1' });
  await admin.get('/admin?s=policy'); assert.equal((await admin.post(`/admin/policy/notices/${n.id}/send`, {})).status, 303);
  const verified = Number((db.prepare('SELECT COUNT(*) n FROM users WHERE email_verified_at IS NOT NULL').get() as { n: number }).n);
  assert.equal(mail.sent.length - sentBefore, verified, 'every verified account, once');
  assert.ok(mail.sent.slice(sentBefore).every((m) => m.kind === 'policy-notice' && /Read the new version|Шинэ хувилбарыг унших/.test(m.text)));
  assert.equal(Number((db.prepare('SELECT COUNT(*) n FROM policy_notice_deliveries WHERE result = ?').get('sent') as { n: number }).n), verified);
  assert.equal(activeVersion(db, 'terms'), '2026-12-13', 'not before its date');
  db.prepare(`UPDATE policy_notices SET effective_at = ? WHERE id = ?`).run(new Date(Date.now() - 1000).toISOString(), n.id);   // simulated time
  assert.equal(activeVersion(db, 'terms'), '2027-02-01', 'from its date');
  assert.match((await admin.get('/account?tab=data')).body, /Updated policies/, 'then the app asks each person');
});

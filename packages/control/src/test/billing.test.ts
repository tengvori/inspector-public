// Plan catalog and entitlements: subscription lifecycle, payment-provider webhooks (signature, idempotency, nothing
// activated without a verified event), and enforcement through the real app (free plan holds back paid checks, a pilot
// credit is consumed once, retests are included, the next inspection needs a new credit).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CATALOG, product } from '@tengvori/core';
import { openDb, setSetting, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { Vault } from '../vault.js';
import { applyEvent, effectiveStatus, grantPilot, verifyWebhook } from '../billing.js';
// @ts-expect-error plain ESM fixture
import { startFixture, ACCOUNTS } from '@tengvori/fixture-booking-app';

const DAY = 864e5, iso = (ms: number) => new Date(ms).toISOString();
test('catalog: one source of prices and limits; paid products are proposals', () => {
  assert.deepEqual(CATALOG.map((p) => [p.id, p.priceUsd, p.status]), [['website_check', 0, 'available'], ['delivery', 49, 'proposed'], ['contract', 149, 'proposed'], ['monitoring', 79, 'proposed']]);
  assert.equal(product('website_check').limits.pagesPerInspection, 10);
  assert.ok(CATALOG.every((p) => p.limits.aiTokens < 10_000_000), 'no unlimited AI');
});

test('lifecycle: grace period, cancellation at period end, revocation, credits', () => {
  const now = Date.now();
  const sub = (o: Record<string, unknown>) => ({ kind: 'subscription' as const, status: 'active', credits_total: 0, credits_used: 0, period_end: iso(now + DAY), grace_until: null, ...o });
  assert.equal(effectiveStatus(sub({})), 'active');
  assert.equal(effectiveStatus(sub({ period_end: iso(now - DAY) })), 'expired', 'an unpaid period ends access');
  assert.equal(effectiveStatus(sub({ status: 'past_due', period_end: iso(now - DAY), grace_until: iso(now + DAY) })), 'past_due', 'grace period');
  assert.equal(effectiveStatus(sub({ status: 'past_due', period_end: iso(now - 9 * DAY), grace_until: iso(now - 2 * DAY) })), 'expired');
  assert.equal(effectiveStatus(sub({ status: 'cancelled' })), 'cancelled', 'cancelled keeps access until the period ends');
  assert.equal(effectiveStatus(sub({ status: 'cancelled', period_end: iso(now - 1) })), 'expired');
  assert.equal(effectiveStatus(sub({ status: 'revoked' })), 'revoked');
  assert.equal(effectiveStatus({ kind: 'credit', status: 'active', credits_total: 1, credits_used: 1, period_end: iso(now + DAY), grace_until: null }), 'used');
});

test('webhooks: signatures, freshness, idempotency; access only from verified events with known workspace and product', () => {
  const secret = 'whsec_' + Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
  const sign = (id: string, ts: string, body: string) => 'v1,' + createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${ts}.${body}`).digest('base64');
  const ts = String(Math.floor(Date.now() / 1000)), body = '{"type":"order.paid"}';
  assert.equal(verifyWebhook(secret, 'msg_1', ts, body, sign('msg_1', ts, body)), true);
  assert.equal(verifyWebhook(secret, 'msg_1', ts, body + ' ', sign('msg_1', ts, body)), false, 'tampered body');
  assert.equal(verifyWebhook(secret, 'msg_1', String(Number(ts) - 600), body, sign('msg_1', String(Number(ts) - 600), body)), false, 'stale timestamp');
  const db = openDb(':memory:');
  db.prepare("INSERT INTO orgs (id, name, created_at) VALUES ('o1', 'A', '2026-01-01')").run();
  setSetting(db, 'billing_products', JSON.stringify({ prod_delivery: 'delivery', prod_monitor: 'monitoring' }), 'test');
  assert.match(applyEvent(db, { type: 'order.paid', data: { id: 'ord_1', product_id: 'prod_delivery', metadata: {} } }), /ignored/, 'no workspace, no access');
  assert.match(applyEvent(db, { type: 'order.paid', data: { id: 'ord_1', product_id: 'prod_unknown', metadata: { org_id: 'o1' } } }), /ignored/);
  assert.equal(applyEvent(db, { type: 'order.paid', data: { id: 'ord_1', product_id: 'prod_delivery', metadata: { org_id: 'o1' } } }), 'credit added');
  assert.equal(applyEvent(db, { type: 'order.paid', data: { id: 'ord_1', product_id: 'prod_delivery', metadata: { org_id: 'o1' } } }), 'duplicate order');
  const end = iso(Date.now() + 30 * DAY);
  assert.match(applyEvent(db, { type: 'subscription.active', data: { id: 'sub_0', status: 'active', product_id: 'prod_monitor', current_period_start: iso(Date.now()), current_period_end: end, metadata: { org_id: 'o1' } } }), /ignored: monitoring needs a project/, 'Monitoring is bought for one project');
  db.prepare("INSERT INTO projects (id, org_id, name, url, origin, purpose, created_at) VALUES ('p1', 'o1', 'Shop', 'https://shop.example.com/', 'https://shop.example.com', 'monitor', '2026-01-01')").run();
  assert.equal(applyEvent(db, { type: 'subscription.active', data: { id: 'sub_1', status: 'active', product_id: 'prod_monitor', current_period_start: iso(Date.now()), current_period_end: end, metadata: { org_id: 'o1', project_id: 'p1' } } }), 'subscription started');
  assert.equal(applyEvent(db, { type: 'subscription.canceled', data: { id: 'sub_1' } }), 'cancelled at period end');
  assert.equal(effectiveStatus(db.prepare("SELECT * FROM entitlements WHERE external_id = 'sub_1'").get() as never), 'cancelled');
  assert.equal(applyEvent(db, { type: 'subscription.revoked', data: { id: 'sub_1' } }), 'revoked');
  assert.equal((db.prepare('SELECT COUNT(*) n FROM entitlements WHERE org_id = ?').get('o1') as { n: number }).n, 2);
  db.close();
});

// ── enforcement through the app ──
const dir = mkdtempSync(join(tmpdir(), 'tv-bill-'));
const vault = Vault.random();
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>;
before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault });
  // a founder-owned (not synthetic) target: signed-in checks are eligible but not free
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, new Date().toISOString());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}

test('enforcement: free plan holds back signed-in checks; a pilot credit is consumed once; retests are included', async () => {
  const PATIENT = (ACCOUNTS as { email: string; password: string; role: string }[]).find((a) => a.role === 'patient')!;
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Pilot', email: 'pilot@example.test', password: 'correct horse battery', terms: '1' });
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await c.get(`/p/${pid}/access/add`);
  await c.post(`/p/${pid}/access/add`, { env: 'production', att_dedicated: '1', att_data: '1', att_allowed: '1', role_1: 'Patient', login_1: '/login', user_1: PATIENT.email, pass_1: PATIENT.password, allow_1: '/account', deny_1: '/admin' });
  await c.get(`/p/${pid}/permission/signed-in`); await c.post(`/p/${pid}/permission/signed-in`, { owner: '1', scope: '1' });
  const held = await c.get(`/p/${pid}/review`);
  assert.match(held.body, /held back: they are part of the Delivery Inspection/); assert.doesNotMatch(held.body, /Sign in as/);
  const plan = await c.get('/plan'); assert.match(plan.body, /Website Check/); assert.match(plan.body, /Not on sale yet/);
  // pilot credit
  const orgId = (db.prepare("SELECT m.org_id FROM users u JOIN memberships m ON m.user_id = u.id WHERE u.email = 'pilot@example.test'").get() as { org_id: string }).org_id;
  const ent = grantPilot(db, orgId, 'delivery', 'founder', { credits: 1 });
  assert.match((await c.get('/usage')).body, /1 of 1 inspection\(s\) left/, 'credits are shown on Usage & credits (overnight redesign split)');
  assert.doesNotMatch((await c.get('/plan')).body, /inspection\(s\) left/, 'Billing no longer repeats the credit wallet');
  // a paid start carries the terms the buyer confirmed on the run step (run 4 P0)
  const terms = ((await c.get(`/p/${pid}/run`)).body.match(/name="terms" value="([^"]+)"/) ?? [])[1] ?? '';
  assert.equal((await c.post(`/p/${pid}/start`, {})).status, 409, 'a paid start without confirmed terms never uses a credit');
  await c.get(`/p/${pid}/run`); const st = await c.post(`/p/${pid}/start`, { terms }); assert.equal(st.status, 303);
  const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  assert.deepEqual({ ...db.prepare('SELECT entitlement_id, product_id FROM jobs WHERE id = ?').get(jid) }, { entitlement_id: ent, product_id: 'delivery' });
  assert.equal((db.prepare('SELECT credits_used FROM entitlements WHERE id = ?').get(ent) as { credits_used: number }).credits_used, 1);
  await workOnce(db, { dataDir: dir, baseUrl: base, vault }, 'w');
  assert.equal((db.prepare('SELECT state FROM jobs WHERE id = ?').get(jid) as { state: string }).state, 'completed', 'the inspection paid with the only credit runs (it is not taken for a lapsed plan)');
  const rterms = ((await c.get(`/p/${pid}/i/${jid}`)).body.match(/class="rt-cost" data-charge-kind="\w+" data-credits="\d" data-terms="([^"]+)"/) ?? [])[1] ?? '';
  const rt = await c.post(`/p/${pid}/i/${jid}/retest`, { terms: rterms }); assert.equal(rt.status, 303, 'retest included');
  assert.equal((db.prepare('SELECT credits_used FROM entitlements WHERE id = ?').get(ent) as { credits_used: number }).credits_used, 1, 'no new credit for a retest');
  await workOnce(db, { dataDir: dir, baseUrl: base, vault }, 'w');
  await c.get(`/p/${pid}/review`);
  // the credit is used up: the plan falls back to free, so the paid part is held back again rather than charged
  assert.match((await c.get(`/p/${pid}/review`)).body, /held back/);
});

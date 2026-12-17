// Requirement documents through the real HTTP app: upload → parse → extract (rules, then AI with a mock) → review and
// approve → inspection plan and report. Content is encrypted at rest; other workspaces cannot see it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockProvider } from '@tengvori/ai';
import { openDb, setSetting, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { aiRuntime } from '../aiops.js';
import { Vault } from '../vault.js';
import { grantPilot } from '../billing.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-doc-'));
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>;
const SOW = `# Example Dental booking website (fictional statement of work)

## Features
- Patients must be able to book an appointment online.
- The same time slot must not be booked twice.
- Staff should be able to see all bookings in an admin dashboard.
- The booking system shall send bookings to the clinic calendar through an API integration.

## Support
- The developer must fix reported defects within 5 working days.
`;
const mock = new MockProvider((req) => {
  const text = req.user;
  const pick = (s: string, extra: Record<string, unknown>) => (text.includes(s) ? [{ excerpt: s, ...extra }] : []);
  return JSON.stringify({ requirements: [
    ...pick('Patients must be able to book an appointment online.', { interpretation: 'Patients can book a visit on the website.', importance: 'critical', method: 'browser', access: 'public', acceptance: ['Complete a booking with test data'] }),
    ...pick('The same time slot must not be booked twice.', { interpretation: 'Two people cannot book the same time.', importance: 'critical', method: 'browser', access: 'public', acceptance: [] }),
    { excerpt: 'Patients get a free toothbrush.', interpretation: 'invented', importance: 'nice', method: 'manual', access: 'none', acceptance: [] },
  ] });
});

before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault: Vault.random(), ai: aiRuntime(db, mock) });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'synthetic', ?)").run(fx.origin, new Date().toISOString());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string | string[]>) {
    const body = new URLSearchParams(); body.append('_csrf', this.csrf); for (const [k, v] of Object.entries(f)) for (const x of [v].flat()) body.append(k, x);
    const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') };
  }
  async upload(path: string, name: string, data: Buffer, fields: Record<string, string>) {
    const fd = new FormData(); fd.append('_csrf', this.csrf); for (const [k, v] of Object.entries(fields)) fd.append(k, v); fd.append("file", new Blob([new Uint8Array(data)]), name);
    const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck() }, body: fd, redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') };
  }
}
async function project(email: string) {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Buyer', email, password: 'correct horse battery', terms: '1' });
  await c.get('/new'); const r = await c.post('/new', { url: fx.origin + '/', purpose: 'accept' }); const pid = r.location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  return { c, pid };
}

test('documents: rules without consent; verbatim quotes; approval feeds the plan; report shows them as not yet verified', async () => {
  const { c, pid } = await project('doc@example.test');
  await c.get(`/p/${pid}/requirements`);
  const up = await c.upload(`/p/${pid}/requirements/upload`, 'sow.md', Buffer.from(SOW), {});
  assert.equal(up.status, 303); const did = up.location!.split('/')[4]!;
  const review = await c.get(`/p/${pid}/d/${did}`);
  assert.match(review.body, /You chose not to use AI/);
  assert.match(review.body, /5 requirement\(s\) found\s+by rules/);
  assert.equal(mock.calls.length, 0, 'no AI request without consent');
  // stored file and database values are encrypted
  const sealed = readFileSync(join(dir, 'documents', readdirSync(join(dir, 'documents'))[0]!));
  assert.equal(sealed.subarray(0, 3).toString(), 'TV1'); assert.ok(!sealed.includes(Buffer.from('Patients must')));
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM documents').all(), (_k, v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v)).includes('Patients must'), 'no plaintext in the database');
  // approve two: one browser requirement (edited wording), one API requirement
  const ids = [...review.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})"/g)].map((m) => m[1]!);
  assert.equal(ids.length, 5);
  const ap = await c.post(`/p/${pid}/d/${did}/approve`, { inc: [ids[0]!, ids[3]!, ids[2]!], [`txt_${ids[0]}`]: 'Patients can book online', [`imp_${ids[0]}`]: 'critical', [`imp_${ids[3]}`]: 'important', [`chk_${ids[2]}`]: 'availability', [`txt_${ids[2]}`]: 'Staff pages open without errors' });
  assert.equal(ap.status, 303);
  assert.match((await c.get(`/p/${pid}`)).body, /3 approved requirement\(s\)/);
  await c.get(`/p/${pid}/review`); assert.equal((await c.post(`/p/${pid}/start`, {})).status, 409, 'partial coverage needs the buyer informed confirmation (phase 1.5)');
  await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, { ack: '1' }); const jid = st.location!.match(/\/i\/([\w-]{16})/)![1]!;
  await workOnce(db, { dataDir: dir, baseUrl: base }, 'w');
  const shown = (await c.get(`/p/${pid}/i/${jid}/report`)).body;
  for (const x of [/Patients can book online/, /From your document: sow\.md · Features/, /no approved check covers it/, /no API access was provided/]) assert.match(shown, x);
  const rep = await c.get(`/p/${pid}/i/${jid}/report/print`);
  assert.match(rep.body, /Patients can book online/);
  assert.match(rep.body, /From your document: sow\.md · Features/);
  assert.match(rep.body, /no approved check covers it/, 'a browser requirement without an approved check is not counted as verified');
  assert.match(rep.body, /no API access was provided/);
  assert.match(rep.body, /Staff pages open without errors<div class="fine">[^<]*issue\(s\) on visited pages<\/div><\/td><td><span class="s s-bad">Failed/, 'a requirement linked to a standard check is decided by it (the fixture has a broken page)');
  assert.match(rep.body, /Contract requirements[\s\S]{0,200}Action required/);
  // another workspace cannot see the document
  const { c: other } = await project('other@example.test');
  assert.equal((await other.get(`/p/${pid}/d/${did}`)).status, 404);
  assert.equal((await other.get(`/p/${pid}/requirements`)).status, 404);
  // deletion removes the encrypted file and the stored text
  await c.get(`/p/${pid}/d/${did}`); assert.equal((await c.post(`/p/${pid}/d/${did}/delete`, {})).status, 400, 'the level of deletion must be chosen'); assert.equal((await c.post(`/p/${pid}/d/${did}/delete`, { mode: 'derived' })).status, 303);
  assert.equal(readdirSync(join(dir, 'documents')).length, 0);
  assert.deepEqual({ ...db.prepare('SELECT state, parsed_enc, extracted_enc FROM documents WHERE id = ?').get(did) }, { state: 'deleted', parsed_enc: null, extracted_enc: null });
});

test('documents: AI extraction only with consent and with AI switched on; invented items are dropped', async () => {
  const { c, pid } = await project('ai@example.test');
  await c.get(`/p/${pid}/requirements`);
  let up = await c.upload(`/p/${pid}/requirements/upload`, 'sow.md', Buffer.from(SOW), { ai: '1' });
  assert.match((await c.get(`/p/${pid}/d/${up.location!.split('/')[4]}`)).body, /part of the paid inspections/, 'the free plan never sends documents to AI');
  const orgId = (db.prepare("SELECT m.org_id FROM users u JOIN memberships m ON m.user_id = u.id WHERE u.email = 'ai@example.test'").get() as { org_id: string }).org_id;
  grantPilot(db, orgId, 'delivery', 'test', { credits: 1 });
  // one contract document per project on Delivery (phase 1.6 limit): the earlier upload is removed first
  const drop = async () => { await c.get(`/p/${pid}/requirements`); await c.post(`/p/${pid}/d/${up.location!.split('/')[4]}/delete`, { mode: 'derived' }); };
  await drop(); await c.get(`/p/${pid}/requirements`);
  up = await c.upload(`/p/${pid}/requirements/upload`, 'sow.md', Buffer.from(SOW), { ai: '1' });
  assert.match((await c.get(`/p/${pid}/d/${up.location!.split('/')[4]}`)).body, /AI is not available yet/, 'AI is off by default');
  setSetting(db, 'ai_enabled', '1', 'test'); setSetting(db, 'ai_feature_extract', '1', 'test');
  // the document's checkbox alone is not enough: the workspace must allow AI processing (phase 2)
  await drop(); await c.get(`/p/${pid}/requirements`);
  up = await c.upload(`/p/${pid}/requirements/upload`, 'sow.md', Buffer.from(SOW), { ai: '1' });
  assert.match((await c.get(`/p/${pid}/d/${up.location!.split('/')[4]}`)).body, /This workspace has not allowed AI processing/);
  assert.equal(mock.calls.length, 0, 'no request without the workspace consent');
  await c.get('/account?tab=ai'); assert.equal((await c.post('/account/ai', { on: '1' })).status, 303);
  await drop(); await c.get(`/p/${pid}/requirements`);
  up = await c.upload(`/p/${pid}/requirements/upload`, 'sow.md', Buffer.from(SOW), { ai: '1' });
  const r = await c.get(`/p/${pid}/d/${up.location!.split('/')[4]}`);
  assert.match(r.body, /2 requirement\(s\) found with AI \(claude-haiku-5-5/);
  assert.match(r.body, /1 AI suggestion\(s\) were left out/);
  assert.match(r.body, /AI suggestion, not from your document/);
  assert.ok(mock.calls.length >= 1);
  assert.ok(mock.calls.every((q) => q.user.includes('<untrusted')), 'document text is sent as untrusted data');
  const usage = db.prepare('SELECT COUNT(*) n, SUM(actual_micros) cost FROM ai_usage WHERE ok = 1').get() as { n: number; cost: number };
  assert.ok(usage.n >= 1 && usage.cost > 0, 'the request is in the cost ledger');
  // hostile upload: a disguised file is refused by the parser
  await drop(); await c.get(`/p/${pid}/requirements`);
  const bad = await c.upload(`/p/${pid}/requirements/upload`, 'contract.pdf', Buffer.from('MZ not a pdf'), {});
  assert.match((await c.get(`/p/${pid}/d/${bad.location!.split('/')[4]}`)).body, /does not match its name/);
});

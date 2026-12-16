// Run 4 P1 (independent audit: the share-safe export was not share-safe). A developer note "contact demo+audit@example.test"
// was exported verbatim. Now: a private full report for owners/admins, and a share report that is an allowlist — statuses,
// decisions and counts by default; requirement wording, finding text, addresses and steps only when included, and then
// masked; notes never. A preview shows exactly what will be shared. Synthetic personal data, English and Mongolian.
// Through the real HTTP app and in-process worker against the synthetic booking app; report text is seeded in the test DB.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { redactText, type ReportModel } from '@tengvori/core';
import { openDb, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { shareExport } from '../findings.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

const dir = mkdtempSync(join(tmpdir(), 'tv-r4exp-'));
let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>;
before(async () => {
  fx = await startFixture({ version: 1 });
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, workerToken: 'w'.repeat(43) });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, new Date().toISOString());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); if (/Max-Age=0/.test(sc)) this.jar.delete(p!.slice(0, i)); else this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}
const signup = async (email: string) => {
  const c = new Client(); await c.get('/signup');
  assert.equal((await c.post('/signup', { name: 'User', email, password: 'correct horse battery', terms: '1' })).status, 303);
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(new Date().toISOString(), email);
  return c;
};

// synthetic personal and secret data (all fictional), in English and Mongolian
const SECRETS = ['demo+audit@example.test', 'bat.erdene@mail.example', '+976 9911 2233', '+82 010-8131-9330', 'Hunter2-synthetic', 'sk_test_SYNTHETIC1234567890', 'УБ12345678', '4111 1111 1111 1111', 'token=abc123synthetic', '10.33.0.3', 'Нууц123'];
let pid = '', jid = '', owner: Client;

test('setup: an inspection with findings, then seeded free text that carries synthetic personal data', async () => {
  owner = await signup('owner.r4@example.test');
  await owner.get('/new'); pid = (await owner.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Clinic of Bat-Erdene' })).location!.split('/')[2]!;
  await owner.get(`/p/${pid}/permission`); await owner.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await owner.get(`/p/${pid}/review`); jid = (await owner.post(`/p/${pid}/start`, {})).location!.match(/\/i\/([\w-]{16})/)![1]!;
  assert.equal(await workOnce(db, { dataDir: dir, baseUrl: base }, 'w'), true);
  const r = JSON.parse((db.prepare('SELECT report_json FROM jobs WHERE id = ?').get(jid) as { report_json: string }).report_json) as ReportModel;
  assert.ok(r.findings.length > 0 && r.requirements.length > 0);
  r.requirements[0]!.statement = 'Bookings are confirmed by email to bat.erdene@mail.example; admin password: Hunter2-synthetic';
  r.findings[0]!.observed = 'The page showed "Call +976 9911 2233 or write to demo+audit@example.test" and loaded /admin/users?token=abc123synthetic&id=42 from 10.33.0.3';
  r.findings[0]!.where = `${fx.origin}/bookings/7?token=abc123synthetic`;
  r.findings[0]!.steps = ['Sign in with API key sk_test_SYNTHETIC1234567890', 'Захиалагч РД УБ12345678, утас +82 010-8131-9330, нууц үг: Нууц123', 'Pay with 4111 1111 1111 1111'];
  db.prepare('UPDATE jobs SET report_json = ? WHERE id = ?').run(JSON.stringify(r), jid);
});

test('reproduced: a developer note with an email address was exported verbatim; the share report never carries notes', async () => {
  await owner.get(`/p/${pid}/i/${jid}/findings`);
  assert.equal((await owner.post(`/p/${pid}/i/${jid}/findings/1`, { kind: 'developer_response', state: 'needs_information', note: 'contact demo+audit@example.test' })).status, 303);
  assert.equal((await owner.post(`/p/${pid}/i/${jid}/findings/1`, { kind: 'buyer_resolution', state: 'still_open', note: 'Ask Бат-Эрдэнэ, утас 99112233' })).status, 303);
  for (const q of ['', '?inc=requirements&inc=findings&inc=locations&inc=steps&inc=site']) {
    const r = await owner.get(`/p/${pid}/i/${jid}/export.share.json${q}`);
    assert.equal(r.status, 200);
    for (const s of [...SECRETS, '99112233', 'Ask Бат', 'contact demo']) assert.ok(!r.body.includes(s), `share report${q} leaked "${s}"`);
    const out = JSON.parse(r.body) as { decisions: { by: string; state: string }[] };
    assert.deepEqual(out.decisions.map((d) => `${d.by}:${d.state}`), ['developer:needs_information', 'buyer:still_open'], 'the decisions are kept without their notes');
  }
  // the private report is the workspace's own copy and keeps the note
  assert.match((await owner.get(`/p/${pid}/i/${jid}/export.private.json`)).body, /contact demo\+audit@example\.test/);
});

test('default share report: an allowlist with no free text, no project name, no site, no internal ids', async () => {
  const out = JSON.parse((await owner.get(`/p/${pid}/i/${jid}/export.share.json`)).body) as Record<string, unknown> & { requirements: Record<string, unknown>[]; findings: Record<string, unknown>[] };
  assert.deepEqual(Object.keys(out.requirements[0]!).sort(), ['importance', 'ref', 'status']);
  assert.deepEqual(Object.keys(out.findings[0]!).sort(), ['ref', 'severity', 'status']);
  const body = JSON.stringify(out);
  assert.ok(!body.includes(jid) && !body.includes(pid) && !body.includes('Bat-Erdene') && !body.includes('127.0.0.1'), 'no inspection or project id, name or site');
  assert.ok(!('site' in out) && !('project' in out) && !('inspection' in out));
});

test('included free text is masked (EN and MN): contact details, credentials, tokens, ids, URL parameters, cards', async () => {
  const r = await owner.get(`/p/${pid}/i/${jid}/export.share.json?inc=requirements&inc=findings&inc=locations&inc=steps`);
  const out = JSON.parse(r.body) as { requirements: { statement?: string }[]; findings: { observed?: string; where?: string; steps?: string[] }[]; masked: Record<string, number> };
  assert.match(out.requirements[0]!.statement!, /\[redacted email\].*password: \[redacted secret\]/);
  assert.match(out.findings[0]!.observed!, /\[redacted phone\].*\[redacted email\].*\/admin\/users\?\[redacted parameters\].*\[redacted address\]/);
  assert.match(out.findings[0]!.where!, /\/bookings\/7$/, 'the address is kept without its parameters');
  assert.doesNotMatch(out.findings[0]!.where!, /token|\?/);
  assert.match(out.findings[0]!.steps!.join(' | '), /\[redacted token\].*\[redacted registration number\].*\[redacted phone\].*нууц үг: \[нууцалсан\].*\[redacted card or account number\]/);
  assert.ok((out.masked.total ?? 0) >= 10, JSON.stringify(out.masked));
});

test('the preview shows exactly what will be shared, warns that masking is not a guarantee, in English and Mongolian', async () => {
  const p = await owner.get(`/p/${pid}/i/${jid}/export?inc=findings`);
  assert.equal(p.status, 200);
  assert.match(p.body, /Exactly what will be shared/); assert.match(p.body, /cannot recognise every confidential detail/);
  assert.match(p.body, /\[redacted email\]/); assert.doesNotMatch(p.body, /demo\+audit@example\.test/);
  assert.match(p.body, /export\.share\.json\?inc=findings/); assert.match(p.body, /Download the private report/);
  await owner.get('/lang?to=mn&next=/');
  const mn = await owner.get(`/p/${pid}/i/${jid}/export`);
  assert.match(mn.body, /Яг юу хуваалцагдах вэ/); assert.match(mn.body, /бүх нууц мэдээллийг/);
  await owner.get('/lang?to=en&next=/');
});

test('authorization: a viewer gets the share report but not the private one; another workspace gets neither', async () => {
  const viewer = await signup('viewer.r4@example.test');
  const vid = (db.prepare('SELECT id FROM users WHERE email = ?').get('viewer.r4@example.test') as { id: string }).id;
  const org = (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id;
  db.prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(org, vid, 'viewer', new Date().toISOString());
  db.prepare('UPDATE users SET current_org_id = ? WHERE id = ?').run(org, vid);
  assert.equal((await viewer.get(`/p/${pid}/i/${jid}/export.share.json`)).status, 200);
  assert.equal((await viewer.get(`/p/${pid}/i/${jid}/export.private.json`)).status, 403);
  assert.doesNotMatch((await viewer.get(`/p/${pid}/i/${jid}/export`)).body, /Download the private report/);
  const stranger = await signup('stranger.r4@example.test');
  for (const x of ['export', 'export.share.json', 'export.private.json', 'export.json']) assert.equal((await stranger.get(`/p/${pid}/i/${jid}/${x}`)).status, 404, x);
  const anon = new Client();
  assert.notEqual((await anon.get(`/p/${pid}/i/${jid}/export.share.json`)).status, 200);
});

test('shareExport and redactText: unit checks, including what masking cannot do', () => {
  const r = { generatedAt: '2026-12-16T01:02:03Z', environment: 'staging', decision: { state: 'not_ready' }, scopeOrigins: ['https://shop.example:8443'],
    requirements: [{ id: 'REQ-internal-77', statement: 'x', importance: 'critical', status: 'FAIL', reason: 'y' }], findings: [{ id: 'F-internal', title: 't', severity: 'high', status: 'FAIL', expected: 'e', observed: 'o', where: '/a?b=c', evidence: ['E1'], steps: [] }] } as unknown as ReportModel;
  const out = shareExport(r, [], new Set(['site']));
  assert.deepEqual(out.site, ['shop.example:8443']); assert.equal(out.requirements[0]!.ref, 'R1'); assert.ok(!JSON.stringify(out).includes('internal') && !JSON.stringify(out).includes('E1'));
  // times, dates and prices survive; a person's name does not get caught (why free text is opt-in)
  assert.equal(redactText('Booking at 09:00 on 2026-12-20 costs 50 000₮ for Bat-Erdene').text, 'Booking at 09:00 on 2026-12-20 costs 50 000₮ for Bat-Erdene');
});

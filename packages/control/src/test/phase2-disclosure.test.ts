// Phase 2 §4: the coverage disclosure before a credit is used. 20 approved requirements, 4 a tool can check, 1 ready:
// both denominators are shown and the page never implies the whole contract is covered.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, now, type Db } from '../db.js';
import { createApp } from '../app.js';
import { grantPilot } from '../billing.js';
import { Vault } from '../vault.js';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';

let db: Db, srv: Server, base = '', fx: { origin: string; close(): Promise<void> }, app: ReturnType<typeof createApp>; const dir = mkdtempSync(join(tmpdir(), 'tv-p2-disc-'));
before(async () => {
  fx = await startFixture({ version: 1 }); db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault: Vault.random() });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, now());
});
after(async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string | string[]>) { const body = new URLSearchParams({ _csrf: this.csrf }); for (const [k, v] of Object.entries(f)) for (const x of [v].flat()) body.append(k, x); const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
  async upload(path: string, text: string) { const fd = new FormData(); fd.append('_csrf', this.csrf); fd.append('file', new Blob([text]), 'sow.md'); const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck() }, body: fd, redirect: 'manual' }); this.keep(r); return { status: r.status, location: r.headers.get('location') }; }
}

test('1 executable of 4 supported out of 20 approved: both denominators, the rest stated as not covered, how the credit behaves', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'B', email: 'disc@example.test', password: 'correct horse battery', terms: '1' });
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), 'disc@example.test');
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  grantPilot(db, (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id, 'contract', 'founder', { credits: 1 });
  const manual = Array.from({ length: 16 }, (_, i) => `- The developer must provide training session number ${i + 1} for the clinic staff.`);
  const browser = Array.from({ length: 4 }, (_, i) => `- The booking page number ${i + 1} must open without errors.`);
  await c.get(`/p/${pid}/requirements`); const up = await c.upload(`/p/${pid}/requirements/upload`, `# SOW\n${[...manual, ...browser].join('\n')}\n`);
  const did = up.location!.split('/')[4]!; const rv = await c.get(`/p/${pid}/d/${did}`);
  await c.post(`/p/${pid}/d/${did}/approve`, { inc: [...rv.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})"/g)].map((m) => m[1]!) });
  const opt = (await c.get(`/p/${pid}/checks`)).body.match(/<option value="(R-[0-9a-f]{6})">/)![1]!;
  await c.post(`/p/${pid}/checks`, { requirement: opt, template: 'page_available', v_path: '/' });
  const id = (await c.get(`/p/${pid}/checks`)).body.match(/\/checks\/([\w-]{16})\/approve/)![1]!; await c.post(`/p/${pid}/checks/${id}/approve`, {});
  const run = (await c.get(`/p/${pid}/run`)).body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const num = (label: string) => Number(run.match(new RegExp(`${label}\\s+(\\d+)`))?.[1]);
  assert.equal(num('Approved requirements'), 20); assert.equal(num('A tool can check them \\(supported\\)'), 4); assert.equal(num('Ready to be checked now \\(executable\\)'), 1);
  assert.equal(num('Only a person can judge \\(manual\\)'), 16); assert.equal(num('Supported but no check prepared yet'), 3);
  assert.match(run, /1 of 20 approved requirements \(5%\)/); assert.match(run, /1 of 4 that a tool can check \(25%\)/);
  assert.match(run, /never covers the rest of the contract/);
  for (const s of [/free recovery|recovery run is free/, /included retest/, /not a refund of money/, /fifth week/, /Stopping an inspection before it starts/]) assert.match(run, s);
  // the provisional 25% gate counts the checkable part (1 of 4); the disclosure keeps the whole-contract share visible
  await c.get(`/p/${pid}/review`); assert.equal((await c.post(`/p/${pid}/start`, {})).status, 409, 'partial coverage still needs informed confirmation');
});

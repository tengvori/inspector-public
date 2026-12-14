// Obligation review (directive 2026-12-13 §2) through the real HTTP app: deterministic promises per requirement,
// versioned approval, edits and suggestion rejection, delegation to the developer, recompilation when the requirement
// changes, approved AI checks discarded after a change, and the next plan carrying the latest promises.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, newId, now, type Db } from '../db.js';
import { createApp } from '../app.js';
import { Vault } from '../vault.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-obl-'));
let db: Db, srv: Server, base = '', app: ReturnType<typeof createApp>;
let ORIGIN = '';
before(async () => {
  db = openDb(':memory:');
  srv = createServer((q, s) => { void app(q, s); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, vault: Vault.random(), allowLoopbackTargets: true });
  ORIGIN = base;   // the app itself stands in for the inspected site (nothing is run in this test)
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'synthetic', ?)").run(ORIGIN, now());
});
after(() => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  jar = new Map<string, string>(); csrf = '';
  private ck() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  private keep(r: Response) { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); this.jar.set(p!.slice(0, i), p!.slice(i + 1)); } }
  async get(path: string) { const r = await fetch(base + path, { headers: { cookie: this.ck() }, redirect: 'manual' }); this.keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) this.csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; }
  async post(path: string, f: Record<string, string>) { const r = await fetch(base + path, { method: 'POST', headers: { cookie: this.ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: this.csrf, ...f }), redirect: 'manual' }); this.keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; }
}

test('obligation review: promises per requirement, versioned approval, edit, reject a suggestion, delegate, recompile, discard stale checks, next plan', async () => {
  const c = new Client(); await c.get('/signup'); await c.post('/signup', { name: 'Buyer', email: 'obl@example.test', password: 'correct horse battery', terms: '1' });
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), 'obl@example.test');
  await c.get('/new'); const pid = (await c.post('/new', { url: ORIGIN + '/', purpose: 'accept', name: 'Clinic' })).location!.split('/')[2]!;
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  const org = (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id;
  const cq = newId();
  db.prepare(`INSERT INTO clarifications (id, org_id, project_id, requirement_id, requirement_text, question, choices_json, answer, answer_kind, source, created_at) VALUES (?, ?, ?, 'R1', ?, ?, '[]', ?, 'text', 'ai', ?)`)
    .run(cq, org, pid, 'After booking, the patient sees a confirmation message and the booking is listed in My bookings', 'Should the price be shown?', 'Yes, the price 50 000₮.', now());
  const rid = `CQ-${cq.slice(0, 8)}`;

  // three promises from the buyer's own words, waiting for approval; approving decides what is checked, not a result
  let pg = await c.get(`/p/${pid}/obligations`);
  assert.equal(pg.status, 200);
  for (const t of ['the patient sees a confirmation message', 'the booking is listed in My bookings', 'the price 50 000₮']) assert.ok(pg.body.includes(t), t);
  assert.match(pg.body, /Needs your approval · version 1/); assert.match(pg.body, /it is not a result/);
  assert.match(pg.body, /no independent expected value yet/, 'a stated price without a computed expectation is an open question');
  assert.match((await c.get(`/p/${pid}/review`)).body, /0 of 1 requirement\(s\) have approved promises/);
  const act = (what: string, version: string, f: Record<string, string> = {}) => c.post(`/p/${pid}/obligations/${encodeURIComponent(rid)}${what}`, { version, ...f });
  await c.get(`/p/${pid}/obligations`);
  assert.equal((await act('/approve', '7')).status, 409, 'decisions are made on the version the buyer saw');
  assert.equal((await act('/approve', '1')).status, 303);
  pg = await c.get(`/p/${pid}/obligations`); assert.match(pg.body, /Approved · version 2/); assert.match(pg.body, /approved for checking/);
  assert.match((await c.get(`/p/${pid}/review`)).body, /1 of 1 requirement\(s\) have approved promises/);

  // an approved AI check for this requirement is discarded when the promises change
  db.prepare(`INSERT INTO plan_proposals (id, org_id, project_id, state, cases_json, rejected_json, approved_json, cost_micros, created_at) VALUES (?, ?, ?, 'approved', '[]', '[]', ?, 0, ?)`)
    .run(newId(), org, pid, JSON.stringify([{ id: 'AI1', requirementIds: [rid], title: 'book', steps: [], assertions: [] }]), now());
  assert.equal((await act(`/${encodeURIComponent(rid + '.2')}/edit`, '2', { text: 'the booking appears in My bookings with its time', when: 'after booking', actor: 'patient' })).status, 303);
  pg = await c.get(`/p/${pid}/obligations`); assert.match(pg.body, /Needs your approval · version 3/); assert.match(pg.body, /your edit/);
  assert.equal((db.prepare(`SELECT state FROM plan_proposals WHERE project_id = ?`).get(pid) as { state: string }).state, 'discarded');
  assert.ok(db.prepare(`SELECT 1 FROM audit WHERE action = 'checks.invalidated'`).get());

  // the buyer's own words cannot be rejected; an added suggestion can
  assert.equal((await act(`/${encodeURIComponent(rid + '.1')}/reject`, '3')).status, 400);
  const v3 = db.prepare('SELECT * FROM obligation_versions WHERE project_id = ? AND version = 3').get(pid) as { obligations_json: string; statuses_json: string };
  const obs = JSON.parse(v3.obligations_json); obs.push({ id: `${rid}.4`, requirementId: rid, span: 'confirmation', text: 'a confirmation is shown', kind: 'visible', mandatory: true, evidence: 'browser', origin: 'coverage_review' });
  db.prepare(`INSERT INTO obligation_versions (id, project_id, org_id, requirement_id, version, statement_digest, obligations_json, statuses_json, state, created_at, note) SELECT ?, project_id, org_id, requirement_id, 4, statement_digest, ?, statuses_json, 'draft', ?, 'suggestion added' FROM obligation_versions WHERE project_id = ? AND version = 3`).run(newId(), JSON.stringify(obs), now(), pid);
  await c.get(`/p/${pid}/obligations`);
  assert.equal((await act(`/${encodeURIComponent(rid + '.4')}/reject`, '4')).status, 303);
  assert.equal((await act(`/${encodeURIComponent(rid + '.3')}/delegate`, '5')).status, 303);
  pg = await c.get(`/p/${pid}/obligations`); assert.match(pg.body, /asked from the developer/); assert.match(pg.body, /your developer was asked/);

  // the next plan carries the latest promises (the rejected suggestion left out)
  await c.get(`/p/${pid}/review`); assert.equal((await c.post(`/p/${pid}/start`, {})).status, 303);
  const plan = JSON.parse((db.prepare('SELECT plan_json FROM plans WHERE project_id = ? ORDER BY revision DESC LIMIT 1').get(pid) as { plan_json: string }).plan_json);
  assert.deepEqual(plan.obligations.map((o: { id: string }) => o.id), [`${rid}.1`, `${rid}.2`, `${rid}.3`]);
  assert.equal(plan.obligations[1].text, 'the booking appears in My bookings with its time');

  // the requirement's wording changes: compiled again as a new version that needs approval
  db.prepare('UPDATE clarifications SET answer = ? WHERE id = ?').run('No.', cq);
  pg = await c.get(`/p/${pid}/obligations`); assert.match(pg.body, /the requirement changed: compiled again/); assert.match(pg.body, /Needs your approval · version 7/);
  const acts = (db.prepare(`SELECT action FROM audit WHERE action LIKE 'obligations.%'`).all() as { action: string }[]).map((x) => x.action);
  assert.ok(acts.includes('obligations.approved') && acts.includes('obligations.changed'));
});

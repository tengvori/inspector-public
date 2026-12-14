// Default-deny data changes at run time (directive 2026-12-14 §3–5), deterministic, no model. Every request below is
// counted by the target, so "refused" means it never arrived. A missing write grant, an approved path with another
// record, a request without the namespace, another role, an expired or revoked approval, a GET address that is an
// action, a WebSocket, a data change while discovering pages and a 307 redirect to another address are all refused or
// reported, and the check they belong to is unconfirmed — never a finding about the software.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify, type InspectionPlan, type ScopeGrant, type TestCase, type WriteGrant } from '@tengvori/core';
import { runJob } from '../executor.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-writes-'));
const hits: Record<string, number> = {};
let srv: Server, origin = '';
const hit = (k: string) => { hits[k] = (hits[k] ?? 0) + 1; };
const page = (body: string) => `<!doctype html><html><body><h1>Clinic</h1>${body}<p id="out"></p></body></html>`;
const send = (script: string, label = 'Save') => page(`<button id="b">${label}</button><script>document.getElementById('b').onclick = async () => { const r = await ${script}; document.getElementById('out').textContent = r.ok ? 'Saved' : 'Not saved'; };</script>`);
const post = (path: string, body: Record<string, unknown>) => `fetch('${path}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} })`;
before(async () => {
  srv = createServer((q, s) => {
    const u = new URL(q.url ?? '/', 'http://x');
    if (q.method !== 'GET') { hit(`${q.method} ${u.pathname}`); if (u.pathname === '/api/move') { s.writeHead(307, { location: '/api/elsewhere' }); return s.end(); } s.writeHead(200, { 'content-type': 'application/json' }); return s.end('{"ok":true}'); }
    const html = (b: string) => { s.writeHead(200, { 'content-type': 'text/html' }); s.end(b); };
    if (u.pathname === '/book') return html(send(post('/api/bookings', { slot: '09:00', name: 'Tengvori Test' })));
    if (u.pathname === '/book-other') return html(send(post('/api/bookings', { slot: '13:00', name: 'Tengvori Test' })));
    if (u.pathname === '/book-record') return html(send(post('/api/bookings', { slot: '09:00', bookingId: 7 })));
    if (u.pathname === '/note') return html(send(post('/api/notes', { text: 'Real customer note' })));
    if (u.pathname === '/move') return html(send(post('/api/move', { slot: '09:00' })));
    if (u.pathname === '/ws') return html(page(`<script>const w = new WebSocket('ws://' + location.host + '/live'); w.onopen = () => w.send('delete everything'); w.onerror = () => { document.getElementById('out').textContent = 'socket closed'; };</script><p>Live</p>`));
    if (u.pathname === '/links') return html(page('<a href="/items/5/delete">Open item</a>'));
    if (u.pathname === '/items/5/delete') { hit('GET /items/5/delete'); return html(page('<p>Deleted</p>')); }
    if (u.pathname === '/beacon') return html(page(`<script>fetch('/api/last-seen', { method: 'POST' });</script><p>Home</p>`));
    html(page('<a href="/beacon">Beacon</a>'));
  });
  srv.on('upgrade', (_q, sock) => { hit('WEBSOCKET /live'); sock.destroy(); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); origin = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });

const wg = (o: Partial<WriteGrant> = {}): WriteGrant => ({ id: 'W1', environment: 'local_fixture', origin, method: 'POST', path: '/api/bookings', operation: 'book a test slot', fields: { slot: ['09:00'] },
  maxCount: 5, expiresAt: new Date(Date.now() + 864e5).toISOString(), approvedBy: 'buyer', approvedAt: new Date().toISOString(), isolation: { confirmedAt: new Date().toISOString(), by: 'developer', statement: 'test database' }, ...o });
const grant = (writes: WriteGrant[] = [wg()], o: Partial<ScopeGrant> = {}): ScopeGrant => ({ id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 3, maxRequests: 200, maxSteps: 40, maxMinutes: 3,
  expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes, ...o });
const press = (path: string, o: Partial<TestCase> = {}): TestCase => ({ id: 'C', requirementIds: ['R1'], title: 'save', steps: [{ op: 'navigate', path }, { op: 'click', target: { role: 'button', name: 'Save' } }], assertions: [{ kind: 'textPresent', text: 'Saved' }], ...o });
const plan = (cases: TestCase[], o: Partial<InspectionPlan> = {}): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [{ id: 'R1', statement: 'Saving shows Saved', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }], ...o });
let n = 0;
const run = (g: ScopeGrant, p: InspectionPlan) => runJob({ grant: g, plan: p, startUrl: origin + '/', evidenceDir: join(dir, String(++n)) });
const unconfirmed = (p: InspectionPlan, o: Awaited<ReturnType<typeof run>>, why: RegExp) => {
  const r = verify(p, o).requirements[0]!;
  assert.notEqual(r.status, 'FAIL', 'never a finding'); assert.notEqual(r.status, 'PASS');
  assert.match(o.cases[0]!.unknownWrite ?? '', why);
};

test('an approved data change goes through, once per press, and is recorded for clean-up', async () => {
  const before = hits['POST /api/bookings'] ?? 0; const p = plan([press('/book')]);
  const o = await run(grant(), p);
  assert.equal(verify(p, o).requirements[0]!.status, 'PASS');
  assert.equal(hits['POST /api/bookings'], before + 1);
  assert.deepEqual(o.writesUsed?.map((x) => x.grant), ['W1']);
});

test('missing write grant: nothing is sent and the check is unconfirmed', async () => {
  const before = hits['POST /api/bookings'] ?? 0; const p = plan([press('/book')]);
  const o = await run(grant([]), p);
  assert.equal(hits['POST /api/bookings'] ?? 0, before, 'never reached the target');
  unconfirmed(p, o, /no approved data change covers POST \/api\/bookings/);
});

test('an approved path with another record, an unconstrained record field or another endpoint is refused', async () => {
  for (const [path, why] of [['/book-other', /field "slot" names "13:00"/], ['/book-record', /field "bookingId" names a record/], ['/note', /no approved data change covers POST \/api\/notes/]] as const) {
    const before = { ...hits }; const p = plan([press(path)]);
    const o = await run(grant(), p);
    assert.deepEqual(hits, before, `${path}: nothing arrived`);
    unconfirmed(p, o, why);
  }
});

test('a namespace grant refuses a request without the namespace; a grant for another role or an expired one covers nothing', async () => {
  const p = plan([press('/note')]); const before = hits['POST /api/notes'] ?? 0;
  unconfirmed(p, await run(grant([wg({ path: '/api/notes', fields: undefined, namespace: 'Tengvori Test' })]), p), /does not carry the approved test-data namespace/);
  const b = plan([press('/book')]);
  unconfirmed(b, await run(grant([wg({ role: 'staff' })]), b), /no approved data change/);
  unconfirmed(b, await run(grant([wg({ expiresAt: new Date(Date.now() - 1000).toISOString() })]), b), /no approved data change/);
  assert.equal(hits['POST /api/notes'] ?? 0, before);
});

test('a revoked scope grant stops the job before anything is sent', async () => {
  const before = hits['POST /api/bookings'] ?? 0; const p = plan([press('/book')]);
  await assert.rejects(run(grant(undefined, { revoked: true }), p), /grant revoked/);
  await assert.rejects(run(grant(undefined, { expiresAt: new Date(Date.now() - 1000).toISOString() }), p), /expired/);
  assert.equal(hits['POST /api/bookings'] ?? 0, before);
});

test('GET is not assumed harmless: a link that reads as an action is never opened', async () => {
  const before = hits['GET /items/5/delete'] ?? 0;
  const p = plan([{ id: 'C', requirementIds: ['R1'], title: 'open', steps: [{ op: 'navigate', path: '/links' }, { op: 'click', target: { role: 'link', name: 'Open item' } }], assertions: [{ kind: 'textPresent', text: 'Deleted' }] }]);
  const o = await run(grant(), p);
  assert.equal(hits['GET /items/5/delete'] ?? 0, before);
  assert.ok(o.writesBlocked?.some((x) => x.method === 'GET' && /reads as an action/.test(x.why ?? '')));
  assert.notEqual(verify(p, o).requirements[0]!.status, 'PASS');
});

test('WebSocket connections are refused and reported', async () => {
  const before = hits['WEBSOCKET /live'] ?? 0;
  const p = plan([{ id: 'C', requirementIds: ['R1'], title: 'live', steps: [{ op: 'navigate', path: '/ws' }], assertions: [{ kind: 'textPresent', text: 'Live' }] }]);
  const o = await run(grant(), p);
  assert.equal(hits['WEBSOCKET /live'] ?? 0, before, 'the socket never reached the target');
  assert.ok(o.writesBlocked?.some((x) => x.method === 'WEBSOCKET'));
});

test('no data change is sent while discovering pages, even with write grants', async () => {
  const before = hits['POST /api/last-seen'] ?? 0;
  const o = await run(grant([wg({ path: '/api/last-seen', fields: undefined, namespace: 'x' })]), plan([], { websiteCheck: { enabled: true, viewports: [] } }));
  assert.equal(hits['POST /api/last-seen'] ?? 0, before);
  assert.ok(o.writesBlocked?.some((x) => /discovering pages/.test(x.why ?? '')));
});

test('a 307 redirect that would re-send an approved change to another address is never followed; the check is unconfirmed', async () => {
  const p = plan([press('/move')]); const before = hits['POST /api/elsewhere'] ?? 0;
  const o = await run(grant([wg({ path: '/api/move' })]), p);
  assert.equal(hits['POST /api/elsewhere'] ?? 0, before, 'the re-sent change never reached the target');
  unconfirmed(p, o, /after a redirect/);
  assert.ok(o.writesBlocked?.some((x) => /redirected data change/.test(x.why ?? '')));
});

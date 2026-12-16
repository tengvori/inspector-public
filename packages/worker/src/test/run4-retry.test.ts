// Run 4 P0-B (independent audit): a failed check was re-run to show it reproduces, and the re-run repeated the case's
// data changes — a duplicate-booking FAIL left four bookings instead of two. A case that changes data is now re-run only
// after a verified reset of an approved test environment; without one the first attempt stands alone and the report says
// why. Synthetic booking, cancellation, inventory, order and delayed-failure workflows count every data change.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify, type Assertion, type InspectionPlan, type ScopeGrant, type StateControl, type TestCase, type WriteGrant } from '@tengvori/core';
import { runJob } from '../executor.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-run4-retry-'));
let srv: Server, origin = '';
const SEED = { stock: 5, bookings: [] as number[], orders: [] as number[], cancelled: [] as number[] };
let db = structuredClone(SEED); const writes = new Map<string, number>(); let seq = 0;
const page = (b: string) => `<!doctype html><html><body><h1>Shop</h1>${b}</body></html>`;
const form = (action: string, label: string) => page(`<form method="post" action="${action}"><input type="hidden" name="x" value="1"><button>${label}</button></form>`);

before(async () => {
  srv = createServer(async (q, s) => {
    const u = new URL(q.url ?? '/', 'http://x');
    const html = (b: string, st = 200) => { s.writeHead(st, { 'content-type': 'text/html; charset=utf-8' }); s.end(b); };
    if (u.pathname === '/__state') { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify({ seed: 'shop-v1', ...db })); }
    if (q.method === 'POST') {
      for await (const _ of q) { /* drain */ }
      if (u.pathname === '/__reset') { db = structuredClone(SEED); s.writeHead(204); return s.end(); }
      writes.set(u.pathname, (writes.get(u.pathname) ?? 0) + 1);
      // every workflow changes data and then answers with nothing that confirms it, so confirmationShown fails
      if (u.pathname === '/book') { db.bookings.push(++seq); return html(page('<p>Opening hours 8 to 8</p>')); }
      if (u.pathname === '/unbook') { db.cancelled.push(1); return html(page('<p>Opening hours 8 to 8</p>')); }
      if (u.pathname === '/take') { db.stock--; return html(page('<p>Opening hours 8 to 8</p>')); }
      if (u.pathname === '/order') { db.orders.push(++seq); return html(page('<p>Opening hours 8 to 8</p>')); }
      // the record is written, then the request fails late
      if (u.pathname === '/order-late-fail') { db.orders.push(++seq); await new Promise((r) => setTimeout(r, 300)); return html(page('<p role="alert">Something went wrong</p>'), 500); }
      s.writeHead(404); return s.end();
    }
    const m = u.pathname.match(/^\/f(\/[\w-]+)$/); if (m) return html(form(m[1]!, 'Go'));
    html(page('<p>Home</p>'));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); origin = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });

const at = () => new Date().toISOString();
const wg = (path: string): WriteGrant => ({ id: `W${path}`, environment: 'local_fixture', origin, method: 'POST', path, operation: 'test change', fields: { x: ['1'] },
  maxCount: 10, expiresAt: new Date(Date.now() + 864e5).toISOString(), approvedBy: 'buyer', approvedAt: at(), isolation: { confirmedAt: at(), by: 'developer', statement: 'test database' } });
const grant = (paths: string[], reset = false): ScopeGrant => ({ id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 3, maxRequests: 200, maxSteps: 40, maxMinutes: 3,
  expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: paths.map(wg), ...(reset ? { stateReset: true } : {}) });
let n = 0;
const run = async (path: string, presses: number, a: Assertion, state?: StateControl) => {
  db = structuredClone(SEED); writes.clear(); seq = 0;
  const steps: TestCase['steps'] = [];
  for (let i = 0; i < presses; i++) steps.push({ op: 'navigate', path: `/f${path}` }, { op: 'click', target: { role: 'button', name: 'Go' } });
  const p: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases: [{ id: 'C', requirementIds: ['R1'], title: path, steps, assertions: [a] }], syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
    requirements: [{ id: 'R1', statement: 'The action is confirmed', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }], ...(state ? { state } : {}) };
  const o = await runJob({ grant: grant([path], !!state), plan: p, startUrl: origin + '/', evidenceDir: join(dir, String(++n)), ...(state ? { stateToken: 't' } : {}) });
  return { o, v: verify(p, o).requirements[0]!, sent: writes.get(path) ?? 0, db };
};

for (const [path, presses, label] of [['/book', 1, 'booking'], ['/unbook', 1, 'cancellation'], ['/take', 1, 'inventory'], ['/order', 1, 'order creation'], ['/book', 2, 'a repeated booking']] as const) {
  test(`${label}: a failed confirmation is not reproduced by changing data again (no verified reset)`, async () => {
    const r = await run(path, presses, { kind: 'confirmationShown' });
    assert.equal(r.v.status, 'FAIL', r.v.reason);
    assert.equal(r.sent, presses, `exactly ${presses} data change(s) for one attempt, no automatic replay`);
    assert.equal(r.o.cases.length, 1, 'one attempt'); assert.match(r.o.cases[0]!.reproduction ?? '', /not re-run: the case changes data/);
    assert.match(r.v.reason, /failed \(not re-run: the case changes data/);
  });
}

test('a delayed failure that still wrote the order: no replay, one order', async () => {
  const r = await run('/order-late-fail', 1, { kind: 'confirmationShown' });
  assert.equal(r.sent, 1); assert.equal(r.db.orders.length, 1);
  assert.notEqual(r.v.status, 'PASS');
});

test('with a verified reset (seed check) the failure is reproduced on a clean seed, and the reset restores it afterwards', async () => {
  const state: StateControl = { resetPath: '/__reset', verifyPath: '/__state', verifyExpect: ['"seed":"shop-v1"', '"stock":5'], mode: 'after_changes' };
  const r = await run('/take', 1, { kind: 'confirmationShown' }, state);
  assert.equal(r.o.cases.length, 2, 'reproduced after a verified reset'); assert.equal(r.v.status, 'FAIL'); assert.match(r.v.reason, /reproduced on an identical re-run/);
  assert.equal(r.sent, 2, 'one change per attempt, each on a fresh seed');
  assert.equal(r.db.stock, 5, 'the final clean-up restored the seed');
});

test('a reset without a seed check is not enough to replay data changes', async () => {
  const state: StateControl = { resetPath: '/__reset', verifyPath: '/__state', mode: 'after_changes' };
  const r = await run('/order', 1, { kind: 'confirmationShown' }, state);
  assert.equal(r.o.cases.length, 1); assert.equal(r.sent, 1); assert.match(r.o.cases[0]!.reproduction ?? '', /no seed check/);
});

test('a read-only case is still re-run to show the failure reproduces', async () => {
  db = structuredClone(SEED); writes.clear();
  const p: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases: [{ id: 'C', requirementIds: ['R1'], title: 'read', steps: [{ op: 'navigate', path: '/' }], assertions: [{ kind: 'textPresent', text: 'Price list' }] }], syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
    requirements: [{ id: 'R1', statement: 'The home page shows the price list', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }] };
  const o = await runJob({ grant: grant([]), plan: p, startUrl: origin + '/', evidenceDir: join(dir, 'ro') });
  assert.equal(o.cases.length, 2); assert.equal(verify(p, o).requirements[0]!.status, 'FAIL'); assert.equal(writes.size, 0);
});

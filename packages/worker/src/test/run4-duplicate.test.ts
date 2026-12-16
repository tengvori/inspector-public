// Run 4 P0 (independent audit, ChatGPT): duplicateRefused passed when the repeated booking answered 401, 429, 500 or 503,
// even when a second booking had been created. An error answer is not evidence of a business rule. Reproduces every
// reported case first, then the evidence-based rules: with an approved read-only record view the records decide (two
// records = FAIL whatever the answer); without it only a refusal that says the record is taken passes; authentication,
// permission, rate-limit, server, infrastructure and network failures are never a refusal; a bare 409/422 is not proof;
// a first action that failed leaves no valid prerequisite; idempotent acceptance and late writes are handled.
// Synthetic server written for this test (no fixture strings shared with the independent review).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify, type Assertion, type InspectionPlan, type RecordWatch, type ScopeGrant, type TestCase, type WriteGrant } from '@tengvori/core';
import { runJob, matchRecords } from '../executor.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-run4-dup-'));
let srv: Server, origin = '';
type Rec = { ref: number; resource: string; day: string; time: string; owner: string };
let records: Rec[] = []; let seq = 100;
const page = (body: string) => `<!doctype html><html><body><h1>Studio</h1>${body}</body></html>`;
/** How the repeated POST behaves, by path: [first answer, second answer, does the second create a record, late write ms] */
type Mode = { second: number; text?: string; creates: boolean; lateMs?: number; idem?: boolean; dropSecond?: boolean; firstFails?: number };
const MODES: Record<string, Mode> = {
  '/m/err500-created': { second: 500, text: 'Internal Server Error', creates: true },
  '/m/err401-created': { second: 401, text: 'Sign in again', creates: true },
  '/m/err429-created': { second: 429, text: 'Too many requests, sorry', creates: true },
  '/m/err503-created': { second: 503, text: 'Service unavailable', creates: true },
  '/m/err500': { second: 500, text: 'Internal Server Error, sorry', creates: false },
  '/m/err401': { second: 401, text: 'Access denied', creates: false },
  '/m/err403': { second: 403, text: 'Forbidden', creates: false },
  '/m/err429': { second: 429, text: 'Too many requests', creates: false },
  '/m/err503': { second: 503, text: 'Service unavailable', creates: false },
  '/m/refuse409': { second: 409, text: 'That room is already reserved for this time', creates: false },
  '/m/refuse-mn': { second: 200, text: 'Энэ өрөө энэ цагт аль хэдийн захиалагдсан байна', creates: false },
  '/m/bare409': { second: 409, creates: false },
  '/m/bare422': { second: 422, text: 'Invalid request', creates: false },
  '/m/refuse409-created': { second: 409, text: 'That room is already reserved for this time', creates: true },
  '/m/silent-created': { second: 200, text: 'Opening hours 8 to 8', creates: true },
  '/m/idempotent': { second: 200, text: 'Reservation confirmed', creates: false, idem: true },
  '/m/late': { second: 409, text: 'That room is already reserved for this time', creates: true, lateMs: 700 },
  '/m/network': { second: 0, creates: false, dropSecond: true },
  '/m/network-created': { second: 0, creates: true, dropSecond: true },
  '/m/first-fails': { second: 409, text: 'That room is already reserved for this time', creates: false, firstFails: 500 },
};
const seen = new Map<string, number>();
const add = () => records.push({ ref: ++seq, resource: 'Room B', day: '2026-12-20', time: '09:00', owner: 'test-owner' });

before(async () => {
  srv = createServer(async (q, s) => {
    const u = new URL(q.url ?? '/', 'http://x');
    const html = (b: string, status = 200) => { s.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); s.end(b); };
    if (u.pathname === '/records') { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify({ data: { items: records } })); }
    if (q.method === 'POST') {
      for await (const _ of q) { /* drain */ }
      const m = MODES[u.pathname]; if (!m) { s.writeHead(404); return s.end(); }
      const n = (seen.get(u.pathname) ?? 0) + 1; seen.set(u.pathname, n);
      if (n === 1) {
        if (m.firstFails) return html(page('<p role="alert">Something went wrong</p>'), m.firstFails);
        add(); return html(page(`<p role="status">Reservation confirmed: Room B at 09:00 (ref ${seq})</p>`));
      }
      if (m.creates) { if (m.lateMs) setTimeout(add, m.lateMs); else add(); }
      if (m.dropSecond) return q.socket.destroy();
      if (m.idem) return html(page(`<p role="status">${m.text} (ref ${seq})</p>`));
      return html(page(m.text ? `<p role="${m.second >= 400 ? 'alert' : 'status'}">${m.text}</p>` : ''), m.second);
    }
    if (u.pathname.startsWith('/form/')) return html(page(`<form method="post" action="${u.pathname.slice(5)}"><input type="hidden" name="room" value="B"><button>Reserve Room B 09:00</button></form>`));
    html(page('<p>Home</p>'));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); origin = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });

const at = () => new Date().toISOString();
const wg = (path: string): WriteGrant => ({ id: `W${path}`, environment: 'local_fixture', origin, method: 'POST', path, operation: 'reserve a test room', fields: { room: ['B'] },
  maxCount: 5, expiresAt: new Date(Date.now() + 864e5).toISOString(), approvedBy: 'buyer', approvedAt: at(), isolation: { confirmedAt: at(), by: 'developer', statement: 'test database' } });
const grant = (path: string): ScopeGrant => ({ id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 3, maxRequests: 200, maxSteps: 40, maxMinutes: 3,
  expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: [wg(path)] });
const WATCH: RecordWatch = { path: '/records', match: { resource: 'Room B', day: '2026-12-20', time: '09:00', owner: 'test-owner' }, idField: 'ref' };
let n = 0;
const run = async (path: string, watch: boolean, kind: 'duplicateRefused' | 'duplicateWarningShown' = 'duplicateRefused') => {
  records = []; seen.clear(); seq = 100;
  const btn = { op: 'click' as const, target: { role: 'button' as const, name: 'Reserve Room B 09:00' } };
  const a: Assertion = kind === 'duplicateWarningShown' ? { kind } : watch ? { kind: 'duplicateRefused', records: WATCH } : { kind: 'duplicateRefused' };
  const c: TestCase = { id: 'C', requirementIds: ['R1'], title: 'reserve twice', steps: [{ op: 'navigate', path: `/form${path}` }, btn, { op: 'navigate', path: `/form${path}` }, btn], assertions: [a] };
  const p: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases: [c], syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
    requirements: [{ id: 'R1', statement: 'The same room cannot be reserved twice for the same time', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }] };
  const o = await runJob({ grant: grant(path), plan: p, startUrl: origin + '/', evidenceDir: join(dir, String(++n)) });
  const r = o.cases[0]!.assertions[0]!;
  return { observed: r.observed, detail: r.detail, status: verify(p, o).requirements[0]!.status, records: records.length };
};

// ── 1. the independent review's cases, reproduced: before run 4 every one of these was PASS ──
for (const code of ['500', '401', '429', '503']) {
  test(`reported case: a second record created, then HTTP ${code} — never PASS without a record view, FAIL with one`, async () => {
    const blind = await run(`/m/err${code}-created`, false);
    assert.equal(blind.records, 2, 'the fixture really created two records');
    assert.notEqual(blind.status, 'PASS', blind.detail); assert.equal(blind.observed, null); assert.match(blind.detail, /unrelated reason/);
    const seen = await run(`/m/err${code}-created`, true);
    assert.equal(seen.status, 'FAIL', seen.detail); assert.equal(seen.observed, false);
    assert.match(seen.detail, /second matching record exists .*1 after it, 2 after the repeat; record 101 then 102\) although .*HTTP /);
  });
}

// ── 2. an unrelated failure with no second record is still not proof of the rule ──
for (const [path, kind] of [['/m/err500', 'application error'], ['/m/err401', 'authentication failure'], ['/m/err403', 'permission failure'], ['/m/err429', 'rate limiting'], ['/m/err503', 'infrastructure failure']] as const) {
  test(`no second record but ${kind}: INCONCLUSIVE with and without a record view, and says why`, async () => {
    for (const watch of [false, true]) {
      const r = await run(path, watch);
      assert.equal(r.observed, null, r.detail); assert.equal(r.status, 'INCONCLUSIVE', r.detail); assert.ok(r.detail.includes(kind), r.detail);
    }
  });
}

test('a generic error page ("Internal Server Error, sorry") is not a duplicate refusal', async () => {
  const r = await run('/m/err500', false);
  assert.doesNotMatch(r.detail, /application refused the repeated action/);
});

// ── 3. legitimate prevention still passes ──
test('a business refusal that says the record is taken passes only on the record counts; without them it is undecided', async () => {
  const blind = await run('/m/refuse409', false);
  assert.equal(blind.status, 'INCONCLUSIVE', blind.detail); assert.match(blind.detail, /duplicate warning \("That room is already reserved.*no record list was approved.*not verified/);
  const seen = await run('/m/refuse409', true);
  assert.equal(seen.status, 'PASS', seen.detail); assert.match(seen.detail, /refused .*HTTP 409 \(a business answer\).*no second record exists \(matching records 0 before the first action, 1 after it, 1 after the repeat\)/);
});

test('a Mongolian refusal answered with HTTP 200 passes', async () => {
  const r = await run('/m/refuse-mn', true);
  assert.equal(r.status, 'PASS', r.detail); assert.match(r.detail, /no second record|without creating a second record/);
});

test('idempotent handling (accepted again, the same reservation, no new record) passes only on record evidence', async () => {
  const seen = await run('/m/idempotent', true);
  assert.equal(seen.status, 'PASS', seen.detail); assert.match(seen.detail, /accepted without creating a second record/);
  const blind = await run('/m/idempotent', false);
  assert.equal(blind.status, 'INCONCLUSIVE', blind.detail); assert.match(blind.detail, /same reference was confirmed again.*idempotent/);
});

// ── 4. a bare 409/422 is not proof by itself ──
test('a bare 409 or a 422 that does not say the record is taken: INCONCLUSIVE without a record view', async () => {
  for (const path of ['/m/bare409', '/m/bare422']) {
    const r = await run(path, false);
    assert.equal(r.observed, null, r.detail); assert.match(r.detail, /whether a second record was created is unknown/);
  }
  const seen = await run('/m/bare409', true);
  assert.equal(seen.status, 'PASS', seen.detail);   // the record view shows no second record and the answer was a business refusal
});

// ── 5. a refusal message while a second record is created anyway, a silent duplicate, and a late write ──
test('"already reserved" shown but a second record was created anyway: FAIL with a record view', async () => {
  const r = await run('/m/refuse409-created', true);
  assert.equal(r.status, 'FAIL', r.detail); assert.match(r.detail, /second matching record exists/);
});

test('a duplicate accepted with no notification at all: FAIL with a record view, never PASS without one', async () => {
  assert.equal((await run('/m/silent-created', true)).status, 'FAIL');
  assert.notEqual((await run('/m/silent-created', false)).status, 'PASS');
});

test('delayed persistence: the second record appears after the refusal answered; it is caught on the re-read', async () => {
  const r = await run('/m/late', true);
  assert.equal(r.status, 'FAIL', r.detail); assert.match(r.detail, /2 after the repeat/);
});

// ── 6. no answer at all, and a first action that never succeeded ──
test('the repeated request gets no answer (connection dropped): INCONCLUSIVE, or FAIL when a second record exists', async () => {
  const blind = await run('/m/network', false);
  assert.notEqual(blind.status, 'PASS', blind.detail);
  const created = await run('/m/network-created', true);
  assert.equal(created.status, 'FAIL', created.detail);
});

test('the first reservation failed: the duplicate check has no valid prerequisite (INCONCLUSIVE, never PASS)', async () => {
  for (const watch of [false, true]) {
    const r = await run('/m/first-fails', watch);
    assert.equal(r.observed, null, r.detail); assert.equal(r.status, 'INCONCLUSIVE'); assert.match(r.detail, /first action (did not go through|created no matching record)/);
  }
});

// ── 7. the record matcher: the right entity, date, time, resource and owner only ──
test('matchRecords counts only records with every identifying value, nested anywhere, case and space tolerant', () => {
  const body = { page: 1, items: [{ id: 1, room: 'B', time: '09:00' }, { id: 2, room: ' b ', time: '09:00' }, { id: 3, room: 'B', time: '10:00' }, { id: 4, room: 'C', time: '09:00' }], other: { list: [{ id: 5, room: 'B', time: '09:00', owner: 'x' }] } };
  const r = matchRecords(body, { path: '/x', match: { room: 'B', time: '09:00' } });
  assert.equal(r.count, 3); assert.deepEqual(r.ids, ['1', '2', '5']);
  assert.equal(matchRecords(body, { path: '/x', match: { room: 'B', time: '09:00', owner: 'x' } }).count, 1);
  assert.equal(matchRecords({ room: 'B', time: '09:00' }, { path: '/x', match: { room: 'B' } }).count, 0);   // a lone object is not a record list
});

// ── 8. the guided template end to end on the synthetic booking site: v1 allows double booking, v2 refuses it ──
test('guided duplicate template with a record list: v1 double booking FAILS on the records, v2 refusal passes', async () => {
  const { startFixture, bookingWriteGrants } = await import('@tengvori/fixture-booking-app' as string) as { startFixture(o: { version: number }): Promise<{ origin: string; close(): Promise<void> }>; bookingWriteGrants(o: string): WriteGrant[] };
  const { compileTemplate } = await import('@tengvori/core');
  for (const version of [1, 2]) {
    const fx = await startFixture({ version });
    try {
      const values = { patientName: 'Test Patient', patientEmail: 'patient@example.test' };
      const k = compileTemplate('duplicate_prevention', { path: '/book', button: 'Confirm booking', fills: 'Full name = patientName; Email = patientEmail; Time = 09:00', recordsPath: '/api/bookings', recordsMatch: 'slot = 09:00; status = booked' }, 'C', 'R1', values);
      assert.deepEqual(k.assertions, [{ kind: 'duplicateRefused', records: { path: '/api/bookings', match: { slot: '09:00', status: 'booked' } } }]);
      const p: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases: [k], syntheticValues: values, websiteCheck: { enabled: false, viewports: [] },
        requirements: [{ id: 'R1', statement: 'A time cannot be booked twice', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }] };
      const g: ScopeGrant = { id: 'G', version: 1, origins: [fx.origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 5, maxRequests: 200, maxSteps: 60, maxMinutes: 3,
        expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: bookingWriteGrants(fx.origin) };
      const o = await runJob({ grant: g, plan: p, startUrl: fx.origin + '/', evidenceDir: join(dir, `fx${version}`) });
      const r = o.cases[0]!.assertions[0]!; const st = verify(p, o).requirements[0]!.status;
      if (version === 1) { assert.equal(st, 'FAIL', r.detail); assert.match(r.detail, /second matching record exists/); }
      // v2 needs a token for /api/bookings: the record list cannot be read, so prevention is not verified (P0-A)
      else { assert.equal(st, 'INCONCLUSIVE', r.detail); assert.match(r.detail, /no longer available.*could not be read.*not verified/); }
      // the warning template checks the message only: v2 warns, v1 confirms the second booking again
      const kw = compileTemplate('duplicate_warning', { path: '/book', button: 'Confirm booking', fills: 'Full name = patientName; Email = patientEmail; Time = 09:00' }, 'W', 'R1', values);
      const pw: InspectionPlan = { ...p, cases: [kw] };
      const fxw = await startFixture({ version });
      try {
        const gw: ScopeGrant = { ...g, origins: [fxw.origin], writes: bookingWriteGrants(fxw.origin) };
        const ow = await runJob({ grant: gw, plan: pw, startUrl: fxw.origin + '/', evidenceDir: join(dir, `fxw${version}`) });
        assert.equal(verify(pw, ow).requirements[0]!.status, version === 2 ? 'PASS' : 'FAIL', ow.cases[0]!.assertions[0]!.detail);
      } finally { await fxw.close(); }
    } finally { await fx.close(); }
  }
});

// ── 9. run 4 P0-A, the audit's case: a duplicate warning while two records exist ──
test('P0-A: "already reserved" shown and two records exist — without a record list INCONCLUSIVE (never PASS), with it FAIL; the warning check alone passes', async () => {
  const blind = await run('/m/refuse409-created', false);
  assert.equal(blind.records, 2, 'the fixture really created two records');
  assert.equal(blind.status, 'INCONCLUSIVE', blind.detail); assert.match(blind.detail, /a warning does not show that no second record was created/);
  const seen = await run('/m/refuse409-created', true);
  assert.equal(seen.status, 'FAIL', seen.detail);
  const warn = await run('/m/refuse409-created', false, 'duplicateWarningShown');
  assert.equal(warn.status, 'PASS', warn.detail); assert.match(warn.detail, /warning only, not proof/);
});

test('P0-A: a record list that cannot be read never yields PASS', async () => {
  records = []; seen.clear(); seq = 100;
  const bad: RecordWatch = { path: '/no-such-list', match: { time: '09:00' } };
  const btn = { op: 'click' as const, target: { role: 'button' as const, name: 'Reserve Room B 09:00' } };
  const c: TestCase = { id: 'C', requirementIds: ['R1'], title: 'reserve twice', steps: [{ op: 'navigate', path: '/form/m/refuse409' }, btn, { op: 'navigate', path: '/form/m/refuse409' }, btn], assertions: [{ kind: 'duplicateRefused', records: bad }] };
  const p: InspectionPlan = { schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases: [c], syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
    requirements: [{ id: 'R1', statement: 'No double reservations', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }] };
  const o = await runJob({ grant: grant('/m/refuse409'), plan: p, startUrl: origin + '/', evidenceDir: join(dir, 'unreadable') });
  assert.equal(verify(p, o).requirements[0]!.status, 'INCONCLUSIVE'); assert.match(o.cases[0]!.assertions[0]!.detail, /could not be read/);
});

// ── 10. run 4 P0-B: a failed data-changing case is not replayed without a verified reset ──
test('P0-B: the FAIL is not reproduced by booking again — the fixture holds exactly two records, and the report says why', async () => {
  const r = await run('/m/refuse409-created', true);
  assert.equal(r.status, 'FAIL'); assert.equal(r.records, 2, 'no extra records from an automatic re-run');
});

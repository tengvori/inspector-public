// Wording-free checks and side-effect safety at run time (directive 2026-12-14b §2–3), real browser, no model.
// - confirmationShown: the application's own answer right after the action (status message, alert, dialog, live region,
//   confirming text), whatever its wording. It fails only when the action was accepted and nothing answered it; a
//   successful operation is never taken as the confirmation.
// - rowChanged: the acted record's row before and after the action, without assuming a word like "Booked".
// - a redirect after an approved change that leads to an address that acts is refused before the browser follows it.
// - GET is not assumed harmless: a read-only check that changed the data (seen by the approved state check) says nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verify, type Assertion, type InspectionPlan, type ScopeGrant, type TestCase, type WriteGrant } from '@tengvori/core';
import { runJob } from '../executor.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-answers-'));
const hits: Record<string, number> = {};
let booked = new Set<string>(); let visits = 0;
let srv: Server, origin = '';
const page = (body: string) => `<!doctype html><html><body><h1>Clinic</h1>${body}</body></html>`;
const form = (action: string, label: string) => `<form method="post" action="${action}"><input type="hidden" name="slot" value="09:00"><button>${label}</button></form>`;
const schedule = (stuck: boolean) => page(`<ul>${['09:00', '10:00'].map((t) => `<li>${t} ${booked.has(t) && !stuck ? 'Taken' : `Free ${form(stuck ? '/stuck/book' : '/schedule/book', `Book ${t}`)}`}</li>`).join('')}</ul>`);
before(async () => {
  srv = createServer(async (q, s) => {
    const u = new URL(q.url ?? '/', 'http://x');
    const html = (b: string, status = 200) => { s.writeHead(status, { 'content-type': 'text/html' }); s.end(b); };
    if (q.method === 'POST') {
      let body = ''; for await (const ch of q) body += ch;
      hits[`POST ${u.pathname}`] = (hits[`POST ${u.pathname}`] ?? 0) + 1;
      if (u.pathname === '/__reset') { booked = new Set(); visits = 0; s.writeHead(204); return s.end(); }
      if (u.pathname === '/book') return html(page('<p role="status">Your appointment is booked</p>'));
      if (u.pathname === '/book-silent') return html(page('<p></p><p>Clinic opening hours: 9 to 5</p>'));
      if (u.pathname === '/book-wrong') return html(page('<p role="status">Your appointment at 11:00 is booked</p>'));
      if (u.pathname === '/book-refused') return html(page('<p role="alert">Sorry, this time is already taken</p>'), 409);
      if (u.pathname === '/api/save') { s.writeHead(200, { 'content-type': 'application/json' }); return s.end('{"ok":true}'); }
      if (u.pathname === '/schedule/book' || u.pathname === '/stuck/book') { booked.add(new URLSearchParams(body).get('slot') ?? ''); s.writeHead(303, { location: u.pathname.startsWith('/stuck') ? '/stuck' : '/schedule' }); return s.end(); }
      if (u.pathname === '/api/go') { s.writeHead(303, { location: '/items/5/delete' }); return s.end(); }
      s.writeHead(404); return s.end();
    }
    hits[`GET ${u.pathname}`] = (hits[`GET ${u.pathname}`] ?? 0) + 1;
    if (u.pathname === '/__state') { s.writeHead(200, { 'content-type': 'application/json' }); return s.end(JSON.stringify({ booked: [...booked], visits })); }
    if (u.pathname === '/api/visit') { visits++; s.writeHead(200, { 'content-type': 'application/json' }); return s.end('{}'); }
    if (u.pathname === '/schedule') return html(schedule(false));
    if (u.pathname === '/stuck') return html(schedule(true));
    if (u.pathname.startsWith('/form')) return html(page(form(u.pathname.replace('/form', ''), 'Book 09:00')));
    if (u.pathname === '/toast') return html(page(`<div aria-live="polite" id="t"></div><button id="b">Save</button><script>document.getElementById('b').onclick = async () => { await fetch('/api/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"slot":"09:00"}' }); const t = document.getElementById('t'); t.textContent = 'Saved'; setTimeout(() => { t.textContent = ''; }, 30); };</script>`));
    if (u.pathname === '/profile') return html(page(`<p>Profile</p><script>fetch('/api/visit');</script>`));
    if (u.pathname === '/items/5/delete') return html(page('<p>Deleted</p>'));
    html(page('<p>Home</p>'));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); origin = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });

const at = () => new Date().toISOString();
const wg = (path: string): WriteGrant => ({ id: `W${path}`, environment: 'local_fixture', origin, method: 'POST', path, operation: 'book a test slot', fields: { slot: ['09:00'] },
  maxCount: 5, expiresAt: new Date(Date.now() + 864e5).toISOString(), approvedBy: 'buyer', approvedAt: at(), isolation: { confirmedAt: at(), by: 'developer', statement: 'test database' } });
const grant = (paths: string[], o: Partial<ScopeGrant> = {}): ScopeGrant => ({ id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 3, maxRequests: 200, maxSteps: 40, maxMinutes: 3,
  expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: paths.map(wg), ...o });
const kase = (path: string, label: string, assertions: Assertion[], after: TestCase['steps'] = []): TestCase => ({ id: 'C', requirementIds: ['R1'], title: 'act', steps: [{ op: 'navigate', path }, { op: 'click', target: { role: 'button', name: label } }, ...after], assertions });
const plan = (cases: TestCase[], o: Partial<InspectionPlan> = {}): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [{ id: 'R1', statement: 'A patient can book a free time and sees a confirmation', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' }], ...o });
let n = 0;
const run = (g: ScopeGrant, p: InspectionPlan) => runJob({ grant: g, plan: p, startUrl: origin + '/', evidenceDir: join(dir, String(++n)) });
const first = async (path: string, label: string, a: Assertion, writes: string[], after: TestCase['steps'] = []) => (await run(grant(writes), plan([kase(path, label, [a], after)]))).cases[0]!.assertions[0]!;

test('confirmationShown: a status message after the accepted action is the confirmation, whatever it says', async () => {
  const r = await first('/form/book', 'Book 09:00', { kind: 'confirmationShown' }, ['/book']);
  assert.equal(r.observed, true); assert.match(r.detail, /Your appointment is booked/);
});

test('confirmationShown: an accepted action with no answer fails; a successful operation is not a confirmation', async () => {
  const r = await first('/form/book-silent', 'Book 09:00', { kind: 'confirmationShown' }, ['/book-silent']);
  assert.equal(r.observed, false); assert.match(r.detail, /the action was accepted \(POST \/book-silent answered HTTP 200\) but no confirmation appeared/);
});

test('confirmationShown: what the application says while refusing the action is no confirmation', async () => {
  const r = await first('/form/book-refused', 'Book 09:00', { kind: 'confirmationShown' }, ['/book-refused']);
  assert.equal(r.observed, null); assert.match(r.detail, /the application refused the action \(POST \/book-refused answered HTTP 409\)/);
});

test('confirmationShown: without any accepted change a missing answer shows nothing', async () => {
  const r = await first('/form/nowhere', 'Book 09:00', { kind: 'confirmationShown' }, []);
  assert.equal(r.observed, null); assert.match(r.detail, /no data change was accepted/);
});

test('confirmationShown: a message that appears and vanishes before the check is still seen', async () => {
  const r = await first('/toast', 'Save', { kind: 'confirmationShown' }, ['/api/save']);
  assert.equal(r.observed, true); assert.match(r.detail, /"Saved"/);
});

test('rowChanged: the booked time reads differently afterwards, without assuming its wording', async () => {
  await fetch(origin + '/__reset', { method: 'POST' });
  const r = await first('/schedule', 'Book 09:00', { kind: 'rowChanged', row: '09:00' }, ['/schedule/book'], [{ op: 'navigate', path: '/schedule' }]);
  assert.equal(r.observed, true); assert.match(r.detail, /the row for "09:00" changed from "09:00 Free Book 09:00" to "09:00 Taken"/);
});

test('rowChanged: an accepted booking whose row still reads as free fails', async () => {
  await fetch(origin + '/__reset', { method: 'POST' });
  const r = await first('/stuck', 'Book 09:00', { kind: 'rowChanged', row: '09:00' }, ['/stuck/book'], [{ op: 'navigate', path: '/stuck' }]);
  assert.equal(r.observed, false); assert.match(r.detail, /still reads "09:00 Free Book 09:00"/);
});

test('a redirect after an approved change that leads to an address that acts is refused before the browser follows it', async () => {
  const before = hits['GET /items/5/delete'] ?? 0;
  const p = plan([kase('/form/api/go', 'Book 09:00', [{ kind: 'textPresent', text: 'Deleted' }])]);
  const o = await run(grant(['/api/go']), p);
  assert.equal(hits['GET /items/5/delete'] ?? 0, before, 'the action address was never opened');
  assert.match(o.cases[0]!.unknownWrite ?? '', /after a redirect .*reads as an action/);
  assert.notEqual(verify(p, o).requirements[0]!.status, 'FAIL'); assert.notEqual(verify(p, o).requirements[0]!.status, 'PASS');
});

test('GET is not assumed harmless: a read-only check whose page changed the data says nothing, and the change is reported', async () => {
  const p = plan([{ id: 'C', requirementIds: ['R1'], title: 'profile', steps: [{ op: 'navigate', path: '/profile' }], assertions: [{ kind: 'textPresent', text: 'Profile' }] }],
    { state: { resetPath: '/__reset', verifyPath: '/__state', mode: 'before_every_case' } });
  const o = await runJob({ grant: grant([], { stateReset: true }), plan: p, startUrl: origin + '/', evidenceDir: join(dir, String(++n)) });
  assert.equal(o.cases[0]!.assertions[0]!.observed, true, 'the page itself looked fine');
  assert.match(o.cases[0]!.stateChanged ?? '', /different data/);
  assert.ok(o.state?.unknownWrites?.some((w) => /sent no approved change/.test(w)));
  const r = verify(p, o).requirements[0]!;
  assert.notEqual(r.status, 'PASS'); assert.match(r.reason, /the data changed during a check that sent no approved change/);
});

test('phase 1 §3B: a confirmation that names another record does not confirm this action', async () => {
  const r = await first('/form/book-wrong', 'Book 09:00', { kind: 'confirmationShown' }, ['/book-wrong']);
  assert.equal(r.observed, false); assert.match(r.detail, /no confirmation appeared/);
});

test('phase 1 §3A: rowChanged passes only when the row now shows the promised state in the requirement words', async () => {
  await fetch(origin + '/__reset', { method: 'POST' });
  const ok = await first('/schedule', 'Book 09:00', { kind: 'rowChanged', row: '09:00', toState: ['taken'] }, ['/schedule/book'], [{ op: 'navigate', path: '/schedule' }]);
  assert.equal(ok.observed, true); assert.match(ok.detail, /now shows "taken"/);
  await fetch(origin + '/__reset', { method: 'POST' });
  const other = await first('/schedule', 'Book 09:00', { kind: 'rowChanged', row: '09:00', toState: ['cancelled'] }, ['/schedule/book'], [{ op: 'navigate', path: '/schedule' }]);
  assert.equal(other.observed, null, 'changed, but not to the named state: no proof either way'); assert.match(other.detail, /not to a state the requirement names/);
});

// Run 3 P0 (independent review: false passes). Founder decision: confirmation verification is stricter. A confirmation is
// something new after the accepted action, about the acted record, in words that say the action went through, and not a
// status label. A generic "Status: Booked" (the phase 5 kit's critical wrong pass), a neutral message, a message that was
// already on the page, or one about another record never passes; with an accepted change they make the check undecided
// (a person decides) and an accepted change with no answer at all fails. English and Mongolian, real browser, no model.
// Also the wording-free duplicate check: the repeated action must not go through.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileTemplate, verify, type Assertion, type InspectionPlan, type ScopeGrant, type TestCase, type WriteGrant } from '@tengvori/core';
import { runJob } from '../executor.js';

const dir = mkdtempSync(join(tmpdir(), 'tv-run3-confirm-'));
let srv: Server, origin = '';
const dupSeen = new Set<string>(); let taskClosed = false;
const page = (body: string) => `<!doctype html><html><body><h1>Clinic</h1>${body}</body></html>`;
const form = (action: string, label: string, pre = '') => page(`${pre}<form method="post" action="${action}"><input type="hidden" name="slot" value="09:00"><button>${label}</button></form>`);
/** POST answers: what the page says after the booking was accepted (HTTP 200) */
const ANSWER: Record<string, string> = {
  '/label': '<p role="status">Status: Booked</p>',
  '/label-mn': '<p role="status">Төлөв: Захиалсан</p>',
  '/neutral': '<p role="status">Request #57</p>',
  '/confirm-mn': '<p role="status">Таны цаг амжилттай захиалагдлаа</p>',
  '/dialog': '<dialog open>Your booking is confirmed</dialog>',
  '/inline': '<p>Thank you! Your appointment is confirmed.</p>',
  '/other-record': '<p role="status">Booked 11:00</p>',
  '/stale': '<p role="status">Booking confirmed</p>',
  '/silent': '<p>Opening hours: 9 to 5</p>',
};
before(async () => {
  srv = createServer(async (q, s) => {
    const u = new URL(q.url ?? '/', 'http://x');
    const html = (b: string, status = 200) => { s.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); s.end(b); };
    if (q.method === 'POST') {
      for await (const _ of q) { /* drain */ }
      if (u.pathname === '/__reset') { dupSeen.clear(); s.writeHead(204); return s.end(); }
      if (u.pathname in ANSWER) return html(page(ANSWER[u.pathname]!));
      // duplicates: the first booking goes through, the second is refused in the way the path says
      const first = !dupSeen.has(u.pathname); dupSeen.add(u.pathname);
      if (u.pathname === '/dup-409') return first ? html(page('<p role="status">Booked successfully</p>')) : html(page('<p role="alert">This time is already taken</p>'), 409);
      if (u.pathname === '/dup-mn') return html(page(first ? '<p role="status">Амжилттай захиалагдлаа</p>' : '<p role="status">Энэ цаг аль хэдийн захиалагдсан байна</p>'));
      if (u.pathname === '/dup-accepts') return html(page('<p role="status">Booked successfully</p>'));
      if (u.pathname === '/tasks/close') { taskClosed = true; s.writeHead(303, { location: '/tasks' }); return s.end(); }
      s.writeHead(404); return s.end();
    }
    // the stale page already shows a confirmation from an earlier booking before the action
    if (u.pathname === '/form/stale') return html(form('/stale', 'Book 09:00', '<p role="status">Booking confirmed</p>'));
    if (u.pathname.startsWith('/form/')) return html(form(u.pathname.slice(5), 'Book 09:00'));
    // the action's own label shares the promised state's stem: Close / Closed
    if (u.pathname === '/tasks') return html(page(`<ul><li>Task Alpha — ${taskClosed ? 'Closed' : 'Open'} <form method="post" action="/tasks/close"><button>Close Task Alpha</button></form></li></ul>`));
    html(page('<p>Home</p>'));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); origin = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => { srv.close(); rmSync(dir, { recursive: true, force: true }); });

const at = () => new Date().toISOString();
const wg = (path: string): WriteGrant => ({ id: `W${path}`, environment: 'local_fixture', origin, method: 'POST', path, operation: 'book a test slot', fields: { slot: ['09:00'] },
  maxCount: 5, expiresAt: new Date(Date.now() + 864e5).toISOString(), approvedBy: 'buyer', approvedAt: at(), isolation: { confirmedAt: at(), by: 'developer', statement: 'test database' } });
const grant = (paths: string[]): ScopeGrant => ({ id: 'G', version: 1, origins: [origin], environment: 'local_fixture', actionClass: 'synthetic_staging', maxPages: 3, maxRequests: 200, maxSteps: 40, maxMinutes: 3,
  expiresAt: new Date(Date.now() + 3600e3).toISOString(), revoked: false, allowLoopback: true, writes: paths.map(wg) });
const plan = (cases: TestCase[]): InspectionPlan => ({ schema: 'tengvori.plan/1', projectId: 'P', revision: 1, cases, syntheticValues: {}, websiteCheck: { enabled: false, viewports: [] },
  requirements: [{ id: 'R1', statement: 'After booking, the patient sees a confirmation', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' }] });
let n = 0;
const run = async (path: string, a: Assertion) => {
  const p = plan([{ id: 'C', requirementIds: ['R1'], title: 'book', steps: [{ op: 'navigate', path: `/form${path}` }, { op: 'click', target: { role: 'button', name: 'Book 09:00' } }], assertions: [a] }]);
  const o = await runJob({ grant: grant([path]), plan: p, startUrl: origin + '/', evidenceDir: join(dir, String(++n)) });
  return { r: o.cases[0]!.assertions[0]!, status: verify(p, o).requirements[0]!.status };
};
const confirm = (path: string) => run(path, { kind: 'confirmationShown' });

test('a generic status label after the accepted booking is not a confirmation (EN): undecided, never PASS', async () => {
  const { r, status } = await confirm('/label');
  assert.equal(r.observed, null); assert.match(r.detail, /"Status: Booked".*status label or does not say the action went through.*a person should decide/);
  assert.notEqual(status, 'PASS');
});

test('a generic status label is not a confirmation (MN): undecided, never PASS', async () => {
  const { r, status } = await confirm('/label-mn');
  assert.equal(r.observed, null); assert.match(r.detail, /Төлөв: Захиалсан/); assert.notEqual(status, 'PASS');
});

test('a new message that does not say the action went through is not a confirmation', async () => {
  const { r, status } = await confirm('/neutral');
  assert.equal(r.observed, null); assert.match(r.detail, /Request #57/); assert.notEqual(status, 'PASS');
});

test('legitimate confirmations still pass: Mongolian status message, dialog, inline contextual text', async () => {
  for (const [path, text] of [['/confirm-mn', 'Таны цаг амжилттай захиалагдлаа'], ['/dialog', 'Your booking is confirmed'], ['/inline', 'Thank you! Your appointment is confirmed.']]) {
    const { r } = await confirm(path!);
    assert.equal(r.observed, true, path); assert.ok(r.detail.includes(text!), `${path}: ${r.detail}`);
  }
});

test('a confirmation already on the page before the action is stale: the accepted booking had no answer and fails', async () => {
  const { r, status } = await confirm('/stale');
  assert.equal(r.observed, false); assert.match(r.detail, /no confirmation appeared/); assert.notEqual(status, 'PASS');
});

test('a confirmation about another record (11:00 after booking 09:00) does not confirm this action', async () => {
  const { r } = await confirm('/other-record');
  assert.notEqual(r.observed, true);
});

test('an accepted booking with nothing new to read fails', async () => {
  const { r } = await confirm('/silent');
  assert.equal(r.observed, false);
});

// duplicate prevention without known refusal wording (closes the run 2 gap in the guided path)
const dup = async (path: string, tpl = 'duplicate_prevention') => {
  await fetch(origin + '/__reset', { method: 'POST' });
  const k = compileTemplate(tpl, { path: `/form${path}`, button: 'Book 09:00' }, 'C', 'R1', {});
  assert.deepEqual(k.assertions, [{ kind: tpl === 'duplicate_prevention' ? 'duplicateRefused' : 'duplicateWarningShown' }]);
  const p = plan([k]); const o = await runJob({ grant: grant([path]), plan: p, startUrl: origin + '/', evidenceDir: join(dir, String(++n)) });
  return o.cases[0]!.assertions[0]!;
};

// run 4 P0-A: a refusal on the page is a WARNING; without a record list it does not show that no second record exists
test('duplicate prevention without a record list: the 409 refusal is a warning only, undecided; the warning check passes', async () => {
  const r = await dup('/dup-409');
  assert.equal(r.observed, null); assert.match(r.detail, /duplicate warning \("This time is already taken".*HTTP 409 \(a business answer\).*duplicate prevention is not verified/);
  const w = await dup('/dup-409', 'duplicate_warning');
  assert.equal(w.observed, true); assert.match(w.detail, /warning only, not proof/);
});

test('a Mongolian refusal answered with HTTP 200 is a warning, not a confirmation (and not proof of prevention)', async () => {
  const r = await dup('/dup-mn');
  assert.equal(r.observed, null); assert.match(r.detail, /аль хэдийн/);
  assert.equal((await dup('/dup-mn', 'duplicate_warning')).observed, true);
});

test('duplicateRefused: a second booking that is accepted and confirmed again fails', async () => {
  const r = await dup('/dup-accepts');
  assert.equal(r.observed, false); assert.match(r.detail, /accepted .* and confirmed again/);
});

// bounded capture (C24, run 3 P0): an in-process run asks before writing each screenshot; over the allowance nothing is written
test('in-process capture: a screenshot over the allowance is never written to disk, and is marked omitted', async () => {
  const site = { ...plan([]), websiteCheck: { enabled: true, viewports: [{ name: 'desktop', width: 1366, height: 900 }] } };
  const kept = await runJob({ grant: grant([]), plan: site, startUrl: origin + '/', evidenceDir: join(dir, 'cap-a'), admitEvidence: () => true });
  assert.ok(kept.evidence.length > 0 && kept.evidence.every((e) => !e.gap));
  let asked = 0;
  const full = await runJob({ grant: grant([]), plan: site, startUrl: origin + '/', evidenceDir: join(dir, 'cap-b'), admitEvidence: (bytes) => { asked++; assert.ok(bytes > 0); return false; } });
  assert.ok(asked > 0); assert.ok(full.evidence.length > 0 && full.evidence.every((e) => e.gap === 'omitted'));
  assert.deepEqual(readdirSync(join(dir, 'cap-b')).filter((x) => x.endsWith('.png') || x.endsWith('.part')), []);
});

// run 3 benchmark: the row's state is read without its buttons' words ("Close Task Alpha" is not the state "Closed")
test('rowChanged: a promised state whose word is also in the action button is recognised after the change', async () => {
  const p = plan([{ id: 'C', requirementIds: ['R1'], title: 'close', steps: [{ op: 'navigate', path: '/tasks' }, { op: 'click', target: { role: 'button', name: 'Close Task Alpha' } }, { op: 'navigate', path: '/tasks' }], assertions: [{ kind: 'rowChanged', row: 'Task Alpha', toState: ['Closed'] }] }]);
  const o = await runJob({ grant: grant(['/tasks/close']), plan: p, startUrl: origin + '/', evidenceDir: join(dir, String(++n)) });
  const r = o.cases[0]!.assertions[0]!; assert.equal(r.observed, true, r.detail); assert.match(r.detail, /now shows "Closed"/);
});

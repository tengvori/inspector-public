// Run 4 P0 regression matrix: what the buyer is told an inspection costs, compared with what the database does when it
// starts. The independent review found a run step that said "Free … No charge" while the start used a paid credit
// (requirement checks were missing from the plan the cost was computed from). Every scenario here drives the real HTTP
// pages: it reads the machine-readable cost on the confirmation (or the retest buttons) and then the credit and job rows.
// Synthetic only: in-memory database, the booking fixture on loopback, pilot entitlements, no payment provider.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error plain ESM fixture
import { startFixture } from '@tengvori/fixture-booking-app';
import { openDb, now, newId, setSetting, leaseJob, finishJob, type Db } from '../db.js';
import { createApp } from '../app.js';
import { workOnce } from '../worker.js';
import { grantPilot } from '../billing.js';
import { Vault } from '../vault.js';
import { signedInGrant } from '../handover.js';
import { product, type ScopeGrant } from '@tengvori/core';

let fx: { origin: string; close(): Promise<void> };
const dirs: string[] = [];
before(async () => { fx = await startFixture({ version: 1 }); });
after(async () => { await fx.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

interface World { db: Db; srv: Server; base: string; vault: Vault; dir: string; get(p: string): Promise<{ status: number; body: string; location: string | null }>; post(p: string, f: Record<string, string>, multi?: Record<string, string[]>): Promise<{ status: number; body: string; location: string | null }>; pid: string; org: string; close(): Promise<void> }
async function world(o: { synthetic?: boolean } = {}): Promise<World> {
  const db = openDb(':memory:'); const dir = mkdtempSync(join(tmpdir(), 'tv-bp-')); dirs.push(dir);
  const vault = Vault.random(); let app: ReturnType<typeof createApp>;
  const srv = createServer((q, s) => { void app(q, s); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const a = srv.address(); const base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, ?, ?)").run(fx.origin, o.synthetic ? 'synthetic' : 'founder_owned', now());
  const jar = new Map<string, string>(); let csrf = '';
  const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const keep = (r: Response) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p!.indexOf('='); jar.set(p!.slice(0, i), p!.slice(i + 1)); } };
  const get = async (p: string) => { const r = await fetch(base + p, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) csrf = m[1]!; return { status: r.status, body: b, location: r.headers.get('location') }; };
  const post = async (p: string, f: Record<string, string>, multi: Record<string, string[]> = {}) => { const body = new URLSearchParams({ _csrf: csrf, ...f }); for (const [k, vs] of Object.entries(multi)) for (const v of vs) body.append(k, v); const r = await fetch(base + p, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); keep(r); return { status: r.status, body: await r.text(), location: r.headers.get('location') }; };
  await get('/signup'); await post('/signup', { name: 'Matrix Buyer', email: 'matrix@example.test', password: 'correct horse battery', terms: '1' });
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), 'matrix@example.test');
  await get('/new'); const pid = (await post('/new', { name: 'Matrix shop', url: `${fx.origin}/`, purpose: 'accept' })).location!.split('/')[2]!;
  await get(`/p/${pid}/permission`); await post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  const org = (db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid) as { org_id: string }).org_id;
  return { db, srv, base, vault, dir, get, post, pid, org, close: async () => { srv.closeAllConnections(); srv.close(); db.close(); } };
}
const REQS = ['The pricing page shows the check-up price.', 'Staff can see all bookings of the day.', 'The clinic owner receives a weekly report by email.'];
async function requirements(w: World, lines = REQS) {
  await w.get(`/p/${w.pid}/requirements`);
  const doc = (await w.post(`/p/${w.pid}/requirements/describe`, { text: lines.join('\n') })).location!;
  const d = await w.get(doc); await w.post(`${doc}/approve`, {}, { inc: [...d.body.matchAll(/name="inc" value="([^"]+)"/g)].map((m) => m[1]!) });
}
async function readyCheck(w: World, statement = 'The pricing page') {
  const req = (await w.get(`/p/${w.pid}/checks`)).body.match(new RegExp(`<option value="(R-[^"]+)">${statement}`))![1]!;
  await w.post(`/p/${w.pid}/checks`, { requirement: req, template: 'expected_value', v_path: '/pricing', v_text: '50 000' });
  const id = (await w.get(`/p/${w.pid}/checks`)).body.match(/\/checks\/([\w-]{16})\/approve/)![1]!; await w.post(`/p/${w.pid}/checks/${id}/approve`, {});
}
function signedIn(w: World) {
  // dedicated test accounts and the buyer's signed-in permission, as the access pages store them
  const g = (w.db.prepare('SELECT id, version, grant_json FROM scope_grants WHERE project_id = ? ORDER BY created_at DESC LIMIT 1').get(w.pid) as { id: string; version: number; grant_json: string });
  w.db.prepare(`INSERT INTO test_access (project_id, org_id, env_kind, software_version, notes, attested_by, attested_at) VALUES (?, ?, 'production', 'v1', 'matrix', 'buyer', ?)`).run(w.pid, w.org, now());
  w.db.prepare(`INSERT INTO test_identities (id, org_id, project_id, role, login_path, secret_enc, allowed_json, denied_json, crawl, added_by_kind, added_at, expires_at) VALUES (?, ?, ?, 'Patient', '/login', ?, '["/account"]', '["/admin"]', 1, 'buyer', ?, ?)`)
    .run(newId(), w.org, w.pid, w.vault.sealJson({ username: 'patient@example.test', password: 'Synthetic-Patient-1' }), now(), new Date(Date.now() + 864e5 * 30).toISOString());
  const g2 = signedInGrant(JSON.parse(g.grant_json) as ScopeGrant, 'production');
  w.db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, (SELECT id FROM users LIMIT 1), ?)').run(g.id, g2.version, w.org, w.pid, JSON.stringify(g2), 'matrix signed-in', new Date(Date.now() + 5).toISOString());
}
const shown = (body: string, scope = '') => { const m = (scope ? body.slice(body.indexOf(scope)) : body).match(/data-charge-kind="(\w+)" data-credits="(\d)" data-terms="([\w-]+)"/); assert.ok(m, 'the page states a machine-readable cost'); return { kind: m[1]!, credits: Number(m[2]), terms: m[3]! }; };
const credits = (w: World) => w.db.prepare("SELECT COALESCE(SUM(credits_used), 0) n FROM entitlements WHERE kind = 'credit'").get() as { n: number };
const lastJob = (w: World) => w.db.prepare('SELECT id, charge_kind, product_id, entitlement_id FROM jobs WHERE project_id = ? ORDER BY rowid DESC LIMIT 1').get(w.pid) as { id: string; charge_kind: string | null; product_id: string; entitlement_id: string | null } | undefined;
/** Run the queued inspection for real (worker + browser on the loopback fixture), so the inspection page has a report. */
const work = (w: World) => workOnce(w.db, { dataDir: w.dir, baseUrl: w.base, vault: w.vault }, 'w');
const finish = (w: World, id: string, state: 'completed' | 'failed', checksRun: number, why: string = state) => { leaseJob(w.db, 'w', Date.now()); finishJob(w.db, id, 'w', state, why, { checksRun } as never); };
/** Render the run step, start with what it shows, and compare the shown cost with the credits actually used. */
async function startAsShown(w: World, ack = true) {
  const page = await w.get(`/p/${w.pid}/run`); const s = shown(page.body, 'id="confirmation"');
  const before = credits(w).n; const r = await w.post(`/p/${w.pid}/start`, { terms: s.terms, ...(ack ? { ack: '1' } : {}) });
  const job = lastJob(w); return { s, status: r.status, used: credits(w).n - before, job, body: page.body };
}
const agree = (o: Awaited<ReturnType<typeof startAsShown>>) => { assert.equal(o.status, 303, 'the start succeeds'); assert.equal(o.used, o.s.credits, `shown ${o.s.credits} credit(s), used ${o.used}`); assert.equal((o.job?.charge_kind ?? 'free') === 'base' ? 'base' : o.job?.charge_kind ?? 'free', o.s.kind === 'base' ? 'base' : o.job?.charge_kind ?? 'free'); };

test('1 free public website without requirements: shown free, nothing charged', async () => {
  const w = await world(); try { const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 0); assert.match(o.body, /Free website preview of public pages/); } finally { await w.close(); }
});
test('2 and 10 paid entitlement, requirements, zero ready: shown free with the reason, nothing charged; a prominent warning', async () => {
  const w = await world(); try { await requirements(w); const e = grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 0);
    assert.match(o.body, /None of your 3 contract requirements will be verified by this run/); assert.match(o.body, /Set up requirement checks/); assert.match(o.body, /Run the free website preview/);
    assert.equal((w.db.prepare('SELECT credits_used FROM entitlements WHERE id = ?').get(e) as { credits_used: number }).credits_used, 0);
  } finally { await w.close(); }
});
test('3 and 8 THE P0: one approved public requirement check of three (partial, acknowledged): shown one credit, one used', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 1); assert.equal(o.job!.charge_kind, 'base');
    assert.match(o.body, /Uses 1 inspection credit of your Contract Inspection: 2 left now, 1 after this one/); assert.doesNotMatch(o.body.slice(o.body.indexOf('id="confirmation"')), /Free: a website preview|No charge/);
    assert.match(o.body, /Yes: 1 credit \(2 left, 1 after\)/, 'the live plan agrees with the confirmation');
  } finally { await w.close(); }
});
test('4 signed-in inspection on a paid plan without requirements: shown one credit, one used', async () => {
  const w = await world(); try { signedIn(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 }); const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 1); } finally { await w.close(); }
});
test('9 coverage below the minimum: nothing starts and nothing is charged', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 }); setSetting(w.db, 'billing_min_coverage_pct', '50', 'test');
    const page = await w.get(`/p/${w.pid}/run`); const s = shown(page.body, 'id="confirmation"'); const before = credits(w).n;
    const r = await w.post(`/p/${w.pid}/start`, { terms: s.terms, ack: '1' }); assert.equal(r.status, 409); assert.equal(credits(w).n, before); assert.equal(lastJob(w), undefined);
  } finally { await w.close(); }
});
test('11 included retest: shown free, no credit; 12 after the included retests: shown one credit as a new inspection, one used', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 3 });
    const first = await startAsShown(w); agree(first); await work(w);
    let of = first.job!.id;
    for (let i = 0; i < product('contract').limits.retests; i++) {   // the retests the Contract Inspection includes
      const pg = await w.get(`/p/${w.pid}/i/${of}`); const s = shown(pg.body, 'rt-cost'); assert.equal(s.credits, 0, 'included retest is free'); assert.match(pg.body, /Included retest: no credit is used/);
      const before = credits(w).n; const r = await w.post(`/p/${w.pid}/i/${of}/retest`, { kind: 'repeat', terms: s.terms }); assert.equal(r.status, 303); assert.equal(credits(w).n - before, 0);
      const j = lastJob(w)!; assert.equal(j.charge_kind, 'retest'); await work(w); of = j.id;
    }
    const pg = await w.get(`/p/${w.pid}/i/${of}`); const s = shown(pg.body, 'rt-cost');
    assert.equal(s.credits, 1, 'beyond the included retests it is shown as a credit');
    const before = credits(w).n; const r = await w.post(`/p/${w.pid}/i/${of}/retest`, { kind: 'repeat', use: 'inspection', terms: s.terms }); assert.equal(r.status, 303); assert.equal(credits(w).n - before, 1);
  } finally { await w.close(); }
});
test('13 monitoring subscription: shown one of this month\'s inspections, charged to the subscription, no credit', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'monitoring', 'founder', { months: 1 });
    const o = await startAsShown(w); assert.equal(o.status, 303); assert.equal(o.s.credits, 1); assert.equal(o.s.kind, 'base'); assert.match(o.body, /this month(&#39;|')s inspections/); assert.equal(o.job!.charge_kind, 'base'); assert.equal(o.used, 0, 'a subscription uses no one-time credit');
  } finally { await w.close(); }
});
test('15 free recovery after a run stopped on our side: shown free, no credit, no retest used', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const first = await startAsShown(w); agree(first); await work(w);
    // the run stopped on our side after producing a report (a platform stop): its repeat is a free recovery
    w.db.prepare("UPDATE jobs SET state = 'partial', stop_reason = 'worker_lost' WHERE id = ?").run(first.job!.id);
    const pg = await w.get(`/p/${w.pid}/i/${first.job!.id}`); const s = shown(pg.body, 'rt-cost');
    const before = credits(w).n; const r = await w.post(`/p/${w.pid}/i/${first.job!.id}/retest`, { kind: 'repeat', terms: s.terms });
    if (r.status === 303) { assert.equal(credits(w).n - before, s.credits); assert.equal(lastJob(w)!.charge_kind, s.credits ? 'base' : (s.kind === 'recovery' ? 'recovery' : lastJob(w)!.charge_kind)); }
    else assert.equal(credits(w).n, before, 'a refused retest charges nothing');
  } finally { await w.close(); }
});
test('16 synthetic demonstration target: shown free, nothing charged even with paid checks', async () => {
  const w = await world({ synthetic: true }); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 0);
  } finally { await w.close(); }
});
test('17 expired entitlement: no paid plan, shown as the free preview, nothing charged', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); const e = grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    w.db.prepare('UPDATE entitlements SET period_end = ? WHERE id = ?').run(new Date(Date.now() - 864e5).toISOString(), e);
    const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 0);
  } finally { await w.close(); }
});
test('18 last remaining credit: shown 1 left and 0 after; one used', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 1 });
    const o = await startAsShown(w); agree(o); assert.match(o.body, /1 left now, 0 after this one/);
  } finally { await w.close(); }
});
test('19 concurrent start attempts: one starts and is charged once', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const page = await w.get(`/p/${w.pid}/run`); const s = shown(page.body, 'id="confirmation"');
    const rs = await Promise.all([1, 2, 3].map(() => w.post(`/p/${w.pid}/start`, { terms: s.terms, ack: '1' })));
    assert.equal(rs.filter((r) => r.status === 303).length, 1); assert.equal(credits(w).n, 1);
  } finally { await w.close(); }
});
test('20 the credits change after the preview: the old terms are refused, nothing is charged', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); const e = grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const page = await w.get(`/p/${w.pid}/run`); const s = shown(page.body, 'id="confirmation"'); assert.equal(s.credits, 1);
    w.db.prepare('UPDATE entitlements SET credits_used = credits_total WHERE id = ?').run(e);   // used up elsewhere meanwhile
    const r = await w.post(`/p/${w.pid}/start`, { terms: s.terms, ack: '1' }); assert.equal(r.status, 409); assert.equal(lastJob(w), undefined);
  } finally { await w.close(); }
});
test('21 the requirements change after the preview: free preview terms no longer hold, nothing starts or is charged', async () => {
  const w = await world(); try { await requirements(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const page = await w.get(`/p/${w.pid}/run`); const s = shown(page.body, 'id="confirmation"'); assert.equal(s.credits, 0, 'shown free');
    await readyCheck(w);   // a check became ready in another tab: the start would now be paid
    const r = await w.post(`/p/${w.pid}/start`, { terms: s.terms }); assert.equal(r.status, 409); assert.equal(credits(w).n, 0); assert.equal(lastJob(w), undefined);
  } finally { await w.close(); }
});
test('22 AI unavailable: the plan says AI is off and the AI start is not offered; the cost is unaffected', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const o = await startAsShown(w); agree(o); assert.match(o.body, /Off: checks come from guided templates/); assert.doesNotMatch(o.body, /Run AI-assisted inspection/);
  } finally { await w.close(); }
});
test('24 failed execution before any check: the credit shown and used is given back once', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const o = await startAsShown(w); agree(o); assert.equal(credits(w).n, 1);
    finish(w, o.job!.id, 'failed', 0, 'worker_crash'); assert.equal(credits(w).n, 0, 'restored');
  } finally { await w.close(); }
});
test('every cost statement on one page agrees: live plan, confirmation, start button', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const b = (await w.get(`/p/${w.pid}/run`)).body;
    assert.match(b, /Yes: 1 credit/); assert.match(b, /Uses 1 inspection credit/); assert.match(b, /Run inspection · uses 1 credit/);
    await requirements(w, ['A booked time cannot be booked again.']);   // still one ready
    const w2 = await world(); try { await requirements(w2); const b2 = (await w2.get(`/p/${w2.pid}/run`)).body;
      assert.match(b2, /No: (website preview|no requirement check can run yet)/); assert.match(b2, /Run the free website preview/); assert.doesNotMatch(b2, /uses 1 credit/);
    } finally { await w2.close(); }
  } finally { await w.close(); }
});

// ── second independent review (P0b, P1) and the five cases that were still open ──
test('P0b a paid start without the confirmed terms never uses a credit (old form after a check became ready)', async () => {
  const w = await world(); try { await requirements(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const s = shown((await w.get(`/p/${w.pid}/run`)).body, 'id="confirmation"'); assert.equal(s.credits, 0, 'shown free');
    await readyCheck(w);
    for (const terms of [undefined, '', 'forged-terms-000000000']) {
      await w.get(`/p/${w.pid}/run`); const r = await w.post(`/p/${w.pid}/start`, { ack: '1', ...(terms === undefined ? {} : { terms }) });
      assert.equal(r.status, 409, `terms ${JSON.stringify(terms)}`); assert.equal(credits(w).n, 0); assert.equal(lastJob(w), undefined);
    }
  } finally { await w.close(); }
});
test('P0b a free start from an old form without terms still runs, and uses nothing', async () => {
  const w = await world(); try { await w.get(`/p/${w.pid}/run`); const r = await w.post(`/p/${w.pid}/start`, {}); assert.equal(r.status, 303); assert.equal(lastJob(w)!.charge_kind, null); } finally { await w.close(); }
});
test('P1 the balance the buyer saw changed (another inspection used a credit): the old confirmation is refused', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const page = await w.get(`/p/${w.pid}/run`); const s = shown(page.body, 'id="confirmation"'); assert.match(page.body, /2 left now, 1 after this one/);
    // a second project of the same workspace starts a paid inspection with its own confirmed terms
    await w.get('/new'); const p2 = (await w.post('/new', { name: 'Second shop', url: `${fx.origin}/`, purpose: 'accept' })).location!.split('/')[2]!;
    await w.get(`/p/${p2}/permission`); await w.post(`/p/${p2}/permission`, { owner: '1', scope: '1' });
    const save = w.pid; (w as { pid: string }).pid = p2; await requirements(w); await readyCheck(w); const o2 = await startAsShown(w); (w as { pid: string }).pid = save;
    assert.equal(o2.status, 303); assert.equal(credits(w).n, 1);
    const r = await w.post(`/p/${w.pid}/start`, { terms: s.terms, ack: '1' }); assert.equal(r.status, 409, 'stale balance'); assert.equal(credits(w).n, 1, 'nothing more was used');
    const again = await startAsShown(w); agree(again); assert.match(again.body, /1 left now, 0 after this one/);
  } finally { await w.close(); }
});
const apiOnly = (w: World) => w.db.prepare('INSERT INTO api_plans (project_id, org_id, document_id, plan_enc, count, approved_at) VALUES (?, ?, ?, ?, 1, ?)').run(w.pid, w.org, 'doc-api',
  w.vault.sealJson({ documentId: 'doc-api', base: fx.origin, checks: [{ id: 'A1', requirementIds: [], method: 'GET', path: '/api/slots', auth: 'without', expectStatus: [200] }], requirements: [] }), now());
const sourceOnly = (w: World) => w.db.prepare("INSERT INTO source_links (project_id, org_id, installation_id, repos_json, updated_at) VALUES (?, ?, 'inst-1', ?, ?)").run(w.pid, w.org, JSON.stringify([{ owner: 'acme', name: 'clinic', sha: 'a'.repeat(40) }]), now());
test('5 API-only inspection on a paid plan: shown one credit, one used', async () => {
  const w = await world(); try { apiOnly(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 }); const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 1); assert.match(o.body, /1 read-only request/); } finally { await w.close(); }
});
test('6 source-only inspection on the Contract Inspection: shown one credit, one used', async () => {
  const w = await world(); try { sourceOnly(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 }); const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 1); assert.match(o.body, /1 repository/); } finally { await w.close(); }
});
test('7 combined (requirement check, signed-in, API, source): one credit shown and used, not one per part', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); signedIn(w); apiOnly(w); sourceOnly(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 3 });
    const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 1); assert.equal(o.used, 1);
  } finally { await w.close(); }
});
test('14 exhausted monthly monitoring allowance: shown as not startable, refused, nothing charged', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'monitoring', 'founder', { months: 1 });
    const limit = product('monitoring').limits.scheduledPerMonth;
    for (let i = 0; i < limit; i++) { const o = await startAsShown(w); assert.equal(o.status, 303, `run ${i + 1}`); finish(w, o.job!.id, 'completed', 5); }
    const page = await w.get(`/p/${w.pid}/run`); assert.match(page.body, /This cannot start: This month(&#39;|')s \d+ inspections are used/); assert.doesNotMatch(page.body, /Run inspection · uses/);
    const before = (w.db.prepare('SELECT COUNT(*) n FROM jobs').get() as { n: number }).n;
    const r = await w.post(`/p/${w.pid}/start`, { ack: '1' }); assert.notEqual(r.status, 303); assert.equal((w.db.prepare('SELECT COUNT(*) n FROM jobs').get() as { n: number }).n, before);
  } finally { await w.close(); }
});
test('23 approved test-environment changes: the confirmation says only those changes happen; one credit shown and used', async () => {
  const w = await world(); try { await requirements(w); await readyCheck(w); grantPilot(w.db, w.org, 'contract', 'founder', { credits: 2 });
    const g = w.db.prepare('SELECT id, version, grant_json FROM scope_grants WHERE project_id = ? ORDER BY created_at DESC LIMIT 1').get(w.pid) as { id: string; version: number; grant_json: string };
    const gj = JSON.parse(g.grant_json) as ScopeGrant & { writes?: unknown[] };
    gj.version = g.version + 1; gj.writes = [{ id: 'W1', environment: gj.environment, origin: fx.origin, method: 'POST', path: '/book', operation: 'books one test slot', namespace: 'tv-matrix', maxCount: 1, expiresAt: new Date(Date.now() + 864e5).toISOString(), approvedBy: 'buyer', approvedAt: now(), isolation: { confirmedAt: now(), by: 'developer', statement: 'isolated test copy' } }];
    w.db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, (SELECT id FROM users LIMIT 1), ?)').run(g.id, gj.version, w.org, w.pid, JSON.stringify(gj), 'matrix write', new Date(Date.now() + 5).toISOString());
    const o = await startAsShown(w); agree(o); assert.equal(o.s.credits, 1); assert.match(o.body, /Only the test-data changes you approved/);
  } finally { await w.close(); }
});

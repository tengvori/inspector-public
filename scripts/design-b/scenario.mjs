// Design B synthetic scenario (run 4): the real control app on an in-memory database with the synthetic booking app
// (loopback only, no production system, no customer data, no model). Shared by the gallery, the B1 browser checks and
// the motion measurements, so every picture and every check uses the same representative data.
//
// It signs up a buyer, creates the built-in demo project and produces one inspection in every state the B1 screens show:
//   first     v1 of the clinic app: failed requirements and findings (developer response + buyer decision recorded)
//   retest    v2: a repeat of the same checks, so the report has a before/after comparison (fixes and a regression)
//   unreachable the clinic app is down during the run: an incomplete (partial) report
//   verified  v3: every seeded defect fixed
//   running   queued and never worked, so its screens show an inspection in progress
//   fresh     a second project just added through the wizard (no permission, requirements or access yet)
//   planned   a third project with permission and five approved buyer-written requirements, no inspection yet
// `root` is the repository whose built control app is served (the current tree, or a worktree of an older commit).
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startFixture } from '@tengvori/fixture-booking-app';

export async function buildScenario(root, { port = 8901 } = {}) {
  const dist = (f) => import(pathToFileURL(join(root, 'packages/control/dist', f)).href);
  const [{ openDb, now }, { createApp }, { workOnce }, { grantPilot }, { Vault }] = await Promise.all(['db.js', 'app.js', 'worker.js', 'billing.js', 'vault.js'].map(dist));
  const dir = mkdtempSync(join(tmpdir(), 'tv-scenario-'));
  let fx = await startFixture({ version: 1, port });   // the built-in demo project points here
  const db = openDb(':memory:');
  let app;
  const srv = createServer((q, s) => { void app(q, s); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const vault = Vault.random();   // the same vault for the app and the worker, so signed-in checks can open the test accounts
  app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, workerToken: 'w'.repeat(43), vault });
  db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, now());

  const jar = new Map(); let csrf = '';
  const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const get = async (p) => { const r = await fetch(base + p, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) csrf = m[1]; return { status: r.status, body: b, location: r.headers.get('location') }; };
  const post = async (p, f) => { const r = await fetch(base + p, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, ...f }), redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location') }; };
  const work = () => workOnce(db, { dataDir: dir, baseUrl: base, vault }, 'w');
  const swap = async (version) => { await fx.close(); fx = await startFixture({ version, port }); };
  // a repeat of the same checks; beyond the included retest the buyer chooses "as a new inspection" (uses a credit)
  let retests = 0;
  const retest = async (of) => {
    // the repeat button's own form: its kind, "as a new inspection" choice and confirmed terms, as the page has them
    const pg = await get(`/p/${pid}/i/${of}`); const form = pg.body.match(/<span class="rt-cost"[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? '';
    const fields = Object.fromEntries([...form.matchAll(/<input type="hidden" name="(kind|use|terms)" value="([^"]*)">/g)].map((m) => [m[1], m[2]])); retests++;
    const r = await post(`/p/${pid}/i/${of}/retest`, fields);
    const id = r.location?.match(/\/i\/([\w-]{16})/)?.[1]; if (!id) throw new Error(`retest of ${of} refused: ${r.status} ${r.location}`);
    return id;
  };

  await get('/signup'); await post('/signup', { name: 'Saruul Bat', email: 'buyer.gallery@example.test', password: 'correct horse battery', terms: '1' });
  db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), 'buyer.gallery@example.test');
  // the built-in synthetic demo: requirements, two test accounts (patient, staff) and signed-in checks
  await get('/'); const pid = (await post('/demo', {})).location.split('/')[2];
  grantPilot(db, db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid).org_id, 'contract', 'founder', { credits: 10 });
  // starts go through the pages like a buyer: the confirmed terms come from the run step (run 4 P0)
  const runTerms = async (id) => (await get(`/p/${id}/run`)).body.match(/name="terms" value="([^"]+)"/)?.[1] ?? '';
  const first = (await post(`/p/${pid}/start`, { ack: '1', terms: await runTerms(pid) })).location.match(/\/i\/([\w-]{16})/)[1];
  await work();
  await get(`/p/${pid}/i/${first}/findings`);
  await post(`/p/${pid}/i/${first}/findings/1`, { kind: 'developer_response', state: 'will_fix', note: 'Fixing in build 1.0.1' });
  await post(`/p/${pid}/i/${first}/findings/1`, { kind: 'buyer_resolution', state: 'still_open', note: 'Waiting for the retest' });
  await swap(2); const retestId = await retest(first); await work();
  await fx.close(); const unreachable = await retest(retestId); await work();
  fx = await startFixture({ version: 3, port }); const verified = await retest(retestId); await work();
  const running = await retest(verified);   // left queued: the in-progress screens
  // a second project just added through the wizard: no permission, no requirements, no access (the early wizard states)
  await get('/new'); const fresh = (await post('/new', { name: 'Clinic booking (new)', url: `${fx.origin}/`, purpose: 'accept' })).location?.split('/')[2];
  // a third project with permission and buyer-written requirements approved, before any inspection (the wizard and the
  // coverage page with real requirements in different readiness states)
  await get('/new'); const planned = (await post('/new', { name: 'Clinic booking (planned)', url: `${fx.origin}/`, purpose: 'accept' })).location?.split('/')[2];
  await get(`/p/${planned}/permission`); await post(`/p/${planned}/permission`, { owner: '1', scope: '1' });
  await get(`/p/${planned}/requirements`);
  const doc = (await post(`/p/${planned}/requirements/describe`, { text: ['Customers can book a free time and see a confirmation.', 'A booked time cannot be booked again.',
    'Cancelling a booking releases the time.', 'Staff can see all bookings of the day.', 'The clinic owner receives a weekly report by email.'].join('\n') })).location;
  const dpage = await get(doc);
  const inc = [...dpage.body.matchAll(/name="inc" value="([^"]+)"/g)].map((m) => m[1]);
  if (inc.length) { const body = new URLSearchParams({ _csrf: csrf }); for (const v of inc) body.append('inc', v);
    const r = await fetch(base + doc + '/approve', { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); keep(r); }
  // a hand-over link for the developer of the planned project (the developer's own page, no account)
  await get(`/p/${planned}/access`);
  const ho = await fetch(`${base}/p/${planned}/access/handover`, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, email: '' }), redirect: 'manual' });
  keep(ho); const handover = (await ho.text()).match(/\/h\/([\w-]{43})/)?.[1];
  const ids = { pid, first, retest: retestId, unreachable, verified, running, fresh, planned, handover };
  const stateOf = Object.fromEntries(Object.entries(ids).filter(([k]) => !['pid', 'fresh', 'planned', 'handover'].includes(k)).map(([k, id]) => [k, db.prepare('SELECT state FROM jobs WHERE id = ?').get(id)?.state]));
  const cookies = () => [...jar].map(([k, v]) => ({ name: k, value: v, url: base }));
  const close = async () => { srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); };
  return { base, db, ids, stateOf, cookies, get, post, close };
}

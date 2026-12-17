// Reproduction (run 4, P0 found by the independent review of 9e65afa): the run step said "Free: a website preview of
// public pages. No charge." while starting the inspection used a paid credit. Synthetic only: in-memory database, the
// built-in booking fixture on loopback, a contract pilot entitlement with 2 credits, three approved requirements of which
// one has an approved public-page expected_value check. Prints what the screens said and what the database did.
//   npm run build && node scripts/billing/repro-free-but-charged.mjs
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, now } from '../../packages/control/dist/db.js';
import { createApp } from '../../packages/control/dist/app.js';
import { grantPilot } from '../../packages/control/dist/billing.js';
import { Vault } from '../../packages/control/dist/vault.js';
import { startFixture } from '@tengvori/fixture-booking-app';

const fx = await startFixture({ version: 1 });
const db = openDb(':memory:'); const dir = mkdtempSync(join(tmpdir(), 'tv-repro-'));
let app; const srv = createServer((q, s) => { void app(q, s); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault: Vault.random() });
db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, now());
const jar = new Map(); let csrf = '';
const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
const get = async (p) => { const r = await fetch(base + p, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) csrf = m[1]; return { status: r.status, body: b, location: r.headers.get('location') }; };
const post = async (p, f, multi = {}) => { const body = new URLSearchParams({ _csrf: csrf, ...f }); for (const [k, vs] of Object.entries(multi)) for (const v of vs) body.append(k, v); const r = await fetch(base + p, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location'), body: await r.text() }; };
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

await get('/signup'); await post('/signup', { name: 'Repro Buyer', email: 'repro@example.test', password: 'correct horse battery', terms: '1' });
db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), 'repro@example.test');
await get('/new'); const pid = (await post('/new', { name: 'Repro shop', url: `${fx.origin}/`, purpose: 'accept' })).location.split('/')[2];
await get(`/p/${pid}/permission`); await post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
await get(`/p/${pid}/requirements`);
const doc = (await post(`/p/${pid}/requirements/describe`, { text: ['The pricing page shows the check-up price.', 'Staff can see all bookings of the day.', 'The clinic owner receives a weekly report by email.'].join('\n') })).location;
const d = await get(doc); await post(`${doc}/approve`, {}, { inc: [...d.body.matchAll(/name="inc" value="([^"]+)"/g)].map((m) => m[1]) });
const org = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid).org_id;
const ent = grantPilot(db, org, 'contract', 'founder', { credits: 2 });
const reqs = (await get(`/p/${pid}/checks`)).body.match(/<option value="(R-[^"]+)">The pricing page/);
await post(`/p/${pid}/checks`, { requirement: reqs[1], template: 'expected_value', v_path: '/pricing', v_text: '50 000' });
const cid = (await get(`/p/${pid}/checks`)).body.match(/\/checks\/([\w-]{16})\/approve/)[1]; await post(`/p/${pid}/checks/${cid}/approve`, {});
const credits = () => db.prepare('SELECT credits_total, credits_used FROM entitlements WHERE id = ?').get(ent);
const before = credits();
const run = await get(`/p/${pid}/run`); const t = text(run.body);
const plan = t.match(/Uses a credit\? ([^.]*?)(?= AI| Changes|$)/)?.[1] ?? t.match(/Uses a credit\? (.{0,60})/)?.[1];
const cost = t.match(/Cost (.{0,120})/)?.[1] ?? t.match(/(Free: [^.]*\.|Uses one credit[^.]*\.)/)?.[1];
const attr = run.body.match(/data-charge-kind="(\w+)" data-credits="(\d)"/);
const shownCredits = attr ? Number(attr[2]) : /^Free|No charge|No credit/i.test(cost ?? '') ? 0 : /credit/i.test(cost ?? '') ? 1 : null;
// as the page submits it: with the confirmed terms when the run step has them (from e2dd370 on)
const started = await post(`/p/${pid}/start`, { ack: '1', ...(run.body.match(/name="terms" value="([^"]+)"/) ? { terms: run.body.match(/name="terms" value="([^"]+)"/)[1] } : {}) });
const job = db.prepare('SELECT product_id, charge_kind FROM jobs WHERE project_id = ? ORDER BY rowid DESC LIMIT 1').get(pid);
const after = credits();
console.log(JSON.stringify({ commit: process.env.COMMIT ?? null, livePlan: plan, finalConfirmationCost: cost, start: started.status, job, creditsBefore: before, creditsAfter: after,
  // the confirmation's machine-readable cost (after the fix) or its words (before): the defect is a shown cost that
  // differs from the credits the database actually used
  shownCredits, usedCredits: after.credits_used - before.credits_used,
  defect: shownCredits !== after.credits_used - before.credits_used }, null, 1));
srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); process.exit(0);

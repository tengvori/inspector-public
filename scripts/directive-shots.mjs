// Actual screenshots of the screens added for the reliability directive (2026-12-13): obligation review, test-environment
// controls (buyer and developer), per-item AI review, the reviewer consent setting and the checkout confirmation. The real
// control app runs locally with an in-memory database and the synthetic booking fixture (loopback only); no production
// system, no customer data, no model.   npm run build && node scripts/directive-shots.mjs [out dir, default docs/screens/r]
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { buildReport, verify } from '@tengvori/core';
import { openDb, newId, now } from '../packages/control/dist/db.js';
import { createApp } from '../packages/control/dist/app.js';
import { totpAt } from '../packages/control/dist/auth.js';
import { Vault } from '../packages/control/dist/vault.js';
import { aiCaseIdsOf, recordProvenance, refreshReviewState } from '../packages/control/dist/review.js';
import { startFixture, ACCOUNTS } from '@tengvori/fixture-booking-app';

const OUT = resolve(process.argv[2] ?? 'docs/screens/r'); mkdirSync(OUT, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'tv-rshots-'));
const fx = await startFixture({ version: 1 });
const db = openDb(':memory:');
let app;
const srv = createServer((q, s) => { void app(q, s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault: Vault.random(),
  polarApi: { mode: 'sandbox', api: 'http://127.0.0.1:9/never-called', token: 'x', products: { delivery: 'p_d', contract: 'p_c', monitoring: 'p_m' } } });
db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'synthetic', ?)").run(fx.origin, now());

const client = () => {
  const jar = new Map(); let csrf = '';
  const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  return { jar,
    get: async (path) => { const r = await fetch(base + path, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); csrf = b.match(/name="_csrf" value="([^"]+)"/)?.[1] ?? csrf; return { status: r.status, location: r.headers.get('location'), body: b }; },
    post: async (path, f) => { const body = new URLSearchParams({ _csrf: csrf }); for (const [k, v] of Object.entries(f)) body.append(k, v); const r = await fetch(base + path, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location'), body: await r.text() }; } };
};
const signup = async (email, name) => { const c = client(); await c.get('/signup'); await c.post('/signup', { name, email, password: 'correct horse battery', terms: '1' }); db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), email); await c.get('/'); return c; };

// the buyer: a project on the synthetic clinic app in a test environment, signed-in permission, one clarified requirement
const buyer = await signup('buyer@example.test', 'Example Buyer');
await buyer.get('/new'); const pid = (await buyer.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Example Dental booking app' })).location.split('/')[2];
await buyer.get(`/p/${pid}/permission`); await buyer.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
await buyer.get(`/p/${pid}/access`); const token = (await buyer.post(`/p/${pid}/access/handover`, { dev_email: '' })).body.match(/\/h\/([\w-]{43})/)[1];
const dev = client(); await dev.get(`/h/${token}`);
const P = ACCOUNTS.find((a) => a.role === 'patient');
await dev.post(`/h/${token}`, { env: 'staging', version: '1.0-rc', att_dedicated: '1', att_data: '1', att_allowed: '1', role_1: 'Patient', login_1: '/login', user_1: P.email, pass_1: P.password, allow_1: '/account', deny_1: '/admin' });
await buyer.get(`/p/${pid}/permission/signed-in`); await buyer.post(`/p/${pid}/permission/signed-in`, { owner: '1', scope: '1' });
const org = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid).org_id;
db.prepare(`INSERT INTO clarifications (id, org_id, project_id, requirement_id, requirement_text, question, choices_json, answer, answer_kind, source, created_at) VALUES (?, ?, ?, 'R1', ?, ?, '[]', ?, 'text', 'ai', ?)`)
  .run(newId(), org, pid, 'After booking, the patient sees a confirmation message and the booking is listed in My bookings', 'Should the price be shown?', 'Yes, the price 50 000₮.', now());
await buyer.get(`/p/${pid}/obligations`);
// a test-environment control: approved by the buyer, waiting for the developer
await buyer.get(`/p/${pid}/controls`);
await buyer.post(`/p/${pid}/controls`, { kind: 'order', operation: 'books a test appointment', role: 'Patient', route: '/book', control_role: 'button', control_name: 'Confirm booking', method: 'POST', request_path: '/book', side_effects: 'one appointment in the test clinic', namespace: 'Tengvori Test', max_count: '1', days: '14', approve: '1' });
// workspace consent for reviewers
await buyer.get('/account?tab=ai'); await buyer.post('/account/review-consent', { on: '1' });

// an AI-assisted inspection report (provenance recorded by the server) for the review screens
const planId = newId(), jid = newId(), gid = newId();
const grant = { id: gid, version: 1, origins: [fx.origin], environment: 'staging', actionClass: 'synthetic_staging', maxPages: 5, maxRequests: 100, maxSteps: 20, maxMinutes: 5, publicAssets: false, expiresAt: new Date(Date.now() + 864e5).toISOString(), revoked: false };
const req = (id, statement) => ({ id, statement, importance: 'important', method: 'browser', source: { kind: 'buyer_answer' } });
const plan = { schema: 'tengvori.plan/1', projectId: pid, revision: 9, websiteCheck: { enabled: false, viewports: [] }, syntheticValues: {},
  requirements: [req('B1', 'Booking a check-up shows the booking confirmation'), req('B2', 'The services page lists the check-up price')],
  cases: [{ id: 'K7', requirementIds: ['B1'], title: 'book', steps: [{ op: 'navigate', path: '/book' }], assertions: [{ kind: 'textPresent', text: 'booking confirmation' }] },
    { id: 'K8', requirementIds: ['B2'], title: 'price', steps: [{ op: 'navigate', path: '/services' }], assertions: [{ kind: 'textPresent', text: 'check-up price' }] }] };
db.prepare(`INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_at) VALUES (?, ?, ?, 9, ?, 'd', ?)`).run(planId, org, pid, JSON.stringify(plan), now());
recordProvenance(db, planId, plan.cases, 'proposal-demo');
const att = (caseId, ok, ev) => [1, 2].map((attempt) => ({ caseId, attempt, completed: true, consoleErrors: [], finalUrl: '/', finalStatus: 200, pageText: '…', assertions: [{ index: 0, observed: ok, detail: ok ? 'shown' : 'not found', evidence: ev }] }));
const obs = { jobId: jid, grantId: gid, grantVersion: 1, planDigest: 'sha256:demo', browser: 'chromium', startedAt: now(), finishedAt: now(), stopReason: 'completed', pages: [], cases: [...att('K7', false, 'E1'), ...att('K8', true, 'E2')], evidence: [], notVisited: [], blocked: [], thirdParty: [], requestCount: 0, steps: [] };
const report = buildReport(plan, grant, obs, verify(plan, obs), { name: 'Example Dental booking app', release: 'Website and signed-in check', example: false, assisted: { reviewed: false, aiCaseIds: aiCaseIdsOf(db, planId) } });
db.prepare(`INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, created_at) VALUES (?, 1, ?, ?, ?, 'demo', ?)`).run(gid, org, pid, JSON.stringify(grant), now());
db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, state, created_at, finished_at, report_json, evidence_json) VALUES (?, ?, ?, ?, ?, 1, 'completed', ?, ?, ?, '[]')`).run(jid, org, pid, planId, gid, now(), now(), JSON.stringify(report));
refreshReviewState(db, jid);

// the founder: platform admin with two-step verification and a fresh code; one decision recorded
const founder = await signup('founder@example.test', 'Founder');
db.prepare('INSERT INTO platform_admins (user_id, granted_at) VALUES ((SELECT id FROM users WHERE email = ?), ?)').run('founder@example.test', now());
const secret = (await founder.get('/account?tab=security&enrol=1')).body.match(/name="secret" value="([A-Z2-7]{32})"/)[1];
let step = Math.floor(Date.now() / 30_000);
await founder.post('/account/mfa/enable', { secret, code: totpAt(secret, step) });
await founder.get('/review/stepup'); await founder.post('/review/stepup', { code: totpAt(secret, ++step), next: '/review' });
await founder.get(`/review/${jid}`);
await founder.get('/new'); await founder.post('/new', { url: fx.origin + '/', purpose: 'monitor', name: 'Clinic app (monitoring)' });
await founder.post(`/review/${jid}/decide`, { kind: 'requirement', id: 'B2', decision: 'confirmed', reason: 'The services page screenshot shows the check-up price.', evidence: 'E2', previous: '' });

const browser = await chromium.launch();
const shoot = async (c, path, name, o = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', colorScheme: 'light' });
  await ctx.addCookies([...c.jar].map(([n, value]) => ({ name: n, value, url: base })));
  const page = await ctx.newPage(); await page.goto(base + path); await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 80, fullPage: true, ...o }); console.log('saved', name); await ctx.close();
};
try {
  await shoot(buyer, `/p/${pid}/obligations`, 'r-obligation-review');
  await shoot(buyer, `/p/${pid}/review`, 'r-plan-review');
  await shoot(buyer, `/p/${pid}/controls`, 'r-controls-buyer');
  await shoot(dev, `/h/${token}/controls`, 'r-controls-developer');
  await shoot(founder, `/review/${jid}`, 'r-review-per-item');
  await shoot(buyer, `/p/${pid}/i/${jid}/report`, 'r-report-in-review');
  await shoot(buyer, '/account?tab=ai', 'r-settings-review-consent');
  await shoot(founder, '/billing/checkout/monitoring', 'r-checkout-confirm');
} finally {
  await browser.close(); srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true });
}

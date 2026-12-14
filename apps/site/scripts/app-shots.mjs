// Genuine application screenshots for the website: the real control app (packages/control) runs locally with an
// in-memory database, inspects the synthetic booking fixture (fictional clinic, loopback only) with the real worker,
// and Playwright captures the screens a buyer sees. No customer data, no production system.
//   npm run build && node apps/site/scripts/app-shots.mjs [out dir, default apps/site/src/shots]
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { openDb } from '../../../packages/control/dist/db.js';
import { createApp } from '../../../packages/control/dist/app.js';
import { workOnce } from '../../../packages/control/dist/worker.js';
import { Vault } from '../../../packages/control/dist/vault.js';
import { startFixture, ACCOUNTS } from '@tengvori/fixture-booking-app';

const OUT = resolve(process.argv[2] ?? 'apps/site/src/shots'); mkdirSync(OUT, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'tv-shots-'));
const fx = await startFixture({ version: 1 });
const db = openDb(':memory:');
let app;
const srv = createServer((q, s) => { void app(q, s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const vault = Vault.random();
app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, workerToken: 'w'.repeat(43), vault });
db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'synthetic', ?)").run(fx.origin, new Date().toISOString());

// set-up through HTTP, exactly as the buyer's browser posts the forms (cookies and the CSRF token are kept)
const jar = new Map(); let csrf = '';
const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
const get = async (path) => { const r = await fetch(base + path, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); csrf = b.match(/name="_csrf" value="([^"]+)"/)?.[1] ?? csrf; return { status: r.status, location: r.headers.get('location'), body: b }; };
const post = async (path, f) => { const r = await fetch(base + path, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...f, _csrf: csrf }), redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location'), body: await r.text() }; };

await get('/signup'); await post('/signup', { name: 'Example Buyer', email: 'buyer@example.test', password: 'correct horse battery', terms: '1' }); await get('/');
await get('/new'); const made = await post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Example Dental booking site' });
const pid = made.location.split('/')[2];
await get(`/p/${pid}/permission`); await post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
// the developer adds two synthetic test accounts through the handover link; the buyer approves signed-in checks
await get(`/p/${pid}/access`);
const made2 = await post(`/p/${pid}/access/handover`, { dev_email: '' }); const token = made2.body.match(/\/h\/([\w-]{43})/)?.[1]; console.log('handover link', token ? 'ok' : 'missing');
const P = ACCOUNTS.find((a) => a.role === 'patient'), S = ACCOUNTS.find((a) => a.role === 'staff' && !a.mfa);
const devJar = new Map(jar); jar.clear();
await get(`/h/${token}`);
await post(`/h/${token}`, { env: 'production', version: '1.0-rc', att_dedicated: '1', att_data: '1', att_allowed: '1', role_1: 'Patient', login_1: '/login', user_1: P.email, pass_1: P.password, allow_1: '/account', deny_1: '/admin', role_2: 'Staff', login_2: '/login', user_2: S.email, pass_2: S.password, allow_2: '/admin', deny_2: '' });
jar.clear(); for (const [k, v] of devJar) jar.set(k, v);
await get(`/p/${pid}/permission/signed-in`); await post(`/p/${pid}/permission/signed-in`, { owner: '1', scope: '1' });
await get(`/p/${pid}/review`); const st = await post(`/p/${pid}/start`, {});
const jid = st.location.match(/\/i\/([\w-]{16})/)[1];
while (await workOnce(db, { dataDir: dir, baseUrl: base, vault }, 'shots')) { /* run until the queue is empty */ }

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'en-US', colorScheme: 'light' });
await ctx.addCookies([...jar].map(([name, value]) => ({ name, value, url: base })));
const page = await ctx.newPage();
const shot = async (path, name, opts = {}) => { await page.goto(base + path); await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 82, ...opts }); console.log('saved', name); };
try {
  await shot(`/p/${pid}/i/${jid}`, 'app-inspection-summary');
  await shot(`/p/${pid}/i/${jid}/report`, 'app-report');
  await shot(`/p/${pid}/review`, 'app-plan-review');
  await shot(`/p/${pid}`, 'app-project');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(`/p/${pid}/i/${jid}/report`, 'app-report-phone');
} finally {
  await browser.close(); srv.closeAllConnections(); srv.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true });
}

// Matched captures for the before/after gallery (phase 01 and 05). Builds the site normally, serves it on loopback, runs
// the real control app on an in-memory database with the synthetic booking fixture, seeds the same synthetic states
// every time (a first-use buyer, a returning buyer with a finished inspection, the founder) and screenshots the same
// pages at the same sizes. No production system, no customer data, no model, no mail leaves the process.
//   npm run build && node scripts/overnight/capture.mjs <out dir> [--dark] [--only=name,name]
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../../packages/control/dist/app.js';
import { openDb, now } from '../../packages/control/dist/db.js';
import { workOnce } from '../../packages/control/dist/worker.js';
import { grantPilot } from '../../packages/control/dist/billing.js';
import { Vault } from '../../packages/control/dist/vault.js';
import { memoryMailer } from '../../packages/control/dist/mail.js';
import { totpAt } from '../../packages/control/dist/auth.js';
import { startFixture } from '@tengvori/fixture-booking-app';

const OUT = resolve(process.argv[2] ?? 'docs/overnight/captures/x'); mkdirSync(OUT, { recursive: true });
const DARK = process.argv.includes('--dark');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);
const AXE = process.argv.includes('--axe') ? readFileSync(resolve('node_modules/axe-core/axe.min.js'), 'utf8') : null;
execFileSync('bash', ['-c', 'env -u TENGVORI_LEGAL_DRAFTS node apps/site/build.mjs'], { stdio: 'pipe' });
const SITE = resolve('apps/site/out');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webp': 'image/webp', '.json': 'application/json' };
const site = createServer((q, s) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const f = join(SITE, p); if (!f.startsWith(SITE) || !existsSync(f)) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => site.listen(0, '127.0.0.1', r)); const S = `http://127.0.0.1:${site.address().port}`;

const dir = mkdtempSync(join(tmpdir(), 'tv-capture-')); const fx = await startFixture({ version: 1 });
const db = openDb(':memory:'); let app; const vault = Vault.random();
const srv = createServer((q, s) => { void app(q, s); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const A = `http://127.0.0.1:${srv.address().port}`;
app = createApp(db, { baseUrl: A, dataDir: dir, allowLoopbackTargets: true, vault, mailer: memoryMailer() });
db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, now());
const client = () => {
  const jar = new Map(); let csrf = '';
  const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const grab = (b) => { csrf = b.match(/name="_csrf" value="([^"]+)"/)?.[1] ?? csrf; };
  return { jar,
    get: async (p) => { const r = await fetch(A + p, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); grab(b); return { status: r.status, location: r.headers.get('location'), body: b }; },
    post: async (p, f) => { const body = new URLSearchParams({ _csrf: csrf }); for (const [k, v] of Object.entries(f)) for (const x of [v].flat()) body.append(k, x); const r = await fetch(A + p, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); keep(r); const b = await r.text(); grab(b); return { status: r.status, location: r.headers.get('location'), body: b }; },
    upload: async (p, text) => { const fd = new FormData(); fd.append('_csrf', csrf); fd.append('file', new Blob([text]), 'sow.md'); const r = await fetch(A + p, { method: 'POST', headers: { cookie: ck() }, body: fd, redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location') }; } };
};
const signup = async (email, name) => { const c = client(); await c.get('/signup'); await c.post('/signup', { name, email, password: 'correct horse battery', terms: '1' }); db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), email); return c; };
const uid = (e) => db.prepare('SELECT id FROM users WHERE email = ?').get(e).id;

// first-use buyer: an account, nothing else
const fresh = await signup('first@example.test', 'Nomin Bat');
// returning buyer: a project with a contract, an approved check, one finished inspection, monitoring plan
const buyer = await signup('buyer@example.test', 'Saraa Dorj');
await buyer.get('/new'); const pid = (await buyer.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Clinic booking app' })).location.split('/')[2];
await buyer.get(`/p/${pid}/permission`); await buyer.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
const org = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid).org_id; grantPilot(db, org, 'contract', 'founder', { credits: 2 });
await buyer.get(`/p/${pid}/requirements`);
const up = await buyer.upload(`/p/${pid}/requirements/upload`, '# Statement of work\n- The booking page must open without errors.\n- The services page must list the check-up price of 50 000 MNT.\n- The patient sees a confirmation after booking.\n- The developer must train the clinic staff.\n');
const did = up.location.split('/')[4]; const rv = await buyer.get(`/p/${pid}/d/${did}`);
await buyer.post(`/p/${pid}/d/${did}/approve`, { inc: [...rv.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})"/g)].map((m) => m[1]) });
const opt = (await buyer.get(`/p/${pid}/checks`)).body.match(/<option value="(R-[0-9a-f]{6})">/)?.[1];
if (opt) { await buyer.post(`/p/${pid}/checks`, { requirement: opt, template: 'page_available', v_path: '/' }); const chk = (await buyer.get(`/p/${pid}/checks`)).body.match(/\/checks\/([\w-]{16})\/approve/)?.[1]; if (chk) await buyer.post(`/p/${pid}/checks/${chk}/approve`, {}); }
await buyer.get(`/p/${pid}/review`); const st = await buyer.post(`/p/${pid}/start`, { ack: '1' });
const jid = st.location?.match(/\/i\/([\w-]{16})/)?.[1];
await workOnce(db, { dataDir: dir, baseUrl: A, vault }, 'w1');
// a second, empty project so lists show more than one row
await buyer.get('/new'); await buyer.post('/new', { url: fx.origin + '/', purpose: 'monitor', name: 'Shop storefront' });
// founder
const founder = await signup('founder@example.test', 'Founder');
db.prepare('INSERT INTO platform_admins (user_id, granted_at) VALUES (?, ?)').run(uid('founder@example.test'), now());
const secret = (await founder.get('/account?tab=security&enrol=1')).body.match(/name="secret" value="([A-Z2-7]{32})"/)[1];
let step = Math.floor(Date.now() / 30_000); await founder.post('/account/mfa/enable', { secret, code: totpAt(secret, step) });
await founder.get('/admin/stepup'); await founder.post('/admin/stepup', { code: totpAt(secret, ++step) });
if (DARK) db.prepare(`UPDATE users SET theme = 'dark'`).run();

const SHOTS = [
  ['site-home', null, '/', 'site'], ['site-product', null, '/product/', 'site'], ['site-how', null, '/how-it-works/', 'site'], ['site-pricing', null, '/pricing/', 'site'],
  ['site-docs', null, '/docs/', 'site'], ['site-report', null, '/example-report/', 'site'], ['site-security', null, '/security/', 'site'], ['site-contract', null, '/product/contract-verification/', 'site'],
  ['app-signup', null, '/signup', 'app'], ['app-login', null, '/login', 'app'],
  ['app-overview-first', fresh, '/', 'app'], ['app-overview', buyer, '/', 'app'], ['app-projects', buyer, '/projects', 'app'], ['app-new', buyer, '/new', 'app'],
  ['app-project', buyer, `/p/${pid}`, 'app'], ['app-run', buyer, `/p/${pid}/run`, 'app'], ['app-coverage', buyer, `/p/${pid}/coverage`, 'app'], ['app-report', buyer, `/p/${pid}/i/${jid}`, 'app'],
  ['app-requirements', buyer, `/p/${pid}/requirements`, 'app'], ['app-monitoring', buyer, '/monitoring', 'app'], ['app-usage', buyer, '/usage', 'app'], ['app-billing', buyer, '/billing', 'app'],
  ['app-settings', buyer, '/account', 'app'], ['app-developer', buyer, '/developer', 'app'], ['app-admin', founder, '/admin', 'app'], ['app-review', founder, '/review', 'app'],
].filter((x) => !ONLY.length || ONLY.includes(x[0]));
const browser = await chromium.launch(); const meta = [];
for (const [name, who, path, kind] of SHOTS) for (const lang of ['en', 'mn']) for (const view of ['desktop', 'phone']) {
  const url = kind === 'site' ? `${S}${lang === 'mn' ? (path === '/' ? '/mn/' : '/mn' + path) : path}` : A + path;
  if (who) db.prepare('UPDATE users SET locale = ?').run(lang);
  const ctx = await browser.newContext({ viewport: view === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: lang === 'mn' ? 'mn-MN' : 'en-US', isMobile: view === 'phone', hasTouch: view === 'phone', colorScheme: DARK ? 'dark' : 'light' });
  if (kind === 'app') await ctx.addCookies([...(who ? [...who.jar] : []), ['tl', lang]].map(([n, value]) => ({ name: n, value, url: A })));
  const pg = await ctx.newPage(); const errors = []; pg.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  const r = await pg.goto(url, { waitUntil: 'networkidle' }).catch((e) => ({ status: () => `ERR ${e.message.slice(0, 60)}` }));
  await pg.waitForTimeout(150);
  let axe = null;
  if (AXE && view === 'desktop') { await pg.evaluate(AXE); axe = await pg.evaluate(async () => { const r = await window.axe.run(document, { resultTypes: ['violations'] }); return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}(${v.nodes.length})`); }); }
  const vw = view === 'phone' ? 390 : 1440;
  const m = await pg.evaluate((vw) => ({ overflow: document.documentElement.scrollWidth > vw + 1, wide: [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > vw + 1 && !e.closest('[style*=overflow], .tblwrap, pre')).slice(-3).map((e) => e.tagName + '.' + String(e.className).slice(0, 40)), h1: [...document.querySelectorAll('h1')].map((x) => x.textContent.trim().slice(0, 80)), height: document.documentElement.scrollHeight, title: document.title }), vw);
  const file = `${name}-${lang}-${view}${DARK ? '-dark' : ''}.jpg`;
  await pg.screenshot({ path: join(OUT, file), type: 'jpeg', quality: 72, fullPage: true });
  if (view === 'desktop' && lang === 'en') await pg.screenshot({ path: join(OUT, `${name}-${lang}-${view}${DARK ? '-dark' : ''}-fold.jpg`), type: 'jpeg', quality: 78 });
  meta.push({ name, lang, view, dark: DARK, url: url.replace(/^http:\/\/127\.0\.0\.1:\d+/, ''), status: r?.status?.(), errors, file, ...(axe ? { axe } : {}), ...m });
  await ctx.close();
}
writeFileSync(join(OUT, 'captures.json'), JSON.stringify(meta, null, 1));
console.log(`axe serious/critical: ${meta.filter((x) => x.axe?.length).map((x) => `${x.name}-${x.lang}: ${x.axe.join(' ')}`).join(' | ') || 'none'}`);
console.log(`${meta.length} captures → ${OUT}; overflow: ${meta.filter((x) => x.overflow).map((x) => `${x.name}-${x.lang}-${x.view} [${x.wide.join(' ')}]`).join(', ') || 'none'}; console errors: ${meta.filter((x) => x.errors.length).length}; non-200: ${meta.filter((x) => x.status !== 200).map((x) => `${x.name}:${x.status}`).join(', ') || 'none'}`);
await browser.close(); srv.closeAllConnections(); srv.close(); site.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 });

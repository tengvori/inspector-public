// Phase 2 evidence: one complete synthetic flow (sign-up → inspection → report → deletion) through the real control app
// and local worker, plus EN/MN desktop/mobile screenshots of the phase 2 screens and the Legal Center drafts. In-memory
// database, synthetic booking fixture on loopback, no production system, no customer data, no model, no mail sent.
//   npm run build && TENGVORI_LEGAL_DRAFTS=1 node apps/site/build.mjs && node scripts/phase2-shots.mjs [out dir]
import { createServer } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { openDb, now, setSetting } from '../packages/control/dist/db.js';
import { createApp } from '../packages/control/dist/app.js';
import { totpAt } from '../packages/control/dist/auth.js';
import { workOnce } from '../packages/control/dist/worker.js';
import { grantPilot } from '../packages/control/dist/billing.js';
import { Vault } from '../packages/control/dist/vault.js';
import { startFixture } from '@tengvori/fixture-booking-app';

const OUT = resolve(process.argv[2] ?? 'docs/screens/phase2'); mkdirSync(OUT, { recursive: true });
const SITE_OUT = resolve('apps/site/out');
const dir = mkdtempSync(join(tmpdir(), 'tv-p2shots-'));
const fx = await startFixture({ version: 1 });
const db = openDb(':memory:');
let app;
const srv = createServer((q, s) => { void app(q, s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
// a stand-in for the GitHub API on loopback: the installation is gone (what GitHub answers after the owner uninstalls)
const gh = createServer((q, s) => { s.writeHead(404, { 'content-type': 'application/json' }); s.end('{"message":"Not Found"}'); });
await new Promise((r) => gh.listen(0, '127.0.0.1', r)); const ghBase = `http://127.0.0.1:${gh.address().port}`;
const github = { appId: '1', slug: 'tengvori-test', privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), apiBase: ghBase, webBase: ghBase };
app = createApp(db, { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault: Vault.random(), github });
db.prepare("INSERT INTO approved_targets (origin, kind, approved_at) VALUES (?, 'founder_owned', ?)").run(fx.origin, now());

// the built site with drafts, served from loopback (absolute /assets paths)
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon' };
const site = createServer((q, s) => {
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
  const f = join(SITE_OUT, p); if (!f.startsWith(SITE_OUT) || !existsSync(f)) { s.writeHead(404); s.end(); return; }
  s.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f));
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const siteBase = `http://127.0.0.1:${site.address().port}`;

const client = () => {
  const jar = new Map(); let csrf = '';
  const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); if (/Max-Age=0/.test(sc)) jar.delete(p.slice(0, i)); else jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  return { jar,
    get: async (path) => { const r = await fetch(base + path, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); csrf = b.match(/name="_csrf" value="([^"]+)"/)?.[1] ?? csrf; return { status: r.status, location: r.headers.get('location'), body: b }; },
    post: async (path, f) => { const body = new URLSearchParams({ _csrf: csrf }); for (const [k, v] of Object.entries(f)) for (const x of [v].flat()) body.append(k, x); const r = await fetch(base + path, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); keep(r); const b = await r.text(); csrf = b.match(/name="_csrf" value="([^"]+)"/)?.[1] ?? csrf; return { status: r.status, location: r.headers.get('location'), body: b }; },
    upload: async (path, text) => { const fd = new FormData(); fd.append('_csrf', csrf); fd.append('file', new Blob([text]), 'sow.md'); const r = await fetch(base + path, { method: 'POST', headers: { cookie: ck() }, body: fd, redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location') }; } };
};
const signup = async (email, name) => { const c = client(); await c.get('/signup'); await c.post('/signup', { name, email, password: 'correct horse battery', terms: '1' }); db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), email); return c; };
const flow = []; const check = (label, ok, detail = '') => { flow.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`); if (!ok) process.exitCode = 1; };
const count = (sql, ...a) => db.prepare(sql).get(...a).n;

// ── 1. one complete synthetic flow: sign-up → inspection → report → deletion ──
{
  const c = await signup('flow@example.test', 'Flow Buyer');
  const uid = db.prepare('SELECT id FROM users WHERE email = ?').get('flow@example.test').id;
  check('sign-up recorded the terms agreement and the privacy notice (version, language)', count("SELECT COUNT(*) n FROM legal_events WHERE user_id = ? AND ((doc = 'terms' AND kind = 'agreed') OR (doc = 'privacy' AND kind = 'notice_shown'))", uid) === 2);
  await c.get('/new'); const pid = (await c.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Flow clinic app' })).location.split('/')[2];
  await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
  await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, {});
  const jid = st.location?.match(/\/i\/([\w-]{16})/)?.[1]; check('inspection started', !!jid, st.location ?? String(st.status));
  check('local worker ran the inspection', await workOnce(db, { dataDir: dir, baseUrl: base }, 'w1'));
  const rep = await c.get(`/p/${pid}/i/${jid}`);
  check('report delivered', /Your inspection report/.test(rep.body));
  check('evidence files written', existsSync(join(dir, 'evidence', jid)) && readdirSync(join(dir, 'evidence', jid)).length > 0);
  const org = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid).org_id;
  await c.get('/account?tab=data');
  const del = await c.post('/account/delete-account', { password: 'correct horse battery' });
  check('account deletion re-asked for the password and completed', del.status === 303, String(del.status));
  check('user row gone', count('SELECT COUNT(*) n FROM users WHERE id = ?', uid) === 0);
  check('workspace, project, job and report gone', count('SELECT COUNT(*) n FROM orgs WHERE id = ?', org) + count('SELECT COUNT(*) n FROM projects WHERE id = ?', pid) + count('SELECT COUNT(*) n FROM jobs WHERE id = ?', jid) === 0);
  check('evidence files gone', !existsSync(join(dir, 'evidence', jid)));
  check('sessions, email log and policy records gone', count('SELECT COUNT(*) n FROM sessions WHERE user_id = ?', uid) + count('SELECT COUNT(*) n FROM mail_log WHERE recipient = ?', 'flow@example.test') + count('SELECT COUNT(*) n FROM legal_events WHERE user_id = ?', uid) === 0);
  check('no activity row still names the person', count('SELECT COUNT(*) n FROM audit WHERE user_id = ?', uid) === 0);
  const log = readFileSync(join(dir, 'deletions.log'), 'utf8');
  check('deletion log holds ids only (account and workspace markers, no email or name)', log.includes(uid) && log.includes(org) && !/flow@example|Flow Buyer/.test(log));
  check('old session no longer signs in', (await c.get('/projects')).status === 303);
}
writeFileSync(join(OUT, 'synthetic-flow.txt'), flow.join('\n') + '\n'); console.log(flow.join('\n'));

// ── 2. data for the screens ──
const buyer = await signup('buyer@example.test', 'Example Buyer');
await buyer.get('/new'); const pid = (await buyer.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Example Dental booking app' })).location.split('/')[2];
await buyer.get(`/p/${pid}/permission`); await buyer.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
const org = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid).org_id;
grantPilot(db, org, 'contract', 'founder', { credits: 1 });
// the §4 case: 20 approved, 4 a tool can check, 1 ready
const manual = Array.from({ length: 16 }, (_, i) => `- The developer must provide training session number ${i + 1} for the clinic staff.`);
const browserReq = Array.from({ length: 4 }, (_, i) => `- The booking page number ${i + 1} must open without errors.`);
await buyer.get(`/p/${pid}/requirements`); const up = await buyer.upload(`/p/${pid}/requirements/upload`, `# SOW\n${[...manual, ...browserReq].join('\n')}\n`);
const did = up.location.split('/')[4]; const rv = await buyer.get(`/p/${pid}/d/${did}`);
await buyer.post(`/p/${pid}/d/${did}/approve`, { inc: [...rv.body.matchAll(/name="inc" value="(R-[0-9a-f]{6})"/g)].map((m) => m[1]) });
const opt = (await buyer.get(`/p/${pid}/checks`)).body.match(/<option value="(R-[0-9a-f]{6})">/)[1];
await buyer.post(`/p/${pid}/checks`, { requirement: opt, template: 'page_available', v_path: '/' });
const cid = (await buyer.get(`/p/${pid}/checks`)).body.match(/\/checks\/([\w-]{16})\/approve/)[1]; await buyer.post(`/p/${pid}/checks/${cid}/approve`, {});
// a second project connected to GitHub; the owner has since uninstalled the app, and the page finds out when it reconciles
await buyer.get('/new'); const pid2 = (await buyer.post('/new', { url: fx.origin + '/', purpose: 'accept', name: 'Clinic app with source review' })).location.split('/')[2];
db.prepare(`INSERT INTO source_links (project_id, org_id, installation_id, repos_json, updated_at, state, state_reason, state_at) VALUES (?, ?, '4242', '[]', ?, 'connected', NULL, ?)`).run(pid2, org, now(), now());
// a privacy request and a published policy change waiting for the user
await buyer.get('/account?tab=data');
await buyer.post('/account/privacy-request', { kind: 'export', details: 'Please send a copy of the activity log for our auditor.' });
setSetting(db, 'legal_version_terms', '2027-01-15', null);
// the founder with two-step verification, stepped up for administration
const founder = await signup('founder@example.test', 'Founder');
db.prepare('INSERT INTO platform_admins (user_id, granted_at) VALUES ((SELECT id FROM users WHERE email = ?), ?)').run('founder@example.test', now());
const secret = (await founder.get('/account?tab=security&enrol=1')).body.match(/name="secret" value="([A-Z2-7]{32})"/)[1];
let step = Math.floor(Date.now() / 30_000);
await founder.post('/account/mfa/enable', { secret, code: totpAt(secret, step) });
await founder.get('/admin/stepup'); await founder.post('/admin/stepup', { code: totpAt(secret, ++step) });

// ── 3. screenshots ──
const browser = await chromium.launch();
const VIEW = { desktop: { width: 1280, height: 900 }, mobile: { width: 390, height: 844 } };
const setLang = (email, lang) => db.prepare('UPDATE users SET locale = ? WHERE email = ?').run(lang, email);
const shoot = async (c, url, name, lang, view, email) => {
  if (email) setLang(email, lang);
  const ctx = await browser.newContext({ viewport: VIEW[view], locale: lang === 'mn' ? 'mn-MN' : 'en-US', colorScheme: 'light', isMobile: view === 'mobile', hasTouch: view === 'mobile' });
  if (c) await ctx.addCookies([...c.jar].map(([n, value]) => ({ name: n, value, url: base })));
  const page = await ctx.newPage(); const r = await page.goto(url); await page.waitForTimeout(300);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await page.screenshot({ path: join(OUT, `${name}-${lang}-${view}.jpg`), type: 'jpeg', quality: 78, fullPage: true });
  console.log('saved', `${name}-${lang}-${view}`, r?.status(), wide ? 'HORIZONTAL OVERFLOW' : ''); await ctx.close();
  return { name: `${name}-${lang}-${view}`, status: r?.status(), overflow: wide };
};
const shots = [];
try {
  for (const lang of ['en', 'mn']) for (const view of ['desktop', 'mobile']) {
    shots.push(await shoot(buyer, `${base}/account?tab=data`, 'privacy-data', lang, view, 'buyer@example.test'));
    shots.push(await shoot(buyer, `${base}/p/${pid}/run`, 'coverage-disclosure', lang, view, 'buyer@example.test'));
    shots.push(await shoot(buyer, `${base}/p/${pid2}/source`, 'github-revoked', lang, view, 'buyer@example.test'));
    shots.push(await shoot(founder, `${base}/admin?s=privacy`, 'admin-privacy-requests', lang, view, 'founder@example.test'));
    const p = lang === 'mn' ? '/mn' : '';
    shots.push(await shoot(null, `${siteBase}${p}/legal/`, 'legal-center', lang, view));
    for (const slug of ['privacy', 'terms', 'subprocessors', 'refunds-credits']) shots.push(await shoot(null, `${siteBase}${p}/legal/drafts/${slug}/`, `draft-${slug}`, lang, view));
  }
  // print view of a draft
  const ctx = await browser.newContext(); const page = await ctx.newPage(); await page.goto(`${siteBase}/legal/drafts/privacy/`); await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: join(OUT, 'draft-privacy-print.pdf'), format: 'A4' }); await ctx.close(); console.log('saved draft-privacy-print.pdf');
  writeFileSync(join(OUT, 'shots.json'), JSON.stringify(shots, null, 1));
} finally {
  await browser.close(); srv.closeAllConnections(); srv.close(); site.close(); gh.close(); await fx.close(); db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

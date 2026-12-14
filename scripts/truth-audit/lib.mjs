// Shared harness for the product truth audit: the real control app (createApp) on loopback with an in-memory
// database, the real in-process worker (Playwright Chromium) and HTTP clients that behave like browsers (cookies, CSRF).
// Synthetic targets only; no production system, no model, no payment provider.
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDb, now } from '../../packages/control/dist/db.js';
import { createApp } from '../../packages/control/dist/app.js';
import { Vault } from '../../packages/control/dist/vault.js';
import { grantPilot } from '../../packages/control/dist/billing.js';
import { workOnce } from '../../packages/control/dist/worker.js';
import { memoryMailer } from '../../packages/control/dist/mail.js';
import { chromium } from 'playwright';

export async function harness(name, extraIn = {}) {
  const OUT = resolve('docs/audit', name); mkdirSync(OUT, { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), `tv-audit-${name}-`));
  const db = openDb(':memory:'); const vault = Vault.random(); const mails = [];
  const extra = typeof extraIn === 'function' ? extraIn(db) : extraIn;
  let app; const srv = createServer((q, s) => { void app(q, s); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const mailer = memoryMailer(); mailer.sent = mails;
  const cfg = { baseUrl: base, dataDir: dir, allowLoopbackTargets: true, vault, mailer, ...extra };
  app = createApp(db, cfg);
  const log = []; const say = (...a) => { const s = a.join(' '); log.push(s); console.log(s); };
  const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const text = (b) => unesc((b.match(/<main[\s\S]*?<\/main>/)?.[0] ?? b).replace(/<(script|style)[\s\S]*?<\/(script|style)>/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const client = () => {
    const jar = new Map(); let csrf = '';
    const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
    const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    return { jar,
      get: async (path) => { const r = await fetch(base + path, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); csrf = b.match(/name="_csrf" value="([^"]+)"/)?.[1] ?? csrf; return { status: r.status, location: r.headers.get('location'), body: b }; },
      post: async (path, f) => { const body = new URLSearchParams({ _csrf: csrf }); for (const [k, v] of Object.entries(f)) for (const x of [v].flat()) body.append(k, x); const r = await fetch(base + path, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location'), body: await r.text() }; },
      upload: async (path, name, data, fields = {}) => { const fd = new FormData(); fd.append('_csrf', csrf); for (const [k, v] of Object.entries(fields)) fd.append(k, v); fd.append('file', new Blob([data]), name); const r = await fetch(base + path, { method: 'POST', headers: { cookie: ck() }, body: fd, redirect: 'manual' }); keep(r); return { status: r.status, location: r.headers.get('location'), body: await r.text() }; } };
  };
  const signup = async (email) => { db.prepare("DELETE FROM login_failures WHERE key LIKE 'signup:%'").run(); const c = client(); await c.get('/signup'); await c.post('/signup', { name: email.split('@')[0], email, password: 'correct horse battery', terms: '1' }); db.prepare('UPDATE users SET email_verified_at = ? WHERE email = ?').run(now(), email); return c; };
  const project = async (c, origin, name, o = {}) => {
    if (!db.prepare('SELECT 1 FROM approved_targets WHERE origin = ?').get(origin)) db.prepare(`INSERT INTO approved_targets (origin, kind, note, approved_at) VALUES (?, ?, 'truth audit synthetic target', ?)`).run(origin, o.kind ?? 'founder_owned', now());
    await c.get('/new'); const r = await c.post('/new', { url: origin + '/', purpose: o.purpose ?? 'accept', name });
    if (!r.location) throw new Error(`project: ${r.status} ${text(r.body).slice(0, 200)}`);
    const pid = r.location.split('/')[2];
    await c.get(`/p/${pid}/permission`); await c.post(`/p/${pid}/permission`, { owner: '1', scope: '1' });
    const org = db.prepare('SELECT org_id FROM projects WHERE id = ?').get(pid).org_id;
    return { pid, org };
  };
  const credit = (org, productId, credits = 5) => grantPilot(db, org, productId, 'audit', productId === 'monitoring' ? { months: 1 } : { credits });
  const run = async (c, pid, form = { ack: '1' }) => {
    await c.get(`/p/${pid}/review`); const st = await c.post(`/p/${pid}/start`, form);
    const jid = st.location?.match(/\/i\/([\w-]{16})/)?.[1];
    if (!jid) return { status: st.status, error: text(st.body).slice(0, 300) };
    await workOnce(db, { dataDir: dir, baseUrl: base, vault, ...extra }, 'w');
    const j = db.prepare('SELECT state, stop_reason, report_json, entitlement_id, product_id FROM jobs WHERE id = ?').get(jid);
    return { jid, ...j, report: j.report_json ? JSON.parse(j.report_json) : null };
  };
  const save = (file, data) => writeFileSync(join(OUT, file), typeof data === 'string' ? data : JSON.stringify(data, null, 1));
  // a real Chromium screenshot of the real app page, signed in as the given client
  const shot = async (cl, path, name, w = 1280) => {
    const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: w, height: 900 } });
    await ctx.addCookies([...cl.jar].map(([n, value]) => ({ name: n, value, url: base })));
    const pg = await ctx.newPage(); await pg.goto(base + path); await pg.waitForTimeout(300);
    mkdirSync(join(OUT, 'screens'), { recursive: true }); await pg.screenshot({ path: join(OUT, 'screens', `${name}.jpg`), type: 'jpeg', quality: 70, fullPage: true }); await b.close();
  };
  const close = async () => { srv.closeAllConnections(); srv.close(); db.close(); rmSync(dir, { recursive: true, force: true }); writeFileSync(join(OUT, 'log.txt'), log.join('\n') + '\n'); };
  const work = () => workOnce(db, { dataDir: dir, baseUrl: base, vault, ...extra }, 'w');
  return { shot, work, db, vault, base, cfg, dir, mails, say, client, signup, project, credit, run, save, close, text, OUT };
}

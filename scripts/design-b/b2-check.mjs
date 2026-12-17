// Design B batch B2 checks (run 4 continuation): the inspection set-up journey on Chromium, Firefox and WebKit, plus
// server-side boundaries. Synthetic scenario only (scenario.mjs). Nothing is started: no credit is used.
//   npm run build && node scripts/design-b/b2-check.mjs <out dir> [chromium,firefox,webkit]
// Writes b2-check.json; exits 1 when any check fails.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pw from 'playwright';
import { buildScenario } from './scenario.mjs';

const OUT = resolve(process.argv[2] ?? 'b2-check'); mkdirSync(OUT, { recursive: true });
const BROWSERS = (process.argv[3] ?? 'chromium,firefox,webkit').split(',');
const s = await buildScenario(join(dirname(fileURLToPath(import.meta.url)), '../..'));
const { pid, fresh, planned, handover } = s.ids;
const results = []; const external = new Set();
const check = async (browser, name, fn) => {
  try { const detail = await fn(); results.push({ browser, name, ok: true, ...(detail ? { detail } : {}) }); }
  catch (e) { results.push({ browser, name, ok: false, error: String(e?.message ?? e).slice(0, 400) }); }
};
const must = (cond, msg) => { if (!cond) throw new Error(msg); };
const B2 = {
  wizard: ['/new', `/p/${fresh}/permission`, `/p/${fresh}/requirements`, `/p/${planned}/requirements`, `/p/${pid}/setup/access`, `/p/${planned}/review`, `/p/${pid}/review`, `/p/${planned}/run`],
  other: [`/p/${fresh}/coverage`, `/p/${planned}/coverage`, `/p/${planned}/obligations`, `/p/${planned}/checks`, `/p/${pid}/access`, `/p/${pid}/access/add`, `/p/${pid}/permission/signed-in`, `/p/${pid}/controls`, `/p/${pid}/source`],
};

// ── server-side (browser-independent) ──
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
await check('http', 'signed-out visitors are sent to sign in on every B2 screen; the developer page needs its token', async () => {
  for (const p of [...B2.wizard, ...B2.other]) { const st = (await fetch(s.base + p, { redirect: 'manual' })).status; must(st === 303 || st === 302 || st === 401, `${p} gave ${st}`); }
  must((await fetch(`${s.base}/h/${'x'.repeat(43)}`)).status === 404, 'a wrong hand-over token must be 404');
  must((await fetch(`${s.base}/h/${handover}`)).status === 200, 'the hand-over page opens with its token');
});
const other = await (async () => {
  const jar = new Map(); let csrf = ''; const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const get = async (p) => { const r = await fetch(s.base + p, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) csrf = m[1]; return { status: r.status, body: b }; };
  const post = async (p, f) => { const r = await fetch(s.base + p, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, ...f }), redirect: 'manual' }); keep(r); return r.status; };
  await get('/signup'); await post('/signup', { name: 'Other Buyer', email: 'other.b2@example.test', password: 'another horse battery', terms: '1' });
  s.db.prepare("UPDATE users SET email_verified_at = '2026-01-01T00:00:00Z' WHERE email = ?").run('other.b2@example.test');
  return { get };
})();
await check('http', 'another workspace cannot open any B2 screen of this workspace', async () => {
  for (const p of [...B2.wizard.slice(1), ...B2.other]) { const r = await other.get(p); must(r.status === 404 || r.status === 403, `${p} gave ${r.status}`); }
});
await check('http', 'live plan: credit, changes and AI are stated as the records say (no score, AI not implied)', async () => {
  const f = text((await s.get(`/p/${fresh}/requirements`)).body), pl = text((await s.get(`/p/${planned}/review`)).body), demo = text((await s.get(`/p/${pid}/review`)).body);
  must(/Uses a credit\? Not yet: confirm permission first/.test(f), 'fresh project without permission: nothing can start yet');
  must(/Uses a credit\? No: no requirement check can run yet/.test(pl), 'planned project: no requirement check can run yet');
  must(/Uses a credit\? Yes: 1 credit \(\d+ left, \d+ after\)/.test(demo), 'demo with signed-in checks on a paid plan: one credit, with what is left');
  for (const t of [f, pl, demo]) { must(/AI Off: checks come from guided templates/.test(t), 'AI must read as off'); must(!/score|readiness \d+%/i.test(t.match(/Your inspection plan.*?(Requirement → check|$)/)?.[0] ?? ''), 'no score in the plan'); }
  must(/Changes anything\? No\. Read-only/.test(pl), 'read-only stated');
  must(!/Use AI to find the requirements/.test((await s.get(`/p/${planned}/requirements`)).body), 'the AI option must not be offered while AI is off');
});
await check('http', 'traceability: the review lists every approved requirement with how, now and what is missing', async () => {
  const b = (await s.get(`/p/${planned}/review`)).body;
  const rows = [...b.matchAll(/<table class="tbl wz2-tbl">[\s\S]*?<\/table>/g)][0]?.[0] ?? '';
  must((rows.match(/<tr><td>/g) ?? []).length === 5, `expected 5 requirement rows, got ${(rows.match(/<tr><td>/g) ?? []).length}`);
  must(/No check yet/.test(rows) && /A prepared check/.test(rows), 'state and the missing piece are shown');
});
await check('http', 'final confirmation before running: what runs, what changes, cost and what happens next', async () => {
  const t = text((await s.get(`/p/${planned}/run`)).body);
  for (const w of ['What runs', 'What changes', 'Cost', 'Then']) must(t.includes(w), `missing "${w}"`);
  must(/Website checks of public pages only\. Your 5 requirement\(s\) are not checked/.test(t), 'what runs must match the records');
  must(/None of your 5 contract requirements will be verified by this run/.test(t) && /Set up requirement checks/.test(t) && /Ask your developer for help/.test(t), 'zero ready: the warning and the ways forward come before the start');
  must(/Run the free website preview/.test(t) && !/Run inspection · uses 1/.test(t), 'the start button says what it really starts');
});
await check('http', 'no wall of zero counters: coverage explains itself when empty and shows only states that occur', async () => {
  const e = (await s.get(`/p/${fresh}/coverage`)).body, f = (await s.get(`/p/${planned}/coverage`)).body;
  must(!/<b>0<\/b>/.test(e.split('rb-pagehead')[1] ?? ''), 'empty coverage shows zero counters');
  must(/Nothing to cover yet/.test(e) && /Add requirements/.test(e), 'empty coverage explains and offers the next step');
  const legend = f.match(/<ul class="cv-legend">([\s\S]*?)<\/ul>/)?.[1] ?? ''; must(legend && !/<b>0<\/b>/.test(legend), 'legend lists only present states');
  must(/<span>Approved<\/span><b>5<\/b>/.test(f), 'funnel counts approved requirements');
});
await check('http', 'consent pages state what is allowed, what never happens, for how long and how to take it back', async () => {
  for (const p of [`/p/${pid}/access`, `/p/${pid}/access/add`, `/p/${pid}/permission/signed-in`, `/p/${pid}/controls`, `/p/${pid}/source`, `/h/${handover}`]) {
    const b = p.startsWith('/h/') ? await (await fetch(s.base + p)).text() : (await s.get(p)).body;
    for (const w of ['Allowed', 'Never', 'For how long', 'Taking it back']) must(b.includes(`<b>${w}</b>`), `${p}: missing ${w}`);
  }
});

// ── browser behaviour ──
for (const bname of BROWSERS) {
  const browser = await pw[bname].launch();
  const open = async (path, { w = 1440, h = 900, lang = 'en', theme = 'light' } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, reducedMotion: 'reduce' });
    await ctx.addCookies(s.cookies().concat([{ name: 'tl', value: lang, url: s.base }]));
    const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !u.protocol.startsWith('data')) external.add(`${bname} ${r.url()}`); });
    if (lang !== 'en') await page.goto(`${s.base}/lang?to=${lang}&next=%2F`, { waitUntil: 'load' });
    const r = await page.goto(s.base + path, { waitUntil: 'networkidle' });
    return { page, errors, r, done: () => ctx.close() };
  };
  await check(bname, 'every wizard step: its reason, the five-part progress with the current step, and the live plan', async () => {
    for (const p of B2.wizard) {
      const { page, errors, r, done } = await open(p);
      must(r.status() === 200, `${p}: HTTP ${r.status()}`);
      must(await page.locator('.wz2-why dt').count() === 3, `${p}: why strip`);
      must(await page.locator('.wz2-steps li').count() === 5 && await page.locator('.wz2-steps [aria-current="step"]').count() === 1, `${p}: progress`);
      must(await page.locator('.wz2-plan').count() === 1, `${p}: live plan`);
      must(!errors.length, `${p}: ${errors.join('; ')}`); await done();
    }
  });
  await check(bname, 'keyboard: the progress steps and the primary action are reachable with Tab', async () => {
    const { page, done } = await open(`/p/${planned}/review`);
    const seen = new Set();
    // WebKit (like Safari) moves Tab through links only when the user turns that on, so there each target is checked to
    // be focusable instead; Chromium and Firefox walk the real Tab order
    if (bname === 'webkit') for (const [k, sel] of [['step', '.wz2-steps a'], ['primary', '.wz-foot .btn-dark']]) { if (await page.evaluate((q) => { const e = document.querySelector(q); e?.focus(); return !!e && document.activeElement === e; }, sel)) seen.add(k); }
    else for (let i = 0; i < 80; i++) { await page.keyboard.press('Tab');
      const t = await page.evaluate(() => { const a = document.activeElement; return a?.closest('.wz2-steps') ? 'step' : a?.matches('.wz-foot .btn-dark, .wz-foot button') ? 'primary' : ''; }); if (t) seen.add(t); if (seen.size === 2) break; }
    must(seen.has('step') && seen.has('primary'), `reached: ${[...seen].join(',') || 'nothing'}`); await done();
  });
  for (const lang of ['en', 'mn']) for (const w of [320, 360, 390, 412, 768]) await check(bname, `${lang} ${w}px: no sideways scrolling on any B2 screen`, async () => {
    const bad = [];
    for (const p of [...B2.wizard, ...B2.other]) {
      const { page, errors, done } = await open(p, { w, h: 800, lang, theme: w % 2 ? 'dark' : 'light' });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 0) bad.push(`${p} +${over}px`); if (errors.length) bad.push(`${p}: ${errors[0]}`); await done();
    }
    must(!bad.length, bad.join('; '));
  });
  await check(bname, 'the developer opens the hand-over page with the link alone and sees what is asked and what never happens', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' }); const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const r = await page.goto(`${s.base}/h/${handover}`, { waitUntil: 'networkidle' });
    must(r.status() === 200 && await page.locator('.b2-facts').count() === 1 && await page.locator('form input[type="password"], form input[name*="pass"]').count() > 0, 'page, facts and the form');
    must(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scrolling');
    must(!errors.length, errors.join('; ')); await ctx.close();
  });
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
writeFileSync(join(OUT, 'b2-check.json'), JSON.stringify({ at: new Date().toISOString(), browsers: BROWSERS, externalRequests: [...external], passed: results.length - failed.length, failed: failed.length, results }, null, 1));
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} [${r.browser}] ${r.name}${r.ok ? '' : ` — ${r.error}`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed; external requests: ${external.size ? [...external].join(', ') : 'none'}`);
await s.close(); process.exit(failed.length ? 1 : 0);

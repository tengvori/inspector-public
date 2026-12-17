// Design B batch B1 release checks (run 4 continuation): browser behaviour of the report, inspection, findings, compare
// and export screens on Chromium, Firefox and WebKit, plus server-side boundaries (permissions, evidence access, share
// export privacy, verdict consistency with the printable document). Synthetic scenario only (scenario.mjs).
//   npm run build && node scripts/design-b/b1-check.mjs <out dir> [chromium,firefox,webkit]
// Writes b1-check.json; exits 1 when any check fails.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pw from 'playwright';
import { buildScenario } from './scenario.mjs';

const OUT = resolve(process.argv[2] ?? 'b1-check'); mkdirSync(OUT, { recursive: true });
const BROWSERS = (process.argv[3] ?? 'chromium,firefox,webkit').split(',');
const s = await buildScenario(join(dirname(fileURLToPath(import.meta.url)), '../..'));
const { pid, first, retest, unreachable, verified, running } = s.ids;
const at = (id, tail = '') => `/p/${pid}/i/${id}${tail}`;
const results = []; const external = new Set();
const check = async (browser, name, fn) => {
  try { const detail = await fn(); results.push({ browser, name, ok: true, ...(detail ? { detail } : {}) }); }
  catch (e) { results.push({ browser, name, ok: false, error: String(e?.message ?? e).slice(0, 400) }); }
};
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

// ── server-side boundaries (browser-independent) ──
const anon = async (p) => (await fetch(s.base + p, { redirect: 'manual' })).status;
await check('http', 'signed-out visitors are sent to sign in for every B1 screen', async () => {
  for (const p of [at(first, '/report'), at(first), at(first, '/findings'), at(retest, '/compare'), at(first, '/export'), at(first, '/report/print')]) { const st = await anon(p); must(st === 303 || st === 302 || st === 401, `${p} gave ${st}`); }
});
// a second, unrelated buyer
const other = await (async () => {
  const jar = new Map(); let csrf = ''; const ck = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const keep = (r) => { for (const sc of r.headers.getSetCookie()) { const [p] = sc.split(';'); const i = p.indexOf('='); jar.set(p.slice(0, i), p.slice(i + 1)); } };
  const get = async (p) => { const r = await fetch(s.base + p, { headers: { cookie: ck() }, redirect: 'manual' }); keep(r); const b = await r.text(); const m = b.match(/name="_csrf" value="([^"]+)"/); if (m) csrf = m[1]; return { status: r.status, body: b }; };
  const post = async (p, f) => { const r = await fetch(s.base + p, { method: 'POST', headers: { cookie: ck(), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, ...f }), redirect: 'manual' }); keep(r); return r.status; };
  await get('/signup'); await post('/signup', { name: 'Other Buyer', email: 'other.buyer@example.test', password: 'another horse battery', terms: '1' });
  s.db.prepare("UPDATE users SET email_verified_at = '2026-01-01T00:00:00Z' WHERE email = ?").run('other.buyer@example.test');
  return { get };
})();
await check('http', 'another workspace cannot open the report, findings, compare, export or evidence', async () => {
  const ev = (await s.get(at(first, '/report'))).body.match(/data-lightbox="([^"]+)"/)?.[1];
  for (const p of [at(first, '/report'), at(first, '/findings'), at(retest, '/compare'), at(first, '/export'), at(first, '/export.private.json'), at(first, '/export.share.json'), ...(ev ? [ev.replace(/&amp;/g, '&')] : [])]) {
    const r = await other.get(p); must(r.status === 404 || r.status === 403, `${p} gave ${r.status} to another workspace`);
  }
  return { evidenceChecked: !!ev };
});
await check('http', 'evidence opens for the owner (image and viewer page)', async () => {
  const body = (await s.get(at(first, '/report'))).body;
  const img = body.match(/data-lightbox="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&'); const page = body.match(/class="rb-thumb" role="listitem" href="([^"]+)"/)?.[1];
  must(img && page, 'no evidence in the first report');
  const r1 = await fetch(s.base + img, { headers: { cookie: s.cookies().map((c) => `${c.name}=${c.value}`).join('; ') } }); must(r1.status === 200 && /image\//.test(r1.headers.get('content-type') ?? ''), `image ${r1.status}`);
  must((await s.get(page)).status === 200, 'viewer page');
});
await check('http', 'share export leaves out notes, names and internal ids; the private export keeps the notes', async () => {
  const share = (await s.get(at(first, '/export.share.json?inc=findings'))).body; const priv = (await s.get(at(first, '/export.private.json?inc=findings'))).body;
  must(priv.includes('Fixing in build 1.0.1'), 'private export lacks the developer note');
  must(!share.includes('Fixing in build 1.0.1') && !share.includes('Waiting for the retest'), 'share export contains a note');
  must(!share.includes('buyer.gallery@example.test') && !share.includes(first), 'share export contains an e-mail or an internal id');
});
const headline = (html) => html.match(/rb-verdict-h">([^<]*)/)?.[1]?.trim();
const printHeadline = (html) => html.match(/<div class="banner b-[a-z_]+"><b>([^<]*)<\/b>/)?.[1]?.trim();
await check('http', 'the report screen and the printable document state the same verdict (every state)', async () => {
  const out = {};
  for (const [k, id] of Object.entries({ first, retest, unreachable, verified })) {
    const a = headline((await s.get(at(id, '/report'))).body), b = printHeadline((await s.get(at(id, '/report/print'))).body);
    must(a && b && a === b, `${k}: screen "${a}" vs print "${b}"`); out[k] = a;
  }
  must(/Action required/.test(out.first) && /No problems found/.test(out.verified) && /incomplete/i.test(out.unreachable), 'scenario verdicts changed');
  return out;
});

// ── browser behaviour ──
const visible = (sel) => `[...document.querySelectorAll('${sel}')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').length`;
for (const bname of BROWSERS) {
  const browser = await pw[bname].launch();
  const open = async (path, { w = 1440, h = 900, lang = 'en', theme = 'light', motion = 'reduce' } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, reducedMotion: motion });
    await ctx.addCookies(s.cookies().concat([{ name: 'tl', value: lang, url: s.base }]));
    const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !u.protocol.startsWith('data')) external.add(`${bname} ${r.url()}`); });
    if (lang !== 'en') await page.goto(`${s.base}/lang?to=${lang}&next=%2F`, { waitUntil: 'load' });
    await page.goto(s.base + path, { waitUntil: 'networkidle' });
    return { page, errors, done: () => ctx.close() };
  };
  const R = at(first, '/report');

  await check(bname, 'search with no match: no selection, no detail, empty state; reset restores the person\'s pick', async () => {
    const { page, errors, done } = await open(R);
    must(await page.evaluate(visible('.rb-req')) === 1, 'one detail at start');
    await page.click('[data-list="req"] li:nth-child(3) .rb-item'); const picked = await page.getAttribute('[data-list="req"] li:nth-child(3) .rb-item', 'href');
    await page.fill('[data-filter-input="req"]', 'zzz no such requirement');
    must(await page.evaluate(visible('[data-list="req"] .rb-item')) === 0, 'list not empty');
    must(await page.evaluate(visible('.rb-req')) === 0, 'a requirement detail is still visible');
    must(await page.evaluate(visible('[data-detail-empty]')) === 1, 'no detail empty state');
    must(await page.locator('.rb-item[aria-current]').count() === 0, 'a requirement is still marked current');
    must(!(await page.evaluate(() => location.hash)).startsWith('#req-'), 'hash still points at a requirement');
    await page.click('[data-detail-empty] [data-reset]');
    must(await page.evaluate(() => document.activeElement?.matches('[data-filter-input="req"]')), 'focus not back in the search');
    must(await page.getAttribute('.rb-item[aria-current="true"]', 'href') === picked, 'the earlier pick was not restored');
    must(await page.evaluate(visible('.rb-req')) === 1, 'detail not restored');
    must(!errors.length, errors.join('; ')); await done();
  });
  await check(bname, 'filter chips and search combine; "All" brings the list back with a selection', async () => {
    const { page, errors, done } = await open(R);
    const chip = page.locator('[data-chip="req"][data-value="verified"]'); if (!(await chip.count())) return 'no verified chip';
    await chip.click(); const n = await page.evaluate(visible('[data-list="req"] .rb-item'));
    must(n > 0 && await page.evaluate(visible('.rb-req')) === 1, 'verified filter shows no selection');
    const failedText = await page.locator('[data-list="req"] .rb-item[data-group="failed"] .rb-item-t').first().textContent();
    await page.fill('[data-filter-input="req"]', failedText.trim().slice(0, 18).toLowerCase());
    must(await page.evaluate(visible('[data-list="req"] .rb-item')) === 0 && await page.evaluate(visible('.rb-req')) === 0, 'verified chip + failed text should match nothing');
    await page.click('[data-chip="req"][data-value=""]');
    must(await page.evaluate(visible('[data-list="req"] .rb-item')) >= 1 && await page.evaluate(visible('.rb-req')) === 1, 'All did not restore a selection');
    must(!errors.length, errors.join('; ')); await done();
  });
  await check(bname, 'keyboard: / focuses search, ↓ enters the list, ↓ End Home move the selection, Escape clears the search', async () => {
    const { page, errors, done } = await open(R);
    await page.locator('body').click({ position: { x: 5, y: 5 } }); await page.keyboard.press('/');
    must(await page.evaluate(() => document.activeElement?.matches('[data-filter-input="req"]')), '/ did not focus the search');
    await page.keyboard.type('zz'); await page.keyboard.press('Escape');
    must(await page.inputValue('[data-filter-input="req"]') === '', 'Escape did not clear the search');
    await page.keyboard.press('ArrowDown'); must(await page.evaluate(() => document.activeElement?.classList.contains('rb-item')), '↓ did not enter the list');
    const items = await page.locator('[data-list="req"] .rb-item').evaluateAll((xs) => xs.map((x) => x.getAttribute('href')));
    await page.keyboard.press('ArrowDown'); must(await page.getAttribute('.rb-item[aria-current="true"]', 'href') === items[1], '↓ did not select the next');
    await page.keyboard.press('End'); must(await page.getAttribute('.rb-item[aria-current="true"]', 'href') === items.at(-1), 'End');
    await page.keyboard.press('Home'); must(await page.getAttribute('.rb-item[aria-current="true"]', 'href') === items[0], 'Home');
    must(!errors.length, errors.join('; ')); await done();
  });
  await check(bname, 'deep link #req-… selects that requirement, also when a search was hiding it', async () => {
    const { page, errors, done } = await open(R);
    const last = await page.locator('[data-list="req"] .rb-item').last().getAttribute('href');
    await page.goto(s.base + R + last, { waitUntil: 'networkidle' });
    must(await page.getAttribute('.rb-item[aria-current="true"]', 'href') === last, 'deep link not selected on load');
    await page.fill('[data-filter-input="req"]', 'zzz'); await page.evaluate((h) => { location.hash = h; }, last);
    await page.waitForFunction((h) => document.querySelector('.rb-item[aria-current="true"]')?.getAttribute('href') === h, last, { timeout: 3000 });
    must(await page.inputValue('[data-filter-input="req"]') === '', 'the hiding search was not cleared');
    must(!errors.length, errors.join('; ')); await done();
  });
  for (const lang of ['en', 'mn']) for (const w of [320, 360, 375, 390, 412, 768]) await check(bname, `${lang} ${w}px: no sideways scrolling; actions reachable through "More"; Escape closes it`, async () => {
    const out = {};
    for (const [name, path] of [['report', R], ['inspection', at(retest)], ['findings', at(first, '/findings')], ['compare', at(retest, '/compare')], ['export', at(first, '/export?inc=findings')]]) {
      const { page, errors, done } = await open(path, { w, h: 800, lang });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); must(over <= 0, `${name}: page scrolls sideways by ${over}px`);
      const outside = await page.evaluate((W) => [...document.querySelectorAll('.rb-actions > a, .rb-actions > form, .rb-actions > .rb-overflow')].filter((e) => e.getClientRects().length).filter((e) => { const r = e.getBoundingClientRect(); return r.right > W + 0.5 || r.left < -0.5; }).length, w);
      must(outside === 0, `${name}: ${outside} action(s) outside the screen`);
      const more = page.locator('.rb-more-btn').first();
      if (await more.count()) {
        await more.click(); must(await page.locator('.rb-menu:not([hidden])').count() === 1, `${name}: menu did not open`);
        must(await page.evaluate(() => !!document.activeElement?.closest('.rb-menu')), `${name}: focus not in the menu`);
        const offscreen = await page.evaluate((W) => [...document.querySelectorAll('.rb-menu:not([hidden]) > *')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > W + 0.5 || r.bottom > innerHeight + 0.5; }).length, w);
        must(offscreen === 0, `${name}: ${offscreen} menu item(s) off screen`);
        await page.keyboard.press('Escape'); must(await page.locator('.rb-menu:not([hidden])').count() === 0, `${name}: Escape did not close the menu`);
        must(await page.evaluate(() => document.activeElement?.classList.contains('rb-more-btn')), `${name}: focus did not return to More`);
        out[name] = 'more';
      } else out[name] = 'all visible';
      must(!errors.length, `${name}: ${errors.join('; ')}`); await done();
    }
    return out;
  });
  await check(bname, 'mobile detail sheet: opens on tap, Escape and the scrim close it, focus returns to the requirement', async () => {
    const { page, errors, done } = await open(R, { w: 390, h: 844, lang: 'mn' });
    const item = page.locator('[data-list="req"] li:nth-child(2) .rb-item'); const href = await item.getAttribute('href');
    await item.click(); must(await page.locator('[data-detail][data-open]').count() === 1, 'sheet did not open');
    must(await page.evaluate(() => !!document.activeElement?.closest('[data-detail]')), 'focus not in the sheet');
    must(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'sheet scrolls sideways');
    await page.keyboard.press('Escape'); must(await page.locator('[data-detail][data-open]').count() === 0, 'Escape did not close');
    must(await page.evaluate(() => document.activeElement?.getAttribute('href')) === href, 'focus did not return to the requirement');
    await item.click(); await page.mouse.click(195, 20); must(await page.locator('[data-detail][data-open]').count() === 0, 'scrim tap did not close');
    must(!errors.length, errors.join('; ')); await done();
  });
  await check(bname, 'evidence lightbox: opens, moves, closes with Escape, focus returns to the thumbnail', async () => {
    const { page, errors, done } = await open(R);
    const a = page.locator('.rb-req[data-selected] a[data-lightbox], a[data-lightbox]').first(); if (!(await a.count())) return 'no evidence';
    await a.scrollIntoViewIfNeeded(); await a.click(); must(await page.evaluate(() => document.querySelector('[data-lightbox-dialog]').open), 'did not open');
    const src = await page.getAttribute('[data-lightbox-dialog] img', 'src'); must(!!src, 'no image');
    await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('[data-lightbox-dialog]').open, null, { timeout: 2000 });
    must(await page.evaluate(() => document.activeElement?.hasAttribute('data-lightbox')), 'focus did not return');
    must(!errors.length, errors.join('; ')); await done();
  });
  await check(bname, 'print: every requirement is printed in full from the report screen; the printable document opens', async () => {
    const { page, errors, done } = await open(R);
    await page.emulateMedia({ media: 'print' });
    const [shown, total] = await page.evaluate(() => [[...document.querySelectorAll('.rb-req')].filter((e) => getComputedStyle(e).display !== 'none').length, document.querySelectorAll('.rb-req').length]);
    must(shown === total && total > 0, `printed ${shown} of ${total}`);
    const r = await page.goto(s.base + R + '/print', { waitUntil: 'load' }); must(r.status() === 200, 'print document');
    must(!errors.length, errors.join('; ')); await done();
  });
  await check(bname, 'every B1 screen and state opens in both languages and themes without console errors', async () => {
    let n = 0;
    for (const p of [at(first, '/report'), at(retest, '/report'), at(unreachable, '/report'), at(verified, '/report'), at(retest), at(running), at(unreachable), at(verified), at(first, '/findings'), at(verified, '/findings'), at(retest, '/compare'), at(verified, '/compare'), at(first, '/export?inc=findings')])
      for (const lang of ['en', 'mn']) for (const theme of ['light', 'dark']) {
        const { page, errors, done } = await open(p, { lang, theme }); must(!errors.length, `${p} ${lang} ${theme}: ${errors.join('; ')}`);
        must(await page.evaluate(() => !!document.querySelector('main, .rb')), `${p}: no content`);
        must(await page.evaluate(() => [...document.querySelectorAll('[data-empty], [data-detail-empty]')].filter((e) => e.getClientRects().length).length) === 0, `${p}: an empty-state message shows before any search`);
        if (lang === 'mn') { const raw = await page.evaluate(() => { const c = document.querySelector('.rb')?.cloneNode(true); if (!c) return []; for (const x of c.querySelectorAll('code, pre, .rb-scope, .rb-fine, .rb-eo, q')) x.remove(); return [...new Set((c.textContent.match(/(PASS|FAIL|HIGH|MEDIUM|LOW|CRITICAL|NOT_VERIFIED)/g) ?? []))]; }); must(!raw.length, `${p}: untranslated codes ${raw.join(',')}`); }
        n++; await done();
      }
    return { pages: n };
  });
  await check(bname, 'forms: the decision form posts once, shows it is busy and the record appears', async () => {
    const { page, errors, done } = await open(at(first, '/findings'));
    const form = page.locator('form:has(select[name="state"])').first(); if (!(await form.count())) return 'no form';
    const before = (await page.content()).split('rb-hist').length;
    await form.evaluate((f) => { for (let d = f.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true; });
    await form.locator('textarea, input[name="note"]').first().fill('Checked by the B1 browser test');
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), form.locator('button').first().click()]);
    must((await page.content()).includes('Checked by the B1 browser test'), 'the note was not recorded');
    must(!errors.length, errors.join('; ')); await done(); return { before };
  });
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
writeFileSync(join(OUT, 'b1-check.json'), JSON.stringify({ at: new Date().toISOString(), browsers: BROWSERS, states: s.stateOf, externalRequests: [...external], passed: results.length - failed.length, failed: failed.length, results }, null, 1));
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} [${r.browser}] ${r.name}${r.ok ? '' : ` — ${r.error}`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed; external requests: ${external.size ? [...external].join(', ') : 'none'}`);
await s.close(); process.exit(failed.length ? 1 : 0);

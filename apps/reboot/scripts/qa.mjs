// Responsive, cross-browser, accessibility and keyboard checks for the three prototypes.
//   node scripts/qa.mjs <out.json>   (needs the preview on 127.0.0.1:4317; axe-core from the repo root)
import { chromium, firefox, webkit } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2] ?? 'qa.json';
const AXE = readFileSync(new URL('../../../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const BASE = 'http://127.0.0.1:4317';
const PAGES = ['/', '/pricing', '/app', '/app/new', '/app/report'];
const WIDTHS = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920, 2560];
const DIRS = ['a', 'b', 'c'];
const url = (d, lang, p) => `${BASE}/${d}/#${lang === 'mn' ? '/mn' : ''}${p}`;
const res = { responsive: [], browsers: [], axe: [], keyboard: [], zoom200: [], reducedMotion: [], errors: [] };

async function visit(page, u, wait = 900) {
  const errs = []; const on = (e) => errs.push(e.message ?? e.text()); page.on('pageerror', on);
  const con = (m) => m.type() === 'error' && errs.push(m.text()); page.on('console', con);
  await page.goto(u, { waitUntil: 'load' }); await page.waitForTimeout(wait);
  const ow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  page.off('pageerror', on); page.off('console', con);
  return { ow, errs };
}

// 1 — every page, EN and MN, ten widths (Chromium)
{
  const br = await chromium.launch();
  for (const w of WIDTHS) {
    const ctx = await br.newContext({ viewport: { width: w, height: w < 600 ? 800 : 900 } }); const page = await ctx.newPage();
    for (const d of DIRS) for (const lang of ['en', 'mn']) for (const p of PAGES) {
      const { ow, errs } = await visit(page, url(d, lang, p), 500);
      if (ow > 0 || errs.length) res.responsive.push({ w, d, lang, p, overflow: ow, errs });
    }
    await ctx.close();
  }
  res.responsiveChecked = WIDTHS.length * DIRS.length * 2 * PAGES.length;

  // 2 — axe (serious/critical) on every page, EN+MN, desktop and phone
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const ctx = await br.newContext({ viewport: { width: w, height: h } }); const page = await ctx.newPage();
    for (const d of DIRS) for (const lang of ['en', 'mn']) for (const p of PAGES) {
      await page.goto(url(d, lang, p), { waitUntil: 'load' }); await page.waitForTimeout(1500);
      await page.evaluate(AXE);
      const v = await page.evaluate(async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.filter((x) => ['serious', 'critical'].includes(x.impact)).map((x) => ({ id: x.id, n: x.nodes.length, sample: x.nodes[0]?.html.slice(0, 140) })));
      res.axe.push({ w, d, lang, p, violations: v });
    }
    await ctx.close();
  }

  // 3 — keyboard only: Tab through each home and report; focus must be visible and never on hidden elements
  for (const d of DIRS) for (const p of ['/', '/app/report']) {
    const ctx = await br.newContext({ viewport: { width: 1440, height: 900 } }); const page = await ctx.newPage();
    await page.goto(url(d, 'en', p), { waitUntil: 'load' }); await page.waitForTimeout(800);
    const seen = []; let hidden = 0, noRing = 0;
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab'); await page.waitForTimeout(60);
      const f = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const s = getComputedStyle(e); const r = e.getBoundingClientRect();
        return { tag: e.tagName, name: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40), visible: r.width > 0 && r.height > 0 && s.visibility !== 'hidden', ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== 'none' }; });
      if (!f) continue; seen.push(f.name); if (!f.visible) hidden++; if (!f.ring) noRing++;
    }
    res.keyboard.push({ d, p, stops: seen.length, hidden, withoutVisibleRing: noRing, first: seen.slice(0, 8) });
    await ctx.close();
  }

  // 4 — 200% zoom: a 1440 px window at 200% renders 720 CSS px with 2x pixels
  {
    const ctx = await br.newContext({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 }); const page = await ctx.newPage();
    for (const d of DIRS) for (const lang of ['en', 'mn']) for (const p of PAGES) { const { ow, errs } = await visit(page, url(d, lang, p), 500); res.zoom200.push({ d, lang, p, overflow: ow, errs: errs.length }); }
    await ctx.close();
  }

  // 5 — reduced motion: the hero must show its finished, readable state without autoplay
  {
    const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }); const page = await ctx.newPage();
    for (const d of DIRS) {
      await page.goto(url(d, 'en', '/'), { waitUntil: 'load' }); await page.waitForTimeout(600);
      const probe = { a: () => document.body.innerText.includes('08 / 08'), b: () => /Failed|Verified|Not checked/.test(document.querySelector('[role=region] [aria-live=polite]')?.textContent ?? ''), c: () => !!document.querySelector('svg[aria-label*="NOT ACCEPTED"], svg[aria-label*="VERIFIED"]') }[d];
      res.reducedMotion.push({ d, finalStateShown: await page.evaluate(probe) });
    }
    await ctx.close();
  }
  await br.close();
}

// 6 — Firefox and WebKit (Playwright builds; WebKit is not Safari)
for (const [name, type] of [['firefox', firefox], ['webkit', webkit]]) {
  const br = await type.launch();
  for (const w of [390, 1440]) {
    const ctx = await br.newContext({ viewport: { width: w, height: w < 600 ? 844 : 900 } }); const page = await ctx.newPage();
    for (const d of DIRS) for (const lang of ['en', 'mn']) for (const p of PAGES) {
      const { ow, errs } = await visit(page, url(d, lang, p), 900);
      res.browsers.push({ browser: name, version: br.version(), w, d, lang, p, overflow: ow, errs });
    }
    await ctx.close();
  }
  await br.close();
}

const summary = {
  responsive: { checked: res.responsiveChecked, problems: res.responsive.length },
  axeSeriousCritical: res.axe.reduce((a, r) => a + r.violations.length, 0), axePages: res.axe.length,
  keyboard: res.keyboard.map((k) => `${k.d}${k.p}: ${k.stops} stops, hidden ${k.hidden}, no ring ${k.withoutVisibleRing}`),
  zoom200Overflow: res.zoom200.filter((z) => z.overflow > 0).length,
  reducedMotion: res.reducedMotion,
  browsers: Object.entries(res.browsers.reduce((a, r) => { const k = `${r.browser} ${r.version}`; a[k] ??= { pages: 0, overflow: 0, errors: 0 }; a[k].pages++; if (r.overflow > 0) a[k].overflow++; a[k].errors += r.errs.length; return a; }, {})),
};
writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), summary, ...res }, null, 1));
console.log(JSON.stringify(summary, null, 1));
for (const r of res.responsive.slice(0, 20)) console.log('RESP', JSON.stringify(r).slice(0, 220));
for (const r of res.axe.filter((x) => x.violations.length).slice(0, 20)) console.log('AXE', JSON.stringify(r).slice(0, 300));
for (const r of res.browsers.filter((x) => x.overflow > 0 || x.errs.length).slice(0, 20)) console.log('BR', JSON.stringify(r).slice(0, 260));

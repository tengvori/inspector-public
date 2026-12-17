// Design B motion check (run 4 continuation): the B1 interactions with NORMAL motion (the gallery uses reduced motion),
// recorded as short videos and measured in the browser: frame intervals from requestAnimationFrame during each
// transition, layout shifts (Chromium's layout-shift entries) and long tasks. Headless Chromium on the machine that runs
// it: the numbers compare transitions with each other and between builds; they are not a claim about every device.
// A reduced-motion pass confirms that the same interactions then run without animation.
//   npm run build && node scripts/design-b/motion.mjs <out dir>
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildScenario } from './scenario.mjs';

const OUT = resolve(process.argv[2] ?? 'motion'); mkdirSync(OUT, { recursive: true });
const s = await buildScenario(join(dirname(fileURLToPath(import.meta.url)), '../..'));
const { pid, first, retest } = s.ids; const R = `/p/${pid}/i/${first}/report`;
const browser = await chromium.launch();

// frame sampler: rAF timestamps while `fn` runs plus `ms` afterwards
const SAMPLER = `window.__tv = { frames: [], shifts: 0, longTasks: 0 };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__tv.shifts += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { window.__tv.longTasks += l.getEntries().length; }).observe({ type: 'longtask', buffered: true }); } catch {}`;
const sample = async (page, label, fn, ms = 700) => {
  await page.evaluate(() => { window.__tv.frames = []; window.__tv.on = true; const run = (window.__tv.run ?? 0) + 1; window.__tv.run = run; const loop = (t) => { if (!window.__tv.on || window.__tv.run !== run) return; window.__tv.frames.push(t); requestAnimationFrame(loop); }; requestAnimationFrame(loop); window.__tv.shift0 = window.__tv.shifts; window.__tv.lt0 = window.__tv.longTasks; });
  await fn(); await page.waitForTimeout(ms);
  const r = await page.evaluate(() => { window.__tv.on = false; const f = window.__tv.frames; const d = f.slice(1).map((t, i) => t - f[i]).sort((a, b) => a - b);
    return { frames: f.length, p50: d[Math.floor(d.length * 0.5)] ?? null, p95: d[Math.floor(d.length * 0.95)] ?? null, max: d.at(-1) ?? null, over25ms: d.filter((x) => x > 25).length, layoutShift: +(window.__tv.shifts - window.__tv.shift0).toFixed(4), longTasks: window.__tv.longTasks - window.__tv.lt0 }; });
  const anims = await page.evaluate(() => document.getAnimations().filter((x) => x.playState === 'running').length);
  return { label, ...r, stillRunningAfter: anims };
};

const runs = [];
for (const [vw, w, h] of [['desktop', 1440, 900], ['phone', 390, 844]]) for (const motion of ['no-preference', 'reduce']) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: motion, recordVideo: motion === 'no-preference' ? { dir: OUT, size: { width: w, height: h } } : undefined });
  await ctx.addCookies(s.cookies().concat([{ name: 'tl', value: vw === 'phone' ? 'mn' : 'en', url: s.base }]));
  await ctx.addInitScript(SAMPLER);
  const page = await ctx.newPage(); const m = [];
  // entrance: measure from navigation (sampler starts on the first frame)
  await page.goto(s.base + R, { waitUntil: 'commit' });
  m.push(await sample(page, 'report entrance (hero, stamp, ring, count-up)', async () => { await page.waitForLoadState('networkidle'); }, 900));
  if (vw === 'desktop') {
    m.push(await sample(page, 'select a requirement', () => page.click('[data-list="req"] li:nth-child(3) .rb-item')));
    m.push(await sample(page, 'filter chip', () => page.click('[data-chip="req"][data-value="verified"]')));
    m.push(await sample(page, 'search typing → no match → reset', async () => { await page.fill('[data-filter-input="req"]', 'zzz'); await page.click('[data-detail-empty] [data-reset]'); }));
    await page.click('[data-list="req"] li:nth-child(1) .rb-item'); const a = page.locator('.rb-req[data-selected] a[data-lightbox]').first();
    if (await a.count()) { await a.scrollIntoViewIfNeeded(); m.push(await sample(page, 'evidence lightbox open + close', async () => { await a.click(); await page.waitForTimeout(350); await page.keyboard.press('Escape'); })); }
    await page.goto(s.base + `/p/${pid}/i/${retest}/compare`, { waitUntil: 'commit' });
    m.push(await sample(page, 'compare entrance (before → after rows)', async () => { await page.waitForLoadState('networkidle'); }, 800));
  } else {
    m.push(await sample(page, 'bottom sheet open', () => page.click('[data-list="req"] li:nth-child(2) .rb-item')));
    m.push(await sample(page, 'bottom sheet dismiss (Escape)', () => page.keyboard.press('Escape')));
    await page.evaluate(() => scrollTo(0, 0));
    m.push(await sample(page, 'overflow menu open + close', async () => { await page.click('.rb-hero .rb-more-btn'); await page.waitForTimeout(300); await page.keyboard.press('Escape'); }));
  }
  const video = page.video(); await ctx.close();
  if (video) { const p = await video.path(); const name = `motion-${vw}.webm`; renameSync(p, join(OUT, name)); }
  runs.push({ viewport: vw, motion, measurements: m });
}
await browser.close();
const cpu = (await import('node:os')).cpus()[0]?.model;
writeFileSync(join(OUT, 'motion.json'), JSON.stringify({ at: new Date().toISOString(), machine: cpu, browser: 'headless Chromium (Playwright)', note: 'frame intervals in ms from requestAnimationFrame; headless rendering on this machine', runs }, null, 1));
for (const r of runs) { console.log(`\n${r.viewport} · ${r.motion}`); for (const x of r.measurements) console.log(`  ${x.label}: frames ${x.frames}, p50 ${x.p50?.toFixed(1)}ms, p95 ${x.p95?.toFixed(1)}ms, max ${x.max?.toFixed(1)}ms, >25ms ${x.over25ms}, CLS ${x.layoutShift}, long tasks ${x.longTasks}, still running ${x.stillRunningAfter}`); }
await s.close(); process.exit(0);

// Lab performance measurements of the three prototypes in Chromium (Playwright + DevTools protocol).
//   node scripts/perf.mjs <out.json>        (needs the preview on 127.0.0.1:4317)
// For each direction and profile: cold load (cache disabled) → transfer by type, LCP, CLS, long tasks / blocking time;
// then frame timing while its signature animation runs, interaction latency (Event Timing) and idle CPU.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const OUT = process.argv[2] ?? 'perf.json';
const PROFILES = [
  { name: 'desktop', viewport: { width: 1440, height: 900 }, cpu: 1, net: null },
  { name: 'mobile-lab', viewport: { width: 390, height: 844 }, cpu: 4, net: { latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 } },
];
const DIRS = {
  a: { home: '/a/', report: '/a/#/app/report', animate: async (p) => { await p.locator('button[aria-label^="1."]').first().click(); await p.locator('button[aria-label^="Play"]').first().click().catch(() => {}); }, animMs: 9000,
       interact: async (p) => { for (const n of ['Failed', 'Not checked', 'All']) { await p.getByRole('tab', { name: new RegExp('^' + n) }).first().click(); await p.waitForTimeout(250); } } },
  b: { home: '/b/', report: '/b/#/app/report', animate: async (p) => { await p.getByRole('option').nth(1).click(); await p.waitForTimeout(1900); await p.getByRole('option').nth(3).click(); await p.waitForTimeout(1900); await p.getByRole('button', { name: /v2 · after/ }).click(); }, animMs: 6000,
       interact: async (p) => { if (!(await p.getByRole('tab', { name: /^Evidence/ }).first().isVisible())) { await p.getByRole('button', { name: /Patient cannot open/ }).first().click(); await p.waitForTimeout(600); } for (const n of ['Evidence', 'Steps', 'Retest', 'Overview']) { await p.getByRole('tab', { name: new RegExp('^' + n) }).first().click(); await p.waitForTimeout(250); } } },
  c: { home: '/c/', report: '/c/#/app/report', animate: async (p) => { await p.getByRole('button', { name: /Replay/ }).click(); await p.waitForTimeout(3600); await p.getByRole('button', { name: /After the fix/ }).first().click(); }, animMs: 5500,
       interact: async (p) => { for (const n of ['Failed', 'Not checked', 'All']) { await p.getByRole('button', { name: new RegExp('^' + n) }).first().click(); await p.waitForTimeout(250); } } },
};

const OBS = () => {
  window.__m = { lcp: 0, cls: 0, long: [], events: [] };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.long.push(e.duration); }).observe({ type: 'longtask', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) window.__m.events.push(e.duration); }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
};

async function frames(page, ms) {
  return page.evaluate((ms) => new Promise((res) => { const t = []; const t0 = performance.now(); const f = (now) => { t.push(now); if (now - t0 < ms) requestAnimationFrame(f); else res(t); }; requestAnimationFrame(f); }), ms);
}
const stats = (ts) => {
  const d = ts.slice(1).map((v, i) => v - ts[i]).sort((a, b) => a - b);
  const q = (p) => +(d[Math.min(d.length - 1, Math.floor(d.length * p))] ?? 0).toFixed(1);
  return { frames: d.length, meanMs: +(d.reduce((a, b) => a + b, 0) / Math.max(1, d.length)).toFixed(1), p95Ms: q(0.95), p99Ms: q(0.99), over25ms: d.filter((x) => x > 25).length, over50ms: d.filter((x) => x > 50).length };
};

const br = await chromium.launch();
const results = [];
for (const prof of PROFILES) for (const [dir, cfg] of Object.entries(DIRS)) for (const which of ['home', 'report']) {
  const ctx = await br.newContext({ viewport: prof.viewport, deviceScaleFactor: prof.viewport.width < 600 ? 2 : 1 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Performance.enable');
  if (prof.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: prof.cpu });
  if (prof.net) await cdp.send('Network.emulateNetworkConditions', { offline: false, ...prof.net });
  const types = {}; const reqType = new Map();
  cdp.on('Network.responseReceived', (e) => reqType.set(e.requestId, e.type));
  cdp.on('Network.loadingFinished', (e) => { const t = reqType.get(e.requestId) ?? 'Other'; types[t] = (types[t] ?? 0) + e.encodedDataLength; });
  await page.addInitScript(OBS);
  const t0 = Date.now();
  await page.goto('http://127.0.0.1:4317' + cfg[which], { waitUntil: 'load' });
  await page.waitForTimeout(prof.net ? 4000 : 2500);
  const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { ttfb: n.responseStart, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd }; });
  const load = await page.evaluate(() => ({ lcp: window.__m.lcp, cls: window.__m.cls, long: window.__m.long }));
  const r = { dir, page: which, profile: prof.name, transferKB: Object.fromEntries(Object.entries(types).map(([k, v]) => [k, +(v / 1024).toFixed(1)])), totalKB: +(Object.values(types).reduce((a, b) => a + b, 0) / 1024).toFixed(1),
    ttfbMs: Math.round(nav.ttfb), dclMs: Math.round(nav.dcl), loadMs: Math.round(nav.load), lcpMs: Math.round(load.lcp), cls: +load.cls.toFixed(3),
    longTasks: load.long.length, tbtMs: Math.round(load.long.reduce((a, d) => a + Math.max(0, d - 50), 0)), wallMs: Date.now() - t0 };
  if (which === 'home') {
    const fp = frames(page, cfg.animMs);
    await cfg.animate(page).catch((e) => (r.animError = e.message));
    r.animation = stats(await fp);
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(1500);
    const m1 = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    await page.waitForTimeout(5000);
    const m2 = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    r.idleCpuPct = +(((m2.TaskDuration - m1.TaskDuration) / 5) * 100).toFixed(2);
  } else {
    await page.evaluate(() => { window.__m.events = []; });
    await cfg.interact(page).catch((e) => (r.interactError = e.message));
    const ev = await page.evaluate(() => window.__m.events);
    r.interaction = { measured: ev.length, maxMs: ev.length ? Math.max(...ev) : null, note: 'Event Timing entries ≥16 ms only; fewer entries means faster interactions' };
  }
  results.push(r);
  console.log(JSON.stringify(r));
  await ctx.close();
}
await br.close();
writeFileSync(OUT, JSON.stringify({ measuredAt: new Date().toISOString(), browser: 'Chromium (Playwright, headless)', note: 'Lab measurements on the founder workstation, local server on 127.0.0.1; not field data. mobile-lab = 4x CPU slowdown + 1.6 Mbps / 150 ms RTT.', results }, null, 1));

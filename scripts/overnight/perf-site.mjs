// Phase 2.6: lab performance of built site pages (apps/site/out) in Chromium. Cold load per page and profile:
// transfer bytes by type (gzip as nginx serves it), FCP, LCP, CLS, total blocking time (long tasks over 50 ms).
// Usage: node scripts/overnight/perf-site.mjs <out.json> <url>...
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync, writeFileSync } from 'node:fs'; import { join, extname } from 'node:path'; import { gzipSync } from 'node:zlib';
const OUT = 'apps/site/out'; const [file, ...urls] = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end('nf'); }
  let body = readFileSync(f); const h = { 'content-type': T[extname(f)] ?? 'application/octet-stream' }; if (/\.(html|css|js|svg)$/.test(f)) { body = gzipSync(body); h['content-encoding'] = 'gzip'; } s.writeHead(200, h); s.end(body); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PROFILES = [{ name: 'desktop', vp: { width: 1440, height: 900 }, cpu: 1, net: null }, { name: 'mobile-lab', vp: { width: 390, height: 844 }, cpu: 4, net: { latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 } }];
const b = await chromium.launch(); const res = [];
for (const pr of PROFILES) for (const u of urls) {
  const ctx = await b.newContext({ viewport: pr.vp, colorScheme: 'dark' }); const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
  await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }); await cdp.send('Emulation.setCPUThrottlingRate', { rate: pr.cpu });
  if (pr.net) await cdp.send('Network.emulateNetworkConditions', { offline: false, ...pr.net });
  const bytes = {}; cdp.on('Network.loadingFinished', (e) => { const t = types[e.requestId] ?? 'other'; bytes[t] = (bytes[t] ?? 0) + e.encodedDataLength; }); const types = {}; cdp.on('Network.responseReceived', (e) => { types[e.requestId] = e.type.toLowerCase(); });
  await p.addInitScript(() => { window.__m = { lcp: 0, cls: 0, tbt: 0 }; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.tbt += Math.max(0, e.duration - 50); }).observe({ type: 'longtask', buffered: true }); });
  await p.goto(`http://127.0.0.1:${srv.address().port}/${u.replace(/^\//, '')}`, { waitUntil: 'load' }); await p.waitForTimeout(3000);
  const m = await p.evaluate(() => ({ ...window.__m, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null, dom: performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd }));
  const r = { profile: pr.name, url: u, kb: Object.fromEntries(Object.entries(bytes).map(([k, v]) => [k, Math.round(v / 1024)])), totalKb: Math.round(Object.values(bytes).reduce((a, x) => a + x, 0) / 1024), fcpMs: Math.round(m.fcp), lcpMs: Math.round(m.lcp), cls: +m.cls.toFixed(3), tbtMs: Math.round(m.tbt) };
  res.push(r); console.log(JSON.stringify(r)); await ctx.close();
}
writeFileSync(file, JSON.stringify(res, null, 2)); await b.close(); srv.close();

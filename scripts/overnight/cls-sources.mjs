// Which elements move on load (layout-shift sources), phone lab profile, built site from apps/site/out.
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path'; import { gzipSync } from 'node:zlib';
const OUT = 'apps/site/out'; const T = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end(); } let b = readFileSync(f); const h = { 'content-type': T[extname(f)] ?? 'application/octet-stream' }; if (/\.(html|css|js|svg)$/.test(f)) { b = gzipSync(b); h['content-encoding'] = 'gzip'; } s.writeHead(200, h); s.end(b); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch();
for (const u of (process.argv[2] ?? 'index.html').split(',')) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' }); const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
  await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  if (process.env.BLOCK) await p.route(new RegExp(process.env.BLOCK), (r) => r.abort());
  await p.addInitScript(() => { window.__s = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__s.push({ t: Math.round(e.startTime), v: +e.value.toFixed(4), src: (e.sources || []).map((s) => { const n = s.node; const d = n && n.nodeType === 1 ? n : n?.parentElement; return d ? `${d.tagName.toLowerCase()}${d.id ? '#' + d.id : ''}.${String(d.className).split(' ').slice(0, 3).join('.')} [${(d.textContent || '').trim().slice(0, 40)}] ${JSON.stringify(s.previousRect && { y: Math.round(s.previousRect.y), h: Math.round(s.previousRect.height) })}->${JSON.stringify(s.currentRect && { y: Math.round(s.currentRect.y), h: Math.round(s.currentRect.height) })}` : 'text/shadow'; }) }); }).observe({ type: 'layout-shift', buffered: true }); });
  await p.goto(`http://127.0.0.1:${srv.address().port}/${u}`, { waitUntil: 'load' }); await p.waitForTimeout(3500);
  const s = await p.evaluate(() => window.__s); console.log(u, 'CLS', s.reduce((a, x) => a + x.v, 0).toFixed(3)); for (const x of s) console.log(' ', x.t + 'ms', x.v, x.src.join(' | ').slice(0, 400));
  await ctx.close();
}
await b.close(); srv.close();

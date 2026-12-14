// Phase 2.6: screen recordings (webm) of the showcase and the pricing page at desktop and phone width, from apps/site/out.
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync, mkdirSync, renameSync } from 'node:fs'; import { join, extname } from 'node:path';
const OUT = 'apps/site/out'; const dir = process.argv[2]; mkdirSync(dir, { recursive: true });
const T = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
const b = await chromium.launch();
for (const [w, h, tag] of [[1440, 900, 'desktop'], [390, 844, 'phone']]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: 'dark', recordVideo: { dir, size: { width: w, height: h } } }); const p = await ctx.newPage();
  await p.goto(`${base}/index.html`); await p.waitForTimeout(1200);
  await p.locator('#tv-showcase').scrollIntoViewIfNeeded(); await p.waitForTimeout(800);
  const tabs = p.locator('#tv-showcase [role=tab]'); for (let n = 0; n < 8; n++) { await tabs.nth(n).click(); await p.waitForTimeout(1600); }
  await p.goto(`${base}/pricing/`); await p.waitForTimeout(1200);
  const q = p.locator('#tv-pricing [aria-pressed]'); await q.nth(2).click(); await p.waitForTimeout(1200); await q.nth(3).click(); await p.waitForTimeout(1200);
  await p.locator('#tv-pricing button[aria-controls="pr-det-contract"]').click(); await p.waitForTimeout(1200);
  await p.locator('#tv-pricing button[aria-controls="pr-compare"]').scrollIntoViewIfNeeded(); await p.locator('#tv-pricing button[aria-controls="pr-compare"]').click(); await p.waitForTimeout(1800);
  await p.mouse.wheel(0, 1400); await p.waitForTimeout(1500); await p.mouse.wheel(0, 1400); await p.waitForTimeout(1500);
  const v = p.video(); await ctx.close(); renameSync(await v.path(), join(dir, `${tag}-showcase-pricing.webm`));
}
await b.close(); srv.close(); console.log('done');

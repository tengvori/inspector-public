// Phase 2.6: full-page screenshots of built site pages at desktop (1440) and phone (390) widths, served from apps/site/out.
// Usage: node scripts/overnight/shots-26.mjs <outDir> <url>... ; prints console errors and horizontal overflow per page.
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync, mkdirSync } from 'node:fs'; import { join, extname } from 'node:path';
const OUT = 'apps/site/out'; const [dir, ...urls] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
const T = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end('nf'); } s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch();
for (const [w, h, tag] of [[1440, 900, 'desktop'], [390, 844, 'phone']]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, colorScheme: 'dark' }); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  for (const u of urls) {
    await p.goto(`http://127.0.0.1:${srv.address().port}/${u.replace(/^\//, '')}`, { waitUntil: 'load' }); await p.waitForTimeout(1200);
    // scroll through so in-view animations settle, then back to the top
    const H = await p.evaluate(() => document.documentElement.scrollHeight); for (let y = 0; y < H; y += 600) { await p.evaluate((v) => scrollTo(0, v), y); await p.waitForTimeout(90); }
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(400);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.screenshot({ path: `${dir}/${tag}${u.replace(/\W+/g, '_')}.jpg`, fullPage: true, quality: 70, type: 'jpeg' });
    console.log(tag, u, 'overflow', over);
  }
  console.log(tag, 'errors:', errs.length ? errs : 'none'); await p.close();
}
await b.close(); srv.close();

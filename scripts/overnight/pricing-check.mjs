// The B pricing island on the built site: answer the two questions and capture the result (desktop and phone).
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path';
const OUT = 'apps/site/out'; const [dir, base = ''] = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const B = base || `http://127.0.0.1:${srv.address().port}`;
const b = await chromium.launch();
for (const [w, h] of [[1440, 900], [390, 844]]) for (const lang of ['', '/mn']) {
  const p = await b.newPage({ viewport: { width: w, height: h } }); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto(`${B}${lang}/pricing/`, { waitUntil: 'load' }); await p.waitForTimeout(800);
  const host = p.locator('#tv-pricing'); const btns = host.locator('fieldset button');
  await btns.nth(1).click(); await btns.nth(3).click(); await p.waitForTimeout(700);
  const fits = await host.locator('article.ring-2 h2').first().textContent().catch(() => '?');
  const ow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await p.screenshot({ path: `${dir}/pricing${lang.replace('/', '-')}-${w}.jpg`, type: 'jpeg', quality: 72, fullPage: w < 600 });
  console.log(w, lang || '/en', 'recommended:', fits, ow > 0 ? 'OVERFLOW ' + ow : '', errs.length ? 'ERR ' + errs.join(' | ') : '');
  await p.close();
}
await b.close(); srv.close();

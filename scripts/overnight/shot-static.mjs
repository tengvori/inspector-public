// Screenshot built site pages served from apps/site/out on loopback.
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path';
const OUT = 'apps/site/out'; const [dir, ...urls] = process.argv.slice(2);
const T = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
for (const u of urls) { await p.goto(`http://127.0.0.1:${srv.address().port}${u}`, { waitUntil: 'load' }); await p.waitForTimeout(700); await p.screenshot({ path: `${dir}/${u.replace(/\W+/g, '_')}.jpg`, type: 'jpeg', quality: 72 }); }
console.log('errors:', errs.length ? errs : 'none'); await b.close(); srv.close();

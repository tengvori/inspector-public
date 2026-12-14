// axe (colour contrast) on the home page with the islands running, at several moments after load.
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path';
const OUT = 'apps/site/out'; const AXE = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const T = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch();
for (const u of process.argv.slice(2)) for (const wait of [0, 60, 400]) {
  const p = await (await b.newContext({ viewport: { width: 1920, height: 900 } })).newPage(); await p.goto(`http://127.0.0.1:${srv.address().port}${u}`, { waitUntil: 'load' }); await p.setViewportSize({ width: 1440, height: 900 }); for (let y = 0; y < 9000; y += 500) { await p.evaluate((v) => scrollTo(0, v), y); await p.waitForTimeout(80); } await p.waitForTimeout(wait + 700); await p.evaluate(AXE);
  const v = await p.evaluate(async () => (await axe.run(document, { runOnly: ['color-contrast'] })).violations.flatMap((x) => x.nodes.map((n) => n.target.join(' > ').slice(0, 90) + ' :: ' + (n.any[0]?.message ?? '').slice(48, 150))));
  console.log(u, wait + 'ms', v.length ? '\n  ' + v.join('\n  ') : 'none');
}
await b.close(); srv.close();

// axe on a built site page with JavaScript disabled (what crawlers and no-JS visitors get).
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path';
const OUT = 'apps/site/out'; const AXE = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const T = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch(); const ctx = await b.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
for (const u of process.argv.slice(2)) { await p.goto(`http://127.0.0.1:${srv.address().port}${u}`); await p.addScriptTag({ content: AXE }).catch(() => {});
  const ctx2 = await b.newContext({ viewport: { width: 1440, height: 900 } }); await ctx2.close();
  const html = await p.content(); const p2 = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); await p2.route('**/island.js*', (r) => r.abort()); await p2.goto(`http://127.0.0.1:${srv.address().port}${u}`); await p2.waitForTimeout(300); await p2.evaluate(AXE);
  const v = await p2.evaluate(async () => (await axe.run(document, { runOnly: ['color-contrast'] })).violations.flatMap((x) => x.nodes.map((n) => n.html.slice(0, 120) + ' :: ' + n.any[0]?.message?.slice(0, 110))));
  console.log(u, v.length ? v.join('\n') : 'no contrast issue'); }
await b.close(); srv.close();

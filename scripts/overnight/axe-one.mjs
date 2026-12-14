// axe colour-contrast detail for one built site page, served from apps/site/out on loopback. node scripts/overnight/axe-one.mjs /mn/
import { createServer } from 'node:http'; import { chromium } from 'playwright'; import { existsSync, readFileSync } from 'node:fs'; import { extname, join, resolve } from 'node:path';
const S = resolve('apps/site/out'); const T = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const srv = createServer((q, s) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const f = join(S, p); if (!existsSync(f)) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const br = await chromium.launch(); const pg = await br.newPage({ viewport: { width: Number(process.argv[3] ?? 1440), height: 900 } });
await pg.goto(`http://127.0.0.1:${srv.address().port}${process.argv[2] ?? '/'}`); await pg.evaluate(readFileSync('node_modules/axe-core/axe.min.js', 'utf8'));
const v = await pg.evaluate(async () => (await axe.run(document, { runOnly: ['color-contrast'] })).violations.flatMap((x) => x.nodes.map((n) => n.target.join(' ') + ' :: ' + n.failureSummary.replace(/\s+/g, ' ').slice(0, 220))));
const o = await pg.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 5).map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`));
console.log(v.join('\n') || 'no contrast issue'); console.log('wider than viewport:', o.join(' | ') || 'none'); await br.close(); srv.close();

// Phase 2.6: axe (all rules, serious + critical) on home and pricing, EN/MN, desktop + phone, in the states a visitor
// reaches: after load, every showcase tab, card details and the comparison table open. Shadow roots are included by axe.
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path';
const OUT = 'apps/site/out'; const AXE = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const T = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}`;
const b = await chromium.launch(); let total = 0;
const run = async (p, label) => { await p.waitForTimeout(700); await p.addScriptTag({ content: AXE });
  const v = await p.evaluate(async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.filter((x) => ['serious', 'critical'].includes(x.impact)).flatMap((x) => x.nodes.map((n) => `${x.id}: ${n.target.join(' > ').slice(0, 100)}`)));
  total += v.length; console.log(label, v.length ? '\n  ' + v.join('\n  ') : 'none'); };
for (const [w, h] of [[1440, 900], [390, 844]]) for (const lang of ['', 'mn/']) {
  const p = await (await b.newContext({ viewport: { width: w, height: h }, colorScheme: 'dark' })).newPage();
  await p.goto(`${base}/${lang}index.html`); await run(p, `${w} ${lang}home load`);
  const tabs = p.locator('#tv-showcase [role=tab]'); for (let n = 0; n < 8; n++) { await tabs.nth(n).click(); await run(p, `${w} ${lang}home showcase ${n + 1}`); }
  await p.goto(`${base}/${lang}pricing/`); await run(p, `${w} ${lang}pricing load`);
  const det = p.locator('#tv-pricing button[aria-controls^="pr-det-"]'); for (let n = 0; n < 4; n++) await det.nth(n).click();
  await p.locator('#tv-pricing button[aria-controls="pr-compare"]').click(); await run(p, `${w} ${lang}pricing details+compare open`);
  await p.close();
}
console.log('TOTAL serious/critical:', total); await b.close(); srv.close();

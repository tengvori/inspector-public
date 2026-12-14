// Visual QA: screenshot every public route at the required widths through the automation browser (port 9334).
//   node apps/site/scripts/shots.mjs http://127.0.0.1:8777 apps/site/out/_shots
// Writes <out>/<width>/<route>.png and a contact-sheet index.html.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/Users/worka/Documents/Work/Upwork/');
const puppeteer = require('puppeteer-core');

const BASE = process.argv[2] ?? 'http://127.0.0.1:8777';
const OUT = path.resolve(process.argv[3] ?? 'apps/site/out/_shots');
const WIDTHS = [1920, 1440, 1024, 768, 390];
const ROUTES = ['/', '/product/', '/product/ai-inspector/', '/product/contract-verification/', '/product/source-review/',
  '/product/api-testing/', '/product/monitoring/', '/how-it-works/', '/solutions/', '/solutions/business-owners/',
  '/solutions/startups/', '/solutions/software-buyers/', '/pricing/', '/security/', '/developers/', '/about/',
  '/contact/', '/changelog/', '/terms/', '/refund/', '/acceptable-use/', '/subprocessors/', '/privacy/',
  '/example-report/', '/404.html', '/mn/', '/mn/product/', '/mn/pricing/', '/mn/security/', '/mn/contact/'];

const name = (r) => (r === '/' ? 'home' : r.replace(/^\//, '').replace(/\/$/, '').replace(/[/.]/g, '_'));
const b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9334', defaultViewport: null, protocolTimeout: 180000 });
const p = await b.newPage();
const errors = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push(`${p.url()} :: ${m.text()}`); });
p.on('pageerror', (e) => errors.push(`${p.url()} :: ${e.message}`));

for (const w of WIDTHS) {
  fs.mkdirSync(path.join(OUT, String(w)), { recursive: true });
  await p.setViewport({ width: w, height: w < 500 ? 844 : 1000, deviceScaleFactor: 1, isMobile: w < 500, hasTouch: w < 500 });
  for (const r of ROUTES) {
    await p.goto(BASE + r, { waitUntil: 'networkidle2', timeout: 60000 });
    await new Promise((x) => setTimeout(x, 700));
    // scroll through so every reveal animation has run before the full-page capture
    await p.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); }
      window.scrollTo(0, 0);
    });
    await new Promise((x) => setTimeout(x, 400));
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 2) errors.push(`${r} @${w}px: ${over}px horizontal overflow`);
    await p.screenshot({ path: path.join(OUT, String(w), name(r) + '.png'), fullPage: true });
  }
  console.log(`${w}px done`);
}
await p.close();
b.disconnect();

const sheet = `<!doctype html><meta charset="utf-8"><title>Tengvori site QA</title>
<style>body{font:14px system-ui;background:#111;color:#eee;margin:0;padding:24px}h2{margin:28px 0 10px}
.row{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
figure{margin:0;background:#1a1a1a;border:1px solid #333;border-radius:8px;overflow:hidden}
img{width:100%;display:block}figcaption{padding:6px 8px;font-size:12px;color:#aaa}</style>
${WIDTHS.map((w) => `<h2>${w}px</h2><div class="row">${ROUTES.map((r) => `<figure><img loading="lazy" src="${w}/${name(r)}.png"><figcaption>${r}</figcaption></figure>`).join('')}</div>`).join('')}`;
fs.writeFileSync(path.join(OUT, 'index.html'), sheet);
console.log(`${WIDTHS.length * ROUTES.length} screenshots in ${OUT}`);
if (errors.length) { console.error('\nproblems:\n' + errors.map((e) => '  ✗ ' + e).join('\n')); process.exit(1); }
console.log('no console errors, no horizontal overflow');

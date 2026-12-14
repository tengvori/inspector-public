// Phase 05 site QA: every built page (EN and MN, redirects excluded) at 320/390/768/1024/1440/1920: horizontal overflow,
// console errors, failed or third-party requests; axe (serious/critical) at 1440; home page weight. Loopback only.
//   node scripts/overnight/qa-site.mjs [out.json]
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

execFileSync('bash', ['-c', 'env -u TENGVORI_LEGAL_DRAFTS node apps/site/build.mjs'], { stdio: 'pipe' });
const SITE = resolve('apps/site/out'); const AXE = readFileSync(resolve('node_modules/axe-core/axe.min.js'), 'utf8');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon' };
const srv = createServer((q, s) => { let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html'; const f = join(SITE, p); if (!f.startsWith(SITE) || !existsSync(f)) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const B = `http://127.0.0.1:${srv.address().port}`;
const pages = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f === 'index.html' && !/http-equiv="refresh"/.test(readFileSync(p, 'utf8'))) pages.push('/' + p.slice(SITE.length + 1).replaceAll('\\', '/').replace(/index\.html$/, '')); } };
walk(SITE); pages.sort();
const widths = [320, 390, 768, 1024, 1440, 1920]; const br = await chromium.launch(); const res = [];
for (const url of pages) {
  const ctx = await br.newContext(); const pg = await ctx.newPage(); const errs = []; const ext = []; const failed = [];
  pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 120)); });
  pg.on('request', (r) => { if (!r.url().startsWith(B) && !r.url().startsWith('data:')) ext.push(r.url().slice(0, 100)); });
  pg.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(B)) failed.push(`${r.status()} ${r.url().slice(B.length)}`); });
  const over = [];
  for (const w of widths) { await pg.setViewportSize({ width: w, height: 900 }); await pg.goto(B + url, { waitUntil: 'load' }).catch(() => {}); const o = await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (o > 1) over.push(`${w}:+${o}`); }
  await pg.setViewportSize({ width: 1440, height: 900 });
  await pg.evaluate(AXE); const axe = await pg.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}(${v.nodes.length}) ${v.nodes.slice(0, 3).map((n) => n.target.join('>').slice(-60)).join(' | ')}`));
  const h1 = await pg.evaluate(() => document.querySelectorAll('h1').length);
  res.push({ url, overflow: over, consoleErrors: [...new Set(errs)], thirdParty: [...new Set(ext)], failed: [...new Set(failed)], axe, h1 });
  await ctx.close();
}
// home weight (EN), cold cache
const ctx = await br.newContext(); const pg = await ctx.newPage(); let bytes = 0, reqs = 0;
pg.on('response', async (r) => { reqs++; try { bytes += (await r.body()).length; } catch { /* redirect */ } });
const t0 = Date.now(); await pg.goto(B + '/', { waitUntil: 'networkidle' }); const loadMs = Date.now() - t0; await pg.waitForTimeout(300);
await br.close(); srv.close();
const sum = { pages: res.length, widths, overflow: res.filter((r) => r.overflow.length).map((r) => `${r.url} ${r.overflow.join(' ')}`), consoleErrors: res.filter((r) => r.consoleErrors.length).map((r) => r.url), thirdParty: res.filter((r) => r.thirdParty.length).map((r) => `${r.url}: ${r.thirdParty.join(' ')}`), failed: res.filter((r) => r.failed.length).map((r) => `${r.url}: ${r.failed.join(' ')}`), axe: res.filter((r) => r.axe.length).map((r) => `${r.url}: ${r.axe.join(' ')}`), h1NotOne: res.filter((r) => r.h1 !== 1).map((r) => `${r.url} (${r.h1})`), home: { requests: reqs, bytes, loadMs } };
writeFileSync(process.argv[2] ?? 'docs/overnight/qa-site.json', JSON.stringify({ summary: sum, pages: res }, null, 1));
console.log(JSON.stringify(sum, null, 1).slice(0, 3000));

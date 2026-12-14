// Phase 2.6: the hydrated islands respond: showcase tabs switch, pricing details and comparison open, workbench runs.
import { chromium } from 'playwright'; import { createServer } from 'node:http'; import { readFileSync, existsSync, statSync } from 'node:fs'; import { join, extname } from 'node:path';
const OUT = 'apps/site/out'; const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const srv = createServer((q, s) => { let f = join(OUT, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); if (!existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r)); const base = process.env.BASE || `http://127.0.0.1:${srv.address().port}`;   // BASE=https://tengvori.com checks the live site
const b = await chromium.launch(); const out = []; const ok = (name, v) => { out.push(`${v ? 'ok  ' : 'FAIL'} ${name}`); };
for (const lang of ['', 'mn/']) {
  const p = await b.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto(`${base}/${lang}${process.env.BASE ? "" : "index.html"}`); await p.waitForTimeout(800);
  const tabs = p.locator('#tv-showcase [role=tab]'); ok(`${lang}home: 8 showcase tabs`, (await tabs.count()) === 8);
  for (const n of [2, 3, 4, 7]) { await tabs.nth(n).click(); await p.waitForTimeout(350); ok(`${lang}home: tab ${n + 1} selected`, (await tabs.nth(n).getAttribute('aria-selected')) === 'true'); }
  await tabs.nth(2).click(); await p.waitForTimeout(350);
  const img = p.locator('#sc-panel img'); ok(`${lang}home: access demo shows evidence E10`, /E10\.png$/.test(await img.getAttribute('src') ?? ''));
  const st = await p.request.get(base + (await img.getAttribute('src'))); ok(`${lang}home: evidence image loads`, st.status() === 200);
  await tabs.nth(3).click(); await p.waitForTimeout(350); ok(`${lang}home: business-rule demo labelled concept`, /Concept preview|Үзэл баримтлалын/.test(await p.locator('#sc-panel').innerText()));
  const opt = p.locator('#tv-home [role=option]'); ok(`${lang}home: workbench options present`, (await opt.count()) > 0);
  ok(`${lang}home: no console errors`, errs.length === 0); if (errs.length) console.log(errs);
  await p.goto(`${base}/${lang}pricing/`); await p.waitForTimeout(800);
  const det = p.locator('#tv-pricing button[aria-controls^="pr-det-"]'); ok(`${lang}pricing: 4 details buttons`, (await det.count()) === 4);
  await det.nth(2).click(); await p.waitForTimeout(400); ok(`${lang}pricing: contract details open`, /180/.test(await p.locator('#pr-det-contract').innerText()));
  await p.locator('#tv-pricing button[aria-controls="pr-compare"]').click(); await p.waitForTimeout(500);
  const rows = await p.locator('#pr-compare tbody tr').count(); ok(`${lang}pricing: comparison has 11 rows`, rows === 11);
  const s = await p.locator('#pr-compare').innerText(); ok(`${lang}pricing: comparison shows 500 MB and 1000 MB`, /500 MB/.test(s) && /1000 MB/.test(s));
  await p.locator('#tv-pricing [aria-pressed]').nth(4).click(); await p.waitForTimeout(400); ok(`${lang}pricing: weekly answer recommends Monitoring`, /Fits your answers|Хариултад/.test(await p.locator('#tv-pricing article').nth(3).innerText()));
  ok(`${lang}pricing: no crossed-out features on cards`, (await p.locator('#tv-pricing article .line-through').count()) === 0);
  ok(`${lang}pricing: no console errors`, errs.length === 0); await p.close();
}
console.log(out.join('\n')); await b.close(); srv.close();

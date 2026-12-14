// Opens the gallery from file:// (as the founder will) and checks that every image referenced resolves.
import { chromium } from 'playwright'; import { pathToFileURL } from 'node:url'; import { resolve } from 'node:path';
const H = resolve(process.argv[2]); const br = await chromium.launch(); const out = [];
for (const [page, sel] of [['index.html', null], ['contact.html', null]]) {
  const pg = await br.newPage({ viewport: { width: 1440, height: 900 } }); const bad = [];
  pg.on('requestfailed', (r) => bad.push(r.url()));
  await pg.goto(pathToFileURL(resolve(H, '01_BEFORE_AFTER', page)).href); await pg.waitForTimeout(400);
  for (const v of page === 'index.html' ? ['after', 'before', 'dark'] : ['x']) { if (v !== 'x') { await pg.click(`[data-v="${v}"]`); for (const l of ['en', 'mn']) { await pg.selectOption('#lang', l); for (const w of ['desktop', 'phone']) { await pg.selectOption('#view', w); await pg.evaluate(() => Promise.all([...document.images].map((i) => (i.loading = 'eager', i.decode().catch(() => null))))); } } } }
  const broken = await pg.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.getAttribute('src')));
  out.push(`${page}: broken ${broken.length + bad.length}`); await pg.screenshot({ path: resolve(H, '01_BEFORE_AFTER', page.replace('.html', '-preview.jpg')), type: 'jpeg', quality: 70 }); await pg.close();
}
console.log(out.join('\n')); await br.close();

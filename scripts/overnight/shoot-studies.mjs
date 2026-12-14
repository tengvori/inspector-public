// Screenshots of the three design studies (phase 02) at 1440 and 390, full page and first screen.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const OUT = resolve('docs/overnight/studies/shots'); mkdirSync(OUT, { recursive: true });
const br = await chromium.launch();
for (const s of ['a-editorial', 'b-theatre', 'c-interactive']) for (const [v, w, h] of [['desktop', 1440, 900], ['phone', 390, 844]]) {
  const pg = await br.newPage({ viewport: { width: w, height: h } }); await pg.goto(pathToFileURL(resolve(`docs/overnight/studies/${s}.html`)).href); await pg.waitForTimeout(300);
  await pg.screenshot({ path: `${OUT}/${s}-${v}.jpg`, type: 'jpeg', quality: 75, fullPage: true }); await pg.screenshot({ path: `${OUT}/${s}-${v}-fold.jpg`, type: 'jpeg', quality: 80 });
  const ov = await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1); if (ov) console.log('overflow', s, v); await pg.close();
}
await br.close(); console.log('ok');

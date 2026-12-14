// Captures each step of a prototype's hero sequence by pressing its step buttons (aria-label "<n>. …").
//   node scripts/frames.mjs <outDir> <path> <width> [stepCount]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [out, path, width = '1440', count = '8'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const w = Number(width);
const br = await chromium.launch();
const page = await br.newPage({ viewport: { width: w, height: w < 600 ? 844 : 900 }, deviceScaleFactor: w < 600 ? 2 : 1 });
await page.goto('http://127.0.0.1:4317' + path, { waitUntil: 'networkidle' });
const first = page.locator('button[aria-label^="1."]').first();
await first.scrollIntoViewIfNeeded();
const stageSel = process.env.STAGE ?? '[role="img"]';
await page.evaluate((sel) => { const el = document.querySelector(sel); if (el) scrollTo(0, el.getBoundingClientRect().top + scrollY - 76); }, stageSel);
for (let i = 1; i <= Number(count); i++) {
  await page.locator(`button[aria-label^="${i}."]`).first().click();
  await page.waitForTimeout(1300);
  await page.screenshot({ path: join(out, `${path.replace(/[^a-z]/gi, '') || 'root'}-${w}-step${i}.jpg`), type: 'jpeg', quality: 78 });
}
await br.close();
console.log('frames done');

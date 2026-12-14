// Screenshots of every prototype page for the comparison hub and the review folder.
//   node scripts/capture-all.mjs <outDir> [--hub]   (needs the preview on 127.0.0.1:4317)
// --hub writes the small first-screen set into public/compare/ for the comparison page.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
const hub = process.argv.includes('--hub');
const PAGES = [['home', '/'], ['pricing', '/pricing'], ['dashboard', '/app'], ['first-use', '/app/new'], ['report', '/app/report'], ['home-mn', '/mn/'], ['report-mn', '/mn/app/report']];
const DIRS = ['a', 'b', 'c'];
const SIZES = [['desktop', 1440, 900, 1], ['phone', 390, 844, 2]];
mkdirSync(out, { recursive: true });
const br = await chromium.launch();
const problems = [];
for (const [size, w, h, dpr] of SIZES) {
  const ctx = await br.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: hub ? 1 : dpr });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${page.url()} ${e.message}`));
  for (const d of DIRS) for (const [name, p] of PAGES) {
    if (hub && name.endsWith('-mn')) continue;
    await page.goto(`http://127.0.0.1:4317/${d}/#${p}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(name === 'home' ? 7000 : 1800);
    const file = join(out, `${d}-${name}-${size}${hub ? '' : '-fold'}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: hub ? 70 : 82 });
    if (!hub) {
      for (let y = 0; y < 20000; y += 600) { await page.evaluate((v) => scrollTo(0, v), y); await page.waitForTimeout(90); }
      await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(500);
      await page.screenshot({ path: join(out, `${d}-${name}-${size}-full.jpg`), type: 'jpeg', quality: 78, fullPage: true });
    }
    const ow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (ow > 0) problems.push(`${d}${p} ${w}px overflow +${ow}`);
  }
  await ctx.close();
}
await br.close();
console.log(problems.length ? problems.join('\n') : 'no page errors, no overflow');

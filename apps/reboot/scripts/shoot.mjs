// Screenshots of the prototypes from the local preview (Chromium via playwright from the repo root).
//   node scripts/shoot.mjs <outDir> <url-path,...> [--w=1440,390] [--full] [--wait=ms] [--dark] [--reduced]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [out, list] = process.argv.slice(2);
const opt = Object.fromEntries(process.argv.slice(4).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const widths = String(opt.w ?? '1440,390').split(',').map(Number);
const base = opt.base ?? 'http://127.0.0.1:4317';
mkdirSync(out, { recursive: true });
const br = await chromium.launch();
for (const w of widths) {
  const ctx = await br.newContext({ viewport: { width: w, height: w < 600 ? 844 : 900 }, deviceScaleFactor: w < 600 ? 2 : 1, reducedMotion: opt.reduced ? 'reduce' : 'no-preference', colorScheme: opt.dark ? 'dark' : 'light' });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  for (const p of list.split(',')) {
    await page.goto(base + p, { waitUntil: 'networkidle' });
    await page.waitForTimeout(Number(opt.wait ?? 1200));
    if (opt.scroll) { for (let y = 0; y < 30000; y += 700) { await page.evaluate((v) => scrollTo(0, v), y); await page.waitForTimeout(120); } await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(600); }
    const name = p.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'root';
    const ow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await page.screenshot({ path: join(out, `${name}-${w}.jpg`), type: 'jpeg', quality: 78, fullPage: !!opt.full });
    console.log(`${name}-${w}${ow > 0 ? ` OVERFLOW +${ow}` : ''}${errs.length ? ' ERR ' + errs.splice(0).join(' | ') : ''}`);
  }
  await ctx.close();
}
await br.close();

// Read-only browser check of the live tengvori.com and app.tengvori.com (no sign-in, no form submission).
import { chromium, firefox, webkit } from 'playwright';
const PAGES = ['https://tengvori.com/', 'https://tengvori.com/mn/', 'https://tengvori.com/pricing/', 'https://tengvori.com/mn/pricing/', 'https://tengvori.com/example-report/', 'https://tengvori.com/how-it-works/', 'https://tengvori.com/product/', 'https://tengvori.com/docs/', 'https://tengvori.com/security/', 'https://app.tengvori.com/login', 'https://app.tengvori.com/signup'];
const out = process.argv[2];
for (const [name, type] of [['chromium', chromium], ['firefox', firefox], ['webkit', webkit]]) {
  const br = await type.launch();
  for (const w of [390, 1440]) {
    const ctx = await br.newContext({ viewport: { width: w, height: w < 600 ? 844 : 900 } }); const pg = await ctx.newPage();
    for (const u of PAGES) {
      const errs = []; const on = (e) => errs.push(String(e.message ?? e).slice(0, 120)); const con = (m) => m.type() === 'error' && errs.push(m.text().slice(0, 120));
      pg.on('pageerror', on); pg.on('console', con);
      const r = await pg.goto(u, { waitUntil: 'load' }); await pg.waitForTimeout(1500);
      const info = await pg.evaluate(() => ({ ow: document.documentElement.scrollWidth - 1 > innerWidth ? document.documentElement.scrollWidth : 0, live: [...document.querySelectorAll('.b-island')].map((e) => e.dataset.live ? 1 : 0).join('') }));
      let interact = '';
      if (/tengvori\.com\/(mn\/)?$/.test(u)) {
        const host = pg.locator('#tv-home');
        await host.locator('[role=option]').nth(1).click(); await pg.waitForTimeout(2000);
        interact = 'wb:' + (await host.locator('[aria-live=polite]').first().textContent().catch(() => '?'))?.trim().slice(0, 20);
      }
      if (out && name === 'chromium') await pg.screenshot({ path: `${out}/${u.replace(/https:\/\/|\W+/g, '_')}-${w}.jpg`, type: 'jpeg', quality: 70 });
      console.log(name, w, r.status(), u.replace('https://', ''), info.ow ? 'OVERFLOW ' + info.ow : '', info.live ? 'islands ' + info.live : '', interact, errs.length ? 'ERR ' + errs.join(' | ') : '');
      pg.off('pageerror', on); pg.off('console', con);
    }
    await ctx.close();
  }
  await br.close();
}

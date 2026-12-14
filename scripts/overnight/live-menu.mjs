// Live check: open the Product menu by hover and move the pointer slowly down into the panel; it must stay open.
import { chromium, firefox, webkit } from 'playwright';
for (const [n, t] of [['chromium', chromium], ['firefox', firefox], ['webkit', webkit]]) {
  const b = await t.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('https://tengvori.com/developers/', { waitUntil: 'load' });
  const btn = p.locator('[data-menu-button]').first(); const r = await btn.boundingBox();
  await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await p.waitForTimeout(300);
  for (let y = r.y + r.height / 2; y < r.y + 140; y += 6) { await p.mouse.move(r.x + 40, y); await p.waitForTimeout(20); }
  await p.waitForTimeout(400);
  const open = await p.locator('[data-menu-panel]').first().isVisible();
  const link = p.locator('[data-menu-panel] a').first(); const href = await link.getAttribute('href'); await link.click(); await p.waitForLoadState('load');
  console.log(n, 'menu stays open:', open, '· click went to', new URL(p.url()).pathname, '(expected', href + ')');
  await b.close();
}

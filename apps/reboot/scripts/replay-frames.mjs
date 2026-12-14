// Frames of the workbench replay (prototype B on the local preview) at chosen moments.
import { chromium } from 'playwright';
const [out, path = '/b/', w = '1440'] = process.argv.slice(2);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: Number(w), height: 900 } });
await p.goto('http://127.0.0.1:4317' + path, { waitUntil: 'networkidle' });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const sh = (n) => p.locator('[role=region]').first().screenshot({ path: `${out}-${n}.jpg`, type: 'jpeg', quality: 75 });
for (const [opt, ver, times] of [[0, 'v1', [900, 2000, 3000, 4300, 5400, 6600]], [0, 'v2', [6600]], [4, 'v1', [4200]], [3, 'v1', [2600]]]) {
  if (ver === 'v2') await p.getByRole('button', { name: /v2 · after/ }).click(); else if (await p.getByRole('button', { name: /v1 · as/ }).getAttribute('aria-pressed') !== 'true') await p.getByRole('button', { name: /v1 · as/ }).click();
  await p.getByRole('option').nth(opt).click(); await p.getByRole('button', { name: /Run again/ }).click();
  let last = 0; for (const t of times) { await p.waitForTimeout(t - last); last = t; await sh(`o${opt}${ver}-${t}`); }
}
console.log('errors:', errs.length ? errs : 'none'); await b.close();

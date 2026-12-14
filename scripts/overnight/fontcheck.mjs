import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const b64 = readFileSync('apps/site/src/geist.woff2').toString('base64');
const br = await chromium.launch(); const pg = await br.newPage();
await pg.setContent(`<style>@font-face{font-family:G;src:url(data:font/woff2;base64,${b64}) format('woff2')}</style><span id=a style="font:40px G,monospace">x</span>`);
await pg.evaluate(() => document.fonts.ready);
const r = await pg.evaluate(async () => { await document.fonts.load('40px G'); const c = document.createElement('canvas').getContext('2d'); const w = (f, t) => { c.font = f; return c.measureText(t).width; };
  return [...'ӨөҮүЁёЖжАаБбWw1234567890₮'].map((ch) => [ch, w('40px G, monospace', ch) !== w('40px monospace', ch) || w('40px G, serif', ch) === w('40px G, monospace', ch)]); });
console.log(r.map(([c, ok]) => `${c}${ok ? '✓' : '✗'}`).join(' ')); await br.close();

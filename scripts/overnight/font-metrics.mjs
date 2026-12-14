// Geist vs local fallback metrics (for a metric-matched fallback @font-face that keeps text from moving on font swap).
import { chromium } from 'playwright'; import { readFileSync } from 'node:fs';
const b = await chromium.launch(); const p = await b.newPage();
const g = readFileSync('apps/site/src/geist.woff2').toString('base64');
await p.setContent(`<style>@font-face{font-family:G;src:url(data:font/woff2;base64,${g}) format('woff2');font-weight:100 900}</style><p style="font-family:G">x</p>`);
await p.evaluate(() => document.fonts.ready);
const r = await p.evaluate(async () => {
  await document.fonts.load('400 100px G');
  const c = document.createElement('canvas').getContext('2d'); const s = 'The quick brown fox jumps over the lazy dog 0123456789 Try an inspection before you trust one.';
  const m = (f) => { c.font = f; const t = c.measureText(s); return { w: t.width, a: t.fontBoundingBoxAscent, d: t.fontBoundingBoxDescent }; };
  return { geist: m('400 100px G'), arial: m('400 100px Arial'), helvetica: m('400 100px Helvetica'), system: m('400 100px system-ui') };
});
for (const [k, v] of Object.entries(r)) console.log(k, JSON.stringify(v));
const a = r.arial, gg = r.geist; const adj = gg.w / a.w;
console.log(`size-adjust ${(adj * 100).toFixed(2)}%  ascent-override ${(gg.a / 100 / adj * 100).toFixed(2)}%  descent-override ${(gg.d / 100 / adj * 100).toFixed(2)}%`);
await b.close();

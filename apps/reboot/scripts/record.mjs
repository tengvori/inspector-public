// Browser interaction recordings (WebM) of each direction, desktop and phone, from the local preview.
//   node scripts/record.mjs <outDir>
import { chromium } from 'playwright';
import { mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2]; mkdirSync(out, { recursive: true });
const B = 'http://127.0.0.1:4317';
const wait = (p, ms) => p.waitForTimeout(ms);
async function glide(p, to, step = 9, every = 16) { // smooth wheel-like scroll so the recording shows scroll-linked motion
  const from = await p.evaluate(() => scrollY); const dir = Math.sign(to - from);
  for (let y = from; dir > 0 ? y < to : y > to; y += dir * step) { await p.evaluate((v) => scrollTo(0, v), y); await wait(p, every); }
}
async function scrollToSel(p, sel, offset = 80) { const y = await p.evaluate(([s, o]) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().top + scrollY - o : scrollY; }, [sel, offset]); await glide(p, y, 14); }

const SCRIPTS = {
  'a-desktop': async (p) => {
    await p.goto(B + '/a/', { waitUntil: 'load' }); await wait(p, 300); await scrollToSel(p, '[role=img]', 140); await wait(p, 13500);
    await p.locator('button[aria-label^="8."]').click(); await wait(p, 800);
    const s = p.locator('[role=slider]').first(); await s.focus(); for (let i = 0; i < 6; i++) { await p.keyboard.press('ArrowLeft'); await wait(p, 90); } for (let i = 0; i < 12; i++) { await p.keyboard.press('ArrowRight'); await wait(p, 90); }
    await scrollToSel(p, '#trace', 60); await glide(p, await p.evaluate(() => document.querySelector('#retest').getBoundingClientRect().top + scrollY - 200), 6, 16);
    await scrollToSel(p, '#retest', 70); await wait(p, 500);
    await p.getByRole('button', { name: /Retest · v2/ }).click(); await wait(p, 1600); await p.getByRole('button', { name: /Group by verdict/ }).click(); await wait(p, 1600); await p.getByRole('button', { name: /Version 1/ }).click(); await wait(p, 1500);
    await p.goto(B + '/a/#/app', { waitUntil: 'load' }); await wait(p, 7000);
    await p.goto(B + '/a/#/app/report', { waitUntil: 'load' }); await wait(p, 900);
    for (const n of ['Failed', 'Not checked', 'All']) { await p.getByRole('tab', { name: new RegExp('^' + n) }).click(); await wait(p, 700); }
    await p.getByRole('button', { name: /Patient cannot open pages meant for other roles/ }).first().click(); await wait(p, 700);
    await p.locator('main button:has(img)').first().click(); await wait(p, 1600); await p.keyboard.press('Escape'); await wait(p, 700);
    await p.getByRole('button', { name: /v2 · retest/ }).click(); await wait(p, 1500);
  },
  'a-phone': async (p) => {
    await p.goto(B + '/a/', { waitUntil: 'load' }); await wait(p, 400); await scrollToSel(p, '[role=img]', 70); await wait(p, 12500);
    await glide(p, 0, 30); await p.getByRole('button', { name: 'Open menu' }).click(); await wait(p, 1100); await p.getByRole('button', { name: 'Close menu' }).click(); await wait(p, 600);
    await p.goto(B + '/a/#/app/report', { waitUntil: 'load' }); await wait(p, 800);
    await p.getByRole('button', { name: /Patient cannot open pages meant for other roles/ }).first().click(); await wait(p, 1200); await glide(p, 500, 12); await wait(p, 600);
    await p.locator('.fixed button:has-text("→")').first().click(); await wait(p, 900); await p.getByRole('button', { name: /All requirements/ }).click(); await wait(p, 900);
  },
  'b-desktop': async (p) => {
    await p.goto(B + '/b/', { waitUntil: 'load' }); await wait(p, 2300);
    for (const i of [1, 2, 3, 4, 5, 0]) { await p.getByRole('option').nth(i).click(); await wait(p, 2100); }
    await p.getByRole('button', { name: /v2 · after the fix/ }).click(); await wait(p, 2200);
    await p.getByRole('button', { name: 'Open evidence' }).click(); await wait(p, 1800); await p.keyboard.press('Escape'); await wait(p, 600);
    await p.keyboard.press('Control+k'); await wait(p, 700); await p.keyboard.type('fail', { delay: 120 }); await wait(p, 900); await p.keyboard.press('Escape'); await wait(p, 400);
    await scrollToSel(p, '#ask', 90); await wait(p, 500);
    for (const n of [/critical requirements failed/, /did the fix change/, /still fails after/]) { await p.getByRole('button', { name: n }).click(); await wait(p, 1100); }
    await glide(p, await p.evaluate(() => scrollY + 1100), 10); await wait(p, 600);
    await p.getByRole('button', { name: /Toggle theme|Use dark theme/ }).first().click(); await wait(p, 1400); await p.getByRole('button', { name: /Use light theme/ }).first().click(); await wait(p, 600);
    await p.goto(B + '/b/#/pricing', { waitUntil: 'load' }); await wait(p, 700);
    await p.getByRole('button', { name: /Test accounts for the people/ }).click(); await wait(p, 900); await p.getByRole('button', { name: /Once, before I accept/ }).click(); await wait(p, 1300); await p.getByRole('button', { name: /Every week/ }).click(); await wait(p, 1300);
    await p.goto(B + '/b/#/app', { waitUntil: 'load' }); await wait(p, 1500); await p.getByRole('button', { name: /need a person/ }).click(); await wait(p, 1200);
    await p.goto(B + '/b/#/app/report', { waitUntil: 'load' }); await wait(p, 900);
    for (const n of ['Evidence', 'Steps', 'Retest', 'Overview']) { await p.getByRole('tab', { name: new RegExp('^' + n) }).click(); await wait(p, 900); }
  },
  'b-phone': async (p) => {
    await p.goto(B + '/b/', { waitUntil: 'load' }); await wait(p, 900); await scrollToSel(p, '[role=region]', 80); await wait(p, 1800);
    for (const i of [1, 3]) { await p.getByRole('option').nth(i).click(); await wait(p, 2200); }
    await p.getByRole('button', { name: /See the fix/ }).click(); await wait(p, 2000);
    await p.getByRole('option').nth(0).click(); await wait(p, 2000); await p.getByRole('button', { name: 'Open evidence' }).click(); await wait(p, 1600);
    await p.getByRole('button', { name: 'Close' }).click(); await wait(p, 700);
    await p.goto(B + '/b/#/app/report', { waitUntil: 'load' }); await wait(p, 800); await p.getByRole('button', { name: /Patient cannot open pages meant for other roles/ }).first().click(); await wait(p, 1300);
    await p.getByRole('tab', { name: /^Evidence/ }).click(); await wait(p, 1500); await p.getByRole('button', { name: /^Next ›/ }).click(); await wait(p, 1200);
  },
  'c-desktop': async (p) => {
    await p.goto(B + '/c/', { waitUntil: 'load' }); await wait(p, 4200);
    await p.getByRole('button', { name: /After the fix/ }).first().click(); await wait(p, 2200); await p.getByRole('button', { name: /As delivered/ }).first().click(); await wait(p, 2000);
    await scrollToSel(p, '#questions', 40); await glide(p, await p.evaluate(() => document.querySelector('#dossier').getBoundingClientRect().top + scrollY - 40), 6, 16); await wait(p, 600);
    for (let i = 0; i < 4; i++) { await p.getByRole('button', { name: /^Next →/ }).first().click(); await wait(p, 1300); }
    await glide(p, await p.evaluate(() => scrollY + 1300), 10); await wait(p, 1500);
    await p.goto(B + '/c/#/pricing', { waitUntil: 'load' }); await wait(p, 700); for (const i of [2, 3]) { await p.locator('li > button[aria-expanded]').nth(i).click(); await wait(p, 1100); }
    await p.goto(B + '/c/#/app', { waitUntil: 'load' }); await wait(p, 2200);
    await p.goto(B + '/c/#/app/report', { waitUntil: 'load' }); await wait(p, 1500); await p.locator('main article button:has(img)').first().click(); await wait(p, 1600); await p.keyboard.press('Escape'); await wait(p, 700);
    await p.getByRole('button', { name: /After the fix/ }).click(); await wait(p, 1500);
  },
  'c-phone': async (p) => {
    await p.goto(B + '/c/', { waitUntil: 'load' }); await wait(p, 900); await glide(p, 820, 12); await wait(p, 3500);
    await glide(p, 0, 30); await p.getByRole('button', { name: 'Open index' }).click(); await wait(p, 1300); await p.getByRole('button', { name: 'Close index' }).click(); await wait(p, 900);
    await p.goto(B + '/c/#/app/report', { waitUntil: 'load' }); await wait(p, 900); await p.getByRole('button', { name: /Patient cannot open pages meant for other roles/ }).first().click(); await wait(p, 1500); await glide(p, 900, 12); await wait(p, 900);
  },
};

const br = await chromium.launch();
for (const [name, run] of Object.entries(SCRIPTS)) {
  const phone = name.endsWith('phone');
  const size = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const ctx = await br.newContext({ viewport: size, deviceScaleFactor: 1, recordVideo: { dir: out, size } });
  const page = await ctx.newPage();
  try { await run(page); } catch (e) { console.log(name, 'stopped early:', e.message.split('\n')[0]); }
  const v = page.video(); await ctx.close();
  renameSync(await v.path(), join(out, `${name}.webm`)); console.log('recorded', name);
}
await br.close();

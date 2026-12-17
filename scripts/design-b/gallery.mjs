// Design B before/after gallery (run 4): photographs the B1 screens of the synthetic scenario (scenario.mjs) in every
// combination of desktop/phone × light/dark × English/Mongolian, in each inspection state, plus the interaction states
// (search with no match, mobile detail sheet, overflow menu, evidence lightbox). Screens are taken with reduced motion
// so pictures are stable; normal motion is recorded and measured by motion.mjs.
//   npm run build && node scripts/design-b/gallery.mjs <out dir> [route-filter]
//   BEFORE=1 GALLERY_ROOT=<worktree of the pre-Design-B commit> node scripts/design-b/gallery.mjs <out dir>
// shots.json in <out dir> is cumulative: a filtered run replaces only the entries it re-takes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildScenario } from './scenario.mjs';

const OUT = resolve(process.argv[2] ?? 'design-b-shots'); const only = process.argv[3] ? new RegExp(process.argv[3]) : null;
const BEFORE = !!process.env.BEFORE;
const ROOT = resolve(process.env.GALLERY_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '../..'));
mkdirSync(OUT, { recursive: true });
const s = await buildScenario(ROOT);
const { pid, first, retest, unreachable, verified, running } = s.ids;
const at = (id, tail = '') => `/p/${pid}/i/${id}${tail}`;

// [screen, state, path, interaction?]
const ROUTES = [
  ['report', 'action-required', at(first, '/report')], ['report', 'retest', at(retest, '/report')],
  ['report', 'incomplete', at(unreachable, '/report')], ['report', 'verified', at(verified, '/report')],
  ['inspection', 'completed', at(retest)], ['inspection', 'running', at(running)],
  ['inspection', 'incomplete', at(unreachable)], ['inspection', 'verified', at(verified)],
  ['findings', 'with-history', at(first, '/findings')], ['findings', 'empty', at(verified, '/findings')],
  ['compare', 'retest', at(retest, '/compare')], ['compare', 'verified', at(verified, '/compare')],
  ['export', 'findings', at(first, '/export?inc=findings')],
  // interaction states (the current design only: the old screens have no such controls)
  ...(BEFORE ? [] : [['report', 'search-no-match', at(first, '/report'), 'search'], ['report', 'detail-sheet', at(first, '/report'), 'sheet'],
    ['report', 'more-menu', at(first, '/report'), 'more'], ['report', 'lightbox', at(first, '/report'), 'lightbox']]),
].filter(([n, st]) => !only || only.test(`${n}-${st}`))
  // BEFORE=1: the pre-Design-B report is the printable document
  .map(([n, st, p, x]) => [n, st, BEFORE && n === 'report' ? `${p}/print` : p, x]);

const interact = async (page, how, vw) => {
  if (how === 'search') { await page.fill('[data-filter-input="req"]', 'zzz no such requirement'); }
  if (how === 'sheet') { if (vw !== 'phone') return false; await page.click('[data-list="req"] li:nth-child(2) .rb-item'); await page.waitForTimeout(50); }
  if (how === 'more') { if (vw !== 'phone') return false; await page.click('.rb-hero .rb-more-btn'); }
  if (how === 'lightbox') { const a = page.locator('a[data-lightbox]').first(); if (!(await a.count())) return false; await a.click(); await page.waitForTimeout(80); }
  return true;
};

const browser = await chromium.launch();
const shots = [];
for (const [name, state, path, how] of ROUTES) for (const [vw, w, h] of [['desktop', 1440, 900], ['phone', 390, 844]]) for (const theme of ['light', 'dark']) for (const lang of ['en', 'mn']) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await ctx.addCookies(s.cookies().concat([{ name: 'tl', value: lang, url: s.base }]));
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // the language is the signed-in person's choice: switch it through the app's own link
  await page.goto(`${s.base}/lang?to=${lang}&next=${encodeURIComponent('/')}`, { waitUntil: 'load' }).catch(() => null);
  const r = await page.goto(s.base + path, { waitUntil: 'networkidle' }).catch(() => null);
  if (how && !(await interact(page, how, vw).catch(() => false))) { await ctx.close(); continue; }
  const file = `${name}-${state}-${vw}-${theme}-${lang}.png`;
  await page.screenshot({ path: join(OUT, file), fullPage: vw === 'desktop' && !how });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  shots.push({ screen: name, state, vw, theme, lang, file, path: path.replace(/[\w-]{16}/g, ':id'), status: r?.status() ?? null, interaction: how ?? null, overflowPx: overflow, errors });
  await ctx.close();
}
await browser.close();

const mf = join(OUT, 'shots.json');
const old = existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : { shots: [] };
const keep = (old.shots ?? []).filter((x) => x.screen && !shots.some((y) => y.file === x.file));   // drop entries of the old format too
const all = [...keep, ...shots].sort((a, b) => a.file.localeCompare(b.file));
writeFileSync(mf, JSON.stringify({ at: new Date().toISOString(), kind: BEFORE ? 'before' : 'after', root: BEFORE ? 'pre-Design-B worktree' : 'current tree', states: s.stateOf, shots: all }, null, 1));
console.log(`${shots.length} screenshots taken, ${all.length} in ${mf}; overflow on ${shots.filter((x) => x.overflowPx > 0).length}, page errors on ${shots.filter((x) => x.errors.length).length}`);
await s.close(); process.exit(0);

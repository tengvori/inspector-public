// Design B before/after gallery (run 4): photographs the B1 screens of the synthetic scenario (scenario.mjs) in every
// combination of desktop/phone × light/dark × English/Mongolian, in each inspection state, plus the interaction states
// (search with no match, mobile detail sheet, overflow menu, evidence lightbox). Screens are taken with reduced motion
// so pictures are stable; normal motion is recorded and measured by motion.mjs.
//   npm run build && node scripts/design-b/gallery.mjs <out dir> [route-filter]
//   BEFORE=1 GALLERY_ROOT=<worktree of the pre-Design-B commit> node scripts/design-b/gallery.mjs <out dir>
// Every capture is verified (HTTP 200, no redirect, not a not-found page, the project and the screen's marker on screen);
// a rejected capture is not saved and the run exits 1.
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
const { pid, first, retest, unreachable, verified, running, fresh, planned, handover } = s.ids;
const at = (id, tail = '') => `/p/${pid}/i/${id}${tail}`;

// [screen, state, path, interaction?, text that must be on screen?]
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
  // B2: the inspection set-up journey (a new project, a planned one with requirements, the demo with access) and the
  // developer's hand-over page
  ['wizard', 'software', '/new', null, 'New inspection|Шинэ шалгалт'], ['wizard', 'permission', `/p/${fresh}/permission`, null, 'Clinic booking'],
  ['wizard', 'requirements-empty', `/p/${fresh}/requirements`, null, 'Clinic booking'], ['wizard', 'requirements', `/p/${planned}/requirements`, null, 'Clinic booking'],
  ['wizard', 'access', `/p/${pid}/setup/access`], ['wizard', 'review', `/p/${planned}/review`, null, 'Clinic booking'], ['wizard', 'review-demo', `/p/${pid}/review`],
  ['wizard', 'run', `/p/${planned}/run`, null, 'Clinic booking'],
  ['coverage', 'empty', `/p/${fresh}/coverage`, null, 'Clinic booking'], ['coverage', 'requirements', `/p/${planned}/coverage`, null, 'Clinic booking'],
  ['obligations', 'to-review', `/p/${planned}/obligations`, null, 'Clinic booking'], ['checks', 'none-yet', `/p/${planned}/checks`, null, 'Clinic booking'],
  ['access', 'demo', `/p/${pid}/access`], ['access', 'add', `/p/${pid}/access/add`], ['access', 'signed-in-permission', `/p/${pid}/permission/signed-in`],
  ['access', 'controls', `/p/${pid}/controls`], ['access', 'source', `/p/${pid}/source`],
  ['developer', 'hand-over', `/h/${handover}`, null, 'Clinic booking'],
].filter(([n, st]) => !only || only.test(`${n}-${st}`))
  // BEFORE pictures use the historical routes as they were (f0612b1 served the old report document at /report itself)
  ;

const interact = async (page, how, vw) => {
  if (how === 'search') { await page.fill('[data-filter-input="req"]', 'zzz no such requirement'); }
  if (how === 'sheet') { if (vw !== 'phone') return false; await page.click('[data-list="req"] li:nth-child(2) .rb-item'); await page.waitForTimeout(50); }
  if (how === 'more') { if (vw !== 'phone') return false; await page.click('.rb-hero .rb-more-btn'); }
  if (how === 'lightbox') { const a = page.locator('a[data-lightbox]').first(); if (!(await a.count())) return false; await a.click(); await page.waitForTimeout(80); }
  return true;
};

// what each screen must show (after: Design B markers; before: the historical page's own heading)
const MARK = {
  report: BEFORE ? 'h1, .banner' : '.rb-verdict-h', inspection: BEFORE ? 'h1' : '.rb-hero h1',
  findings: BEFORE ? 'h1' : '.rb-pagehead h1', compare: BEFORE ? 'h1' : '.rb-pagehead h1', export: BEFORE ? 'h1' : '.rb-pagehead h1',
  wizard: BEFORE ? 'h1' : '.wz2 .wz2-why', coverage: BEFORE ? 'h1' : '.cv .rb-pagehead h1', obligations: BEFORE ? 'h1' : '.ob .rb-pagehead h1',
  checks: BEFORE ? 'h1' : '.ck .ck-flow', access: BEFORE ? 'h1' : '.b2-facts', developer: BEFORE ? 'h1' : '.b2-facts',
};
const invalid = [];
const verify = async (page, r, path, name, expect = 'Example Dental') => {
  if (!r) return 'no response';
  if (r.status() !== 200) return `HTTP ${r.status()}`;
  const at = new URL(page.url()); if (at.pathname + at.search !== path) return `redirected to ${at.pathname}`;
  const t = await page.evaluate(() => ({ h1: document.querySelector('h1')?.textContent?.trim() ?? '', title: document.title, body: document.body.innerText }));
  if (/not found|олдсонгүй|ийм хуудас байхгүй|sign in to|нэвтрэх$/i.test(`${t.h1} ${t.title}`)) return `wrong page: "${t.h1 || t.title}"`;
  if (!new RegExp(expect, 'i').test(t.body)) return `expected text not on screen (${expect})`;
  if (!(await page.locator(MARK[name]).count())) return `marker ${MARK[name]} missing`;
  return null;
};
const browser = await chromium.launch();
const shots = [];
for (const [name, state, path, how, expect] of ROUTES) for (const [vw, w, h] of [['desktop', 1440, 900], ['phone', 390, 844]]) for (const theme of ['light', 'dark']) for (const lang of ['en', 'mn']) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await ctx.addCookies(s.cookies().concat([{ name: 'tl', value: lang, url: s.base }]));
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // the language is the signed-in person's choice: switch it through the app's own link
  await page.goto(`${s.base}/lang?to=${lang}&next=${encodeURIComponent('/')}`, { waitUntil: 'load' }).catch(() => null);
  const r = await page.goto(s.base + path, { waitUntil: 'networkidle' }).catch(() => null);
  // a picture is accepted only when it shows the intended screen: HTTP 200, no redirect (sign-in), not a "not found"
  // page, the synthetic project on screen and the screen's own marker
  const problem = await verify(page, r, path, name, expect ?? undefined);
  if (problem) { invalid.push(`${name}-${state}-${vw}-${theme}-${lang}: ${problem}`); await ctx.close(); continue; }
  if (how && !(await interact(page, how, vw).catch(() => false))) { await ctx.close(); continue; }
  const file = `${name}-${state}-${vw}-${theme}-${lang}.png`;
  await page.screenshot({ path: join(OUT, file), fullPage: vw === 'desktop' && !how });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  shots.push({ screen: name, state, vw, theme, lang, file, path: path.replace(/\/h\/[\w-]{43}/, '/h/:token').replace(/[\w-]{16}/g, ':id'), status: r?.status() ?? null, interaction: how ?? null, overflowPx: overflow, errors });
  await ctx.close();
}
await browser.close();

const mf = join(OUT, 'shots.json');
const old = existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : { shots: [] };
const keep = (old.shots ?? []).filter((x) => x.screen && !shots.some((y) => y.file === x.file));   // drop entries of the old format too
const all = [...keep, ...shots].sort((a, b) => a.file.localeCompare(b.file));
writeFileSync(mf, JSON.stringify({ at: new Date().toISOString(), kind: BEFORE ? 'before' : 'after', root: BEFORE ? 'pre-Design-B worktree' : 'current tree', states: s.stateOf, shots: all }, null, 1));
console.log(`${shots.length} screenshots taken, ${all.length} in ${mf}; overflow on ${shots.filter((x) => x.overflowPx > 0).length}, page errors on ${shots.filter((x) => x.errors.length).length}`);
if (invalid.length) console.error(`REJECTED ${invalid.length} capture(s), not saved:\n  ${invalid.join('\n  ')}`);
await s.close(); process.exit(invalid.length ? 1 : 0);

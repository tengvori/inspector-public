// Route manifest for the redesign (phase 01): every app route from source and every built site page, with the
// visual family each belongs to. node scripts/overnight/routes.mjs  (after `node apps/site/build.mjs`)
import { readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const P = 'packages/control/src/';
const rows = [];
for (const f of readdirSync(P).filter((x) => x.endsWith('.ts'))) {
  const s = readFileSync(P + f, 'utf8');
  for (const m of s.matchAll(/method: '(GET|POST)', path: \/(.+?)\/, need: '(\w+)'/g)) rows.push({ method: m[1], path: m[2].replace(/^\^/, '').replace(/\$$/, '').replaceAll('\\/', '/'), need: m[3], file: f });
}
const family = (r) => /^\/admin/.test(r.path) ? 'admin' : /^\/review/.test(r.path) ? 'reviewer' : /^\/h\//.test(r.path) ? 'developer handover' : /^\/(login|signup|forgot|reset|verify|auth|welcome|invite|two-step)/.test(r.path) ? 'auth' : /^\/(account|settings)/.test(r.path) ? 'settings' : /^\/(usage|plan|billing)/.test(r.path) ? 'usage / billing' : /^\/p\//.test(r.path) ? 'project & inspection' : /^\/(new|projects|$)/.test(r.path) || r.path === '/' ? 'workspace' : 'other';
rows.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
const md = ['# App route manifest (generated from source)', '', `${rows.length} routes: ${rows.filter((r) => r.method === 'GET').length} GET, ${rows.filter((r) => r.method === 'POST').length} POST.`,
  'Pre-route handlers in app.ts: /healthz, /static/*, /lang, /billing/polar/webhook, /billing/polar/sandbox-webhook, /github/webhook, /internal/*.',
  'Behaviour contract: every POST keeps its path, method, field names and CSRF token; the redesign changes markup and CSS only.', '',
  '| Method | Path pattern | Access | Visual family | Source |', '|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.method} | \`${r.path.replaceAll('|', '\\|')}\` | ${r.need} | ${family(r)} | ${r.file} |`)];
writeFileSync('docs/overnight/ROUTES_APP.md', md.join('\n') + '\n');

const OUT = 'apps/site/out'; const pages = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f === 'index.html') pages.push('/' + p.slice(OUT.length + 1).replaceAll('\\', '/').replace(/index\.html$/, '')); } };
if (existsSync(OUT)) walk(OUT);
const redirect = (u) => /http-equiv="refresh"/.test(readFileSync(join(OUT, u, 'index.html'), 'utf8'));
const fam = (u) => { const x = u.replace(/^\/mn/, ''); return x === '/' ? 'home' : /^\/product\/$/.test(x) ? 'product index' : /^\/product\//.test(x) ? 'product detail' : /^\/docs\//.test(x) ? 'docs' : /^\/example-report/.test(x) ? 'example report' : /^\/(terms|privacy|refund|acceptable-use|subprocessors|legal)\//.test(x) ? 'legal' : /^\/pricing\//.test(x) ? 'pricing' : /^\/how-it-works\//.test(x) ? 'how it works' : /^\/solutions\//.test(x) ? 'solutions' : /^\/(security|security-model)\//.test(x) ? 'trust' : /^\/(about|contact|changelog|status)\//.test(x) ? 'company' : 'content'; };
pages.sort();
const sm = ['# Site route manifest (generated from the normal build: no drafts)', '', `${pages.length} built pages (${pages.filter(redirect).length} redirect stubs). EN and MN pairs; drafts are excluded by the build itself.`, '',
  '| Path | Kind | Visual family |', '|---|---|---|', ...pages.map((u) => `| ${u} | ${redirect(u) ? 'redirect' : 'page'} | ${fam(u)} |`)];
writeFileSync('docs/overnight/ROUTES_SITE.md', sm.join('\n') + '\n');
console.log(`app ${rows.length} routes, site ${pages.length} pages (${pages.filter(redirect).length} redirects)`);

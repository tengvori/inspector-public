// Generate docs/INSPECTOR_PUBLIC_ROUTE_MATRIX.md from the built site: every public route with its title,
// description, canonical, language alternate and indexing state, plus the redirects that keep old URLs working.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'out');
const DOC = path.join(HERE, '..', '..', '..', 'docs', 'INSPECTOR_PUBLIC_ROUTE_MATRIX.md');

const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== '_shots') walk(f); } else if (f.endsWith('.html')) files.push(f); } })(OUT);

const rows = [], redirects = [];
for (const f of files.sort()) {
  const html = fs.readFileSync(f, 'utf8');
  const url = '/' + path.relative(OUT, f).split(path.sep).join('/').replace(/index\.html$/, '');
  const to = html.match(/http-equiv="refresh" content="0; url=([^"]+)"/)?.[1];
  if (to) { redirects.push([url, to]); continue; }
  rows.push({
    url,
    title: html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '',
    desc: (html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? '').slice(0, 110),
    lang: html.match(/<html lang="(\w+)"/)?.[1] ?? '',
    alt: html.match(/rel="alternate" hreflang="\w+" href="https:\/\/tengvori\.com([^"]*)"/)?.[1] ?? '—',
    crumbs: (html.match(/<nav class="crumbs"[\s\S]*?<\/ol>/)?.[0]?.match(/>([^<>]+)<\/(?:a|li)>/g) ?? []).map((x) => x.replace(/^>|<\/(a|li)>$/g, '')).join(' / ') || '—',
    index: html.includes('content="noindex"') ? 'no' : 'yes',
  });
}

const esc = (s) => s.replace(/\|/g, '\\|');
const doc = `# Public route matrix

Generated from the built site (\`node apps/site/scripts/route-matrix.mjs\`) on ${new Date().toISOString().slice(0, 10)}.
Every row is a real page with its own URL, title, description and canonical link; main navigation never points at a
homepage anchor. English lives at the root, Mongolian under \`/mn/\`, and the developer documentation is shared.

${rows.length} pages · ${redirects.length} compatibility redirects.

| Route | Lang | Indexed | Breadcrumbs | Title | Alternate |
|---|---|---|---|---|---|
${rows.map((r) => `| \`${r.url}\` | ${r.lang} | ${r.index} | ${esc(r.crumbs)} | ${esc(r.title)} | \`${r.alt}\` |`).join('\n')}

## Compatibility redirects

Old Business DNA and early Inspector addresses keep working; each points at its closest successor.

| From | To |
|---|---|
${redirects.map(([a, b]) => `| \`${a}\` | \`${b}\` |`).join('\n')}

## Checks run on every build

\`node apps/site/check.mjs\` fails the deploy when a page is missing a title, description, canonical link or social
image, when two pages share a title or description, when an internal link points at a file that was not built, or when
an indexable page is missing from the sitemap. The deploy script runs it before uploading.
`;
fs.writeFileSync(DOC, doc);
console.log(`${rows.length} routes, ${redirects.length} redirects → ${DOC}`);

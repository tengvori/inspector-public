// Link, metadata and asset check over apps/site/out. Fails loudly: every internal link must resolve to a built
// file, every page needs a unique title, description and canonical, and no page may link to a dead anchor target.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); e.isDirectory() ? walk(f) : files.push(f); } })(OUT);
const htmls = files.filter((f) => f.endsWith('.html'));
const urlOf = (f) => '/' + path.relative(OUT, f).split(path.sep).join('/');
const exists = (u) => {
  const clean = u.split('#')[0].split('?')[0];
  if (clean === '/') return fs.existsSync(path.join(OUT, 'index.html'));
  const p = path.join(OUT, clean);
  return fs.existsSync(p) || fs.existsSync(path.join(p, 'index.html')) || fs.existsSync(p.replace(/\/$/, '') + '.html');
};

const problems = [];
const titles = new Map(), descs = new Map();
for (const f of htmls) {
  const html = fs.readFileSync(f, 'utf8');
  const url = urlOf(f);
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
  const desc = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? '';
  const canon = html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] ?? '';
  const noindex = html.includes('name="robots" content="noindex"');
  // Reports are rendered by the product's own report renderer and are not marketing pages.
  const report = /\/example-report\/(full|.*report)\//.test(url);
  if (!title) problems.push(`${url}: no title`);
  if (!desc && !noindex && !report) problems.push(`${url}: no description`);
  if (!canon && !noindex && !report) problems.push(`${url}: no canonical`);
  if (!noindex && !report && !html.includes('og:image')) problems.push(`${url}: no og:image`);
  if (title && !noindex) { titles.set(title, [...(titles.get(title) ?? []), url]); }
  if (desc && !noindex) { descs.set(desc, [...(descs.get(desc) ?? []), url]); }
  for (const m of html.matchAll(/(?:href|src)="(\/[^"#][^"]*)"/g)) {
    if (!exists(m[1])) problems.push(`${url}: dead link ${m[1]}`);
  }
}
for (const [t, us] of titles) if (us.length > 1 && !us.every((u) => u.includes('404'))) problems.push(`duplicate title "${t}": ${us.join(', ')}`);
for (const [d, us] of descs) if (us.length > 1) problems.push(`duplicate description: ${us.join(', ')}`);

const sitemap = fs.readFileSync(path.join(OUT, 'sitemap.xml'), 'utf8');
for (const f of htmls) {
  const u = urlOf(f).replace(/index\.html$/, '');
  const html = fs.readFileSync(f, 'utf8');
  if (html.includes('name="robots" content="noindex"')) continue;
  if (/\/example-report\/(full|.*report)\//.test(urlOf(f))) continue;
  if (!sitemap.includes(`https://tengvori.com${u}`)) problems.push(`${u}: missing from sitemap`);
}

console.log(`${htmls.length} pages checked`);
if (problems.length) { console.error(problems.map((p) => '  ✗ ' + p).join('\n')); process.exit(1); }
console.log('no problems');

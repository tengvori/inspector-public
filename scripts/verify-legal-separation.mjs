// Phase 2.2 §4: proves that a normal site build (what deploy-site.sh publishes) contains no legal draft, and that the
// published terms date matches the version the app asks people to accept. Builds the site locally only.
//   node scripts/verify-legal-separation.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const OUT = resolve('apps/site/out'); const lines = []; let fails = 0;
const check = (label, ok, detail = '') => { if (!ok) fails++; lines.push(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`); console.log(lines.at(-1)); };
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const env = { ...process.env, TENGVORI_LEGAL_DRAFTS: '1' };   // even with the variable exported in the shell…
execFileSync('bash', ['-c', 'env -u TENGVORI_LEGAL_DRAFTS node apps/site/build.mjs'], { env, stdio: 'pipe' });   // …the deploy command drops it
const html = walk(OUT).filter((f) => f.endsWith('.html'));
check('no /legal/drafts/ in the deployable build', !existsSync(join(OUT, 'legal', 'drafts')));
check('no page carries the draft banner or draft version', !html.some((f) => /not in force|2027-draft-1/.test(readFileSync(f, 'utf8'))), `${html.length} pages scanned`);
check('the sitemap lists no draft', !/legal\/drafts/.test(readFileSync(join(OUT, 'sitemap.xml'), 'utf8')));
check('the Legal Center index lists only documents in force', existsSync(join(OUT, 'legal', 'index.html')) && !/Drafts under review/.test(readFileSync(join(OUT, 'legal', 'index.html'), 'utf8')));
const terms = readFileSync(join(OUT, 'terms', 'index.html'), 'utf8');
const appVersion = /terms: \{[^}]*version: '([\d-]+)'/.exec(readFileSync('packages/control/src/privacy.ts', 'utf8'))?.[1];
const d = appVersion ? new Date(`${appVersion}T00:00:00Z`) : null;
const human = d ? `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })} ${d.getUTCFullYear()}` : '?';
check('the app asks for the terms version that the published page states', !!appVersion && terms.includes(`Last changed ${human}`), `app ${appVersion} ↔ page "Last changed ${human}"`);
const deploy = readFileSync('deploy/deploy-site.sh', 'utf8');
check('deploy-site.sh drops the drafts variable and refuses a build with drafts', /env -u TENGVORI_LEGAL_DRAFTS node/.test(deploy) && /refusing: unpublished legal drafts/.test(deploy));
console.log(fails ? `${fails} FAILED` : 'all checks passed'); process.exitCode = fails ? 1 : 0;

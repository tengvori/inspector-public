// Static source review in the worker sandbox. Reads the repository tree and selected text files through the GitHub
// API with a short-lived, read-only installation token, at the pinned commit. Nothing from the repository is executed,
// installed or built; files are only read as text. Secret-like values are reported by location and kind, never value.
import type { SourceObservation, SourceRepoObservation } from '@tengvori/core';
import { directFetch, type FetchLike } from './proxyfetch.js';

export const SOURCE_LIMITS = { maxFiles: 2000, maxFileBytes: 200_000, maxScanBytes: 5_000_000, maxScanFiles: 300 };
const MANIFESTS: Record<string, string> = { 'package.json': 'npm', 'requirements.txt': 'pip', 'pyproject.toml': 'python', 'composer.json': 'composer', 'Gemfile': 'bundler', 'go.mod': 'go', 'pom.xml': 'maven', 'build.gradle': 'gradle', 'Cargo.toml': 'cargo', 'pubspec.yaml': 'dart' };
const LOCKS = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'poetry.lock', 'Pipfile.lock', 'composer.lock', 'Gemfile.lock', 'go.sum', 'Cargo.lock', 'pubspec.lock', 'gradle.lockfile']);
const TEST = /(^|\/)(test|tests|__tests__|spec|specs|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py|rb)$|(^|\/)test_[^/]+\.py$|Test\.java$/i;
const CONFIGISH = /(\.(env|ya?ml|json|ini|properties|cfg|conf|toml|xml|php|py|rb|js|ts)$|(^|\/)\.env[^/]*$)/i;
/** Patterns with few false positives; generic assignments only in configuration-like files, placeholders excluded. */
const SECRETS: [string, RegExp][] = [
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/], ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['Stripe live key', /\bsk_live_[0-9a-zA-Z]{16,}\b/], ['Slack token', /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/], ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/], ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/],
];
// key names may carry prefixes such as DB_PASSWORD or stripe.secret: the keyword is matched at the end of the name
const ASSIGN = /(?:^|[^A-Za-z0-9])[A-Za-z0-9_.-]*?(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["']?([^\s"'#,;]{8,})/i;
const PLACEHOLDER = /^(changeme|change_me|example|your[_-]|xxx|<|\$\{|\{\{|process\.env|env\(|getenv|os\.environ|null|none|true|false|password|secret|\*+$)/i;

interface Ctx { apiBase: string; token: string; fetch?: FetchLike }
async function gh(c: Ctx, path: string): Promise<unknown> {
  const r = await (c.fetch ?? directFetch)(`${c.apiBase}${path}`, { headers: { authorization: `Bearer ${c.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'tengvori-inspector' }, timeoutMs: 20_000 });
  if (!r.ok) throw new Error(`GitHub answered HTTP ${r.status} for ${path.split('?')[0]}`);
  return r.json();
}

export async function reviewRepo(c: Ctx, owner: string, name: string, sha: string, limits?: { files: number; mb: number }): Promise<SourceRepoObservation> {
  const repo = `${owner}/${name}`;
  const base: SourceRepoObservation = { repo, sha, files: 0, truncated: false, manifests: [], lockfiles: [], testFiles: 0, readme: false, envFiles: [], ciFiles: [], secrets: [], scannedFiles: 0, scannedBytes: 0 };
  if (!/^[\w.-]{1,100}$/.test(owner) || !/^[\w.-]{1,100}$/.test(name) || !/^[0-9a-f]{40}$/.test(sha)) return { ...base, error: 'invalid repository or commit' };
  let tree: { truncated: boolean; tree: { path: string; type: string; size?: number; sha: string }[] };
  try { tree = await gh(c, `/repos/${owner}/${name}/git/trees/${sha}?recursive=1`) as typeof tree; }
  catch (e) { return { ...base, error: (e as Error).message.slice(0, 160) }; }
  // the plan's file count and repository size (phase 1.6), never more than the worker's own safety limit
  const maxFiles = Math.min(SOURCE_LIMITS.maxFiles, limits?.files ?? SOURCE_LIMITS.maxFiles), maxBytes = (limits?.mb ?? Infinity) * 1024 * 1024;
  const all = tree.tree.filter((t) => t.type === 'blob'); const blobs: typeof all = []; let bytes = 0;
  for (const b of all) { if (blobs.length >= maxFiles || bytes + (b.size ?? 0) > maxBytes) break; blobs.push(b); bytes += b.size ?? 0; }
  const o: SourceRepoObservation = { ...base, files: blobs.length, truncated: tree.truncated || blobs.length < all.length,
    ...(blobs.length < all.length ? { limitNote: `${blobs.length} of ${all.length} files reviewed (plan limit: ${maxFiles} files, ${limits?.mb ?? '—'} MB)` } : {}) };
  const file = (p: string) => p.split('/').pop()!;
  for (const b of blobs) {
    const f = file(b.path);
    if (LOCKS.has(f)) o.lockfiles.push(b.path);
    if (TEST.test(b.path)) o.testFiles++;
    if (/^readme(\.|$)/i.test(f) && !b.path.includes('/node_modules/')) o.readme = true;
    if (/^\.env($|\.)/i.test(f) && !/\.(example|sample|template|dist)$/i.test(f)) o.envFiles.push(b.path);
    if (/^\.github\/workflows\/|^\.gitlab-ci\.yml$|^\.circleci\//.test(b.path)) o.ciFiles.push(b.path);
    // structure (phase 1.6): build configuration, an environment template, deployment notes, test suites, shipped mock data
    const st = (o.structure ??= { buildFiles: [], envTemplate: null, deployDocs: null, testDirs: [] });
    if (/^(Dockerfile|docker-compose\.ya?ml|Makefile|tsconfig\.json|vite\.config\.\w+|webpack\.config\.\w+|next\.config\.\w+|build\.gradle|pom\.xml|setup\.py|pyproject\.toml|Procfile)$/.test(f) && !b.path.includes('node_modules/')) st.buildFiles.push(b.path);
    if (/^\.env\.(example|sample|template|dist)$/i.test(f)) st.envTemplate ??= b.path;
    if (/^(DEPLOY|DEPLOYMENT|INSTALL|SETUP)(\.md|\.txt)?$/i.test(f) || /(^|\/)docs?\/.*deploy/i.test(b.path)) st.deployDocs ??= b.path;
    const td = b.path.match(/^(.*?(?:^|\/)(?:test|tests|__tests__|spec|e2e))\//); if (td && !st.testDirs.includes(td[1]!) && st.testDirs.length < 10) st.testDirs.push(td[1]!);
    if (/(^|\/)(mock|mocks|fake|dummy)[-_]?(data|users|db|products|orders)?\.(json|js|ts)$/i.test(b.path) && !TESTISH.test(b.path)) (o.markers ??= []).push({ path: b.path, line: 1, kind: 'mock_data', text: 'mock or fake data file in the delivered code' });
  }
  // read manifests, then configuration-like text files for the secret scan, within byte and count budgets
  const manifests = blobs.filter((b) => MANIFESTS[file(b.path)] && !b.path.includes('node_modules/') && !b.path.includes('vendor/'));
  const scan = blobs.filter((b) => CONFIGISH.test(b.path) && !LOCKS.has(file(b.path)) && !/(^|\/)(node_modules|vendor|dist|build|\.git)\//.test(b.path) && (b.size ?? 0) <= SOURCE_LIMITS.maxFileBytes)
    .sort((a, b) => Number(/\.env|config|settings|secret/i.test(b.path)) - Number(/\.env|config|settings|secret/i.test(a.path)));
  const read = async (b: { path: string; sha: string; size?: number }): Promise<string | null> => {
    if (o.scannedFiles >= SOURCE_LIMITS.maxScanFiles || o.scannedBytes + (b.size ?? 0) > SOURCE_LIMITS.maxScanBytes) return null;
    try {
      const blob = await gh(c, `/repos/${owner}/${name}/git/blobs/${b.sha}`) as { content: string; encoding: string; size: number };
      if (blob.size > SOURCE_LIMITS.maxFileBytes) return null;
      const text = blob.encoding === 'base64' ? Buffer.from(blob.content, 'base64').toString('utf8') : blob.content;
      o.scannedFiles++; o.scannedBytes += blob.size;
      return text.includes('\u0000') ? null : text;
    } catch { return null; }
  };
  for (const m of manifests.slice(0, 30)) {
    const text = await read(m); if (text === null) continue;
    let deps = 0; const scripts: string[] = [];
    if (file(m.path) === 'package.json') { try { const j = JSON.parse(text) as { dependencies?: object; devDependencies?: object; scripts?: Record<string, string> }; deps = Object.keys(j.dependencies ?? {}).length + Object.keys(j.devDependencies ?? {}).length; scripts.push(...['preinstall', 'install', 'postinstall', 'prepare'].filter((s) => j.scripts?.[s])); } catch { /* not JSON */ } }
    else deps = text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length;
    o.manifests.push({ path: m.path, kind: MANIFESTS[file(m.path)]!, dependencies: deps, installScripts: scripts });
    scanText(o, m.path, text);
  }
  for (const b of scan) { if (manifests.includes(b)) continue; const text = await read(b); if (text === null) { if (o.scannedFiles >= SOURCE_LIMITS.maxScanFiles) break; continue; } scanText(o, b.path, text); }
  return o;
}

// delivery-completeness markers in code (phase 1.6); test files and vendored code are not the delivery
const CODE = /\.(js|jsx|ts|tsx|mjs|cjs|py|rb|php|java|go|cs|kt|swift)$/i;
const MARKERS: [NonNullable<SourceRepoObservation['markers']>[number]['kind'], RegExp][] = [
  ['todo', /(?:\/\/|#|\/\*|\*)\s*(TODO|FIXME|XXX|HACK)\b/],
  ['placeholder', /not implemented|NotImplementedError|throw new Error\(\s*['"`](?:todo|not implemented|implement me)|lorem ipsum|coming soon/i],
  ['empty_catch', /catch\s*(?:\([^)]*\))?\s*\{\s*\}|except[^:\n]*:\s*pass\b|catch\s*\([^)]*\)\s*\{\s*\/\/[^\n]*\}/],
  ['hardcoded_value', /\b(?:price|tax|vat|discount|fee|commission|rate|total|amount)\w*\s*[:=]\s*-?\d+(?:\.\d+)?\s*[;,\n]/i],
];
const HARDCODED_SECRET = /\b([A-Za-z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY)[A-Za-z0-9_]*)\s*[:=]\s*['"`]([^'"`\s]{6,})['"`]/i;
const TESTISH = /(^|\/)(test|tests|__tests__|spec|specs|e2e|fixtures?|examples?|docs?)\/|\.(test|spec)\.|_test\./i;
function scanText(o: SourceRepoObservation, path: string, text: string) {
  const config = /\.(env|ya?ml|json|ini|properties|cfg|conf|toml)$|(^|\/)\.env/i.test(path);
  const code = CODE.test(path) && !TESTISH.test(path);
  if (code) text.split('\n').slice(0, 20_000).forEach((line, i) => {
    o.markers ??= [];
    if (o.markers.length >= 200) return;
    for (const [kind, re] of MARKERS) if (re.test(line)) { o.markers.push({ path, line: i + 1, kind, text: line.trim().replace(/(['"`])[^'"`]{12,}\1/g, '$1…$1').slice(0, 120) }); return; }
    const s = line.match(HARDCODED_SECRET);
    if (s && !PLACEHOLDER.test(s[2]!) && o.secrets.length < 50 && !o.secrets.some((x) => x.path === path && x.line === i + 1)) o.secrets.push({ path, line: i + 1, kind: `hard-coded ${s[1]!.toLowerCase()} in code` });
  });
  if (code && /\bfaker\.|from ['"]@faker-js|require\(['"]faker/.test(text)) (o.markers ??= []).push({ path, line: 1, kind: 'mock_data', text: 'generated fake data library used in delivered code' });
  text.split('\n').slice(0, 20_000).forEach((line, i) => {
    if (o.secrets.length >= 50) return;
    for (const [kind, re] of SECRETS) if (re.test(line)) { o.secrets.push({ path, line: i + 1, kind }); return; }
    if (config) { const m = line.match(ASSIGN); if (m && !PLACEHOLDER.test(m[2]!)) o.secrets.push({ path, line: i + 1, kind: `${m[1]!.toLowerCase()} value` }); }
  });
}

export async function reviewSource(c: Ctx, repos: { owner: string; name: string; sha: string }[], deployedCommit?: string, limits?: { files: number; mb: number }): Promise<SourceObservation> {
  const out: SourceRepoObservation[] = [];
  for (const r of repos.slice(0, 5)) out.push(await reviewRepo(c, r.owner, r.name, r.sha, limits));
  return { repos: out, deployed: deployedCommit && /^[0-9a-f]{7,40}$/.test(deployedCommit) ? { state: 'declared', commit: deployedCommit } : { state: 'unverified' } };
}

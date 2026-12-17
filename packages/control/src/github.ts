// Source review access through a dedicated GitHub App with the minimum permissions (Contents: read, Metadata: read).
// The founder creates the app from a manifest (one click on GitHub); its private key is sealed in the vault and never
// leaves the control plane. The repository owner installs it on the repositories they choose; the installation is
// verified against the installing GitHub user and bound to one workspace. The buyer selects repositories, each pinned
// to a commit; installation tokens are minted per job, narrowed to those repository ids and read access, and handed
// only to the job's worker. Permissions are reconciled before every job (no webhook), so revocation takes effect at
// the next job.
import { consentAside, withConsent } from './wizard.js';
import { revoke } from './retention.js';
import { recordLedger, type LedgerCfg } from './ledger.js';
import { createHmac, createSign, timingSafeEqual } from 'node:crypto';
import type { Requirement } from '@tengvori/core';
import { SOURCE_REQUIREMENTS } from '@tengvori/core';
import { type Db, now, setting, setSetting } from './db.js';
import { CSP, HttpError, all, first, html, readBody, redirect, type Reply } from './web.js';
import { atLeast, safeEqual } from './auth.js';
import { button, field, h, page, post, when } from './views.js';
import { audit, projectOf, type Ctx, type Route } from './app.js';
import { isPlatformAdmin, requireAdmin } from './admin.js';
import type { Vault } from './vault.js';

export interface GitHubApp { appId: string; slug: string; privateKey: string; clientId?: string; clientSecret?: string; apiBase?: string; webBase?: string; createdAt?: string; webhookSecret?: string }
export interface Pinned { id?: number; owner: string; name: string; ref: string; sha: string; pinnedAt: string }
const api = (app: GitHubApp) => app.apiBase ?? 'https://api.github.com';
const web = (app: GitHubApp) => app.webBase ?? 'https://github.com';
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** The registered app: a configured credential, or the one created from the manifest and sealed in the database. */
export function githubApp(db: Db, cfg: { github?: GitHubApp; vault?: Vault }): GitHubApp | undefined {
  if (cfg.github) return cfg.github;
  const s = setting(db, 'github_app_sealed'); if (!s || !cfg.vault) return undefined;
  try { return cfg.vault.openJson<GitHubApp>(Buffer.from(s, 'base64')); } catch { return undefined; }
}

/** App JWT (RS256, 9 minutes) used only to mint installation tokens. */
export function appJwt(app: GitHubApp, at = Math.floor(Date.now() / 1000)): string {
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' })), body = b64u(JSON.stringify({ iat: at - 60, exp: at + 540, iss: app.appId }));
  return `${head}.${body}.${createSign('RSA-SHA256').update(`${head}.${body}`).sign(app.privateKey).toString('base64url')}`;
}
async function call<T>(url: string, token: string | null, init: RequestInit = {}): Promise<T> {
  const r = await fetch(url, { ...init, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'tengvori-inspector', ...(init.body ? { 'content-type': 'application/json' } : {}) }, signal: AbortSignal.timeout(20_000), redirect: 'error' });
  if (!r.ok) { const e = new HttpError(502, `GitHub answered HTTP ${r.status}.`) as HttpError & { githubStatus?: number; githubBody?: string }; e.githubStatus = r.status; e.githubBody = (await r.text().catch(() => '')).slice(0, 300); throw e; }
  return r.json() as Promise<T>;
}
/** A read-only token for an installation, narrowed to the given repository ids when given (about one hour). */
export async function installationToken(app: GitHubApp, installationId: string, repositoryIds?: number[]): Promise<string> {
  const r = await call<{ token: string }>(`${api(app)}/app/installations/${encodeURIComponent(installationId)}/access_tokens`, appJwt(app), { method: 'POST', body: JSON.stringify({ ...(repositoryIds?.length ? { repository_ids: repositoryIds } : {}), permissions: { contents: 'read', metadata: 'read' } }) });
  return r.token;
}
interface Repo { id: number; name: string; full_name: string; owner: { login: string }; default_branch: string; private: boolean }
const installationRepos = async (app: GitHubApp, inst: string) => (await call<{ repositories: Repo[] }>(`${api(app)}/installation/repositories?per_page=100`, await installationToken(app, inst))).repositories;

const stateFor = (c: Ctx, pid: string) => `${pid}.${createHmac('sha256', c.user!.csrf).update(`github-install:${pid}`).digest('base64url').slice(0, 32)}`;
type Link = { org_id: string; installation_id: string; repos_json: string; deployed_commit: string | null; deployed_by: string | null; updated_at: string; state?: string; state_reason?: string | null; state_at?: string | null };
const link = (db: Db, pid: string) => db.prepare('SELECT * FROM source_links WHERE project_id = ?').get(pid) as Link | undefined;

// ── connection state (phase 2, D9): from verified events and from reconciliation with GitHub, which is the truth ──
export type LinkState = 'connected' | 'revoked' | 'suspended' | 'unavailable';
const setState = (db: Db, where: { project?: string; installation?: string }, state: LinkState, reason: string | null) =>
  db.prepare(`UPDATE source_links SET state = ?, state_reason = ?, state_at = ? WHERE ${where.project ? 'project_id' : 'installation_id'} = ?`).run(state, reason, now(), where.project ?? where.installation!);
/** Ask GitHub what the installation allows now: revoked (uninstalled or gone), suspended, unavailable (GitHub could not be
 *  reached: our side, nothing is concluded), or connected; pinned repositories the owner no longer grants are dropped. */
export async function reconcileLink(db: Db, app: GitHubApp, pid: string): Promise<LinkState | null> {
  const l = link(db, pid); if (!l) return null;
  try {
    const granted = new Set((await installationRepos(app, l.installation_id)).map((r) => r.full_name));
    const pinned = JSON.parse(l.repos_json) as Pinned[]; const kept = pinned.filter((p) => granted.has(`${p.owner}/${p.name}`));
    if (kept.length !== pinned.length) db.prepare('UPDATE source_links SET repos_json = ? WHERE project_id = ?').run(JSON.stringify(kept), pid);
    setState(db, { project: pid }, 'connected', kept.length !== pinned.length ? `${pinned.length - kept.length} repository(ies) no longer granted by the owner were removed` : null);
    return 'connected';
  } catch (e) {
    const st = (e as { githubStatus?: number }).githubStatus, body = (e as { githubBody?: string }).githubBody ?? '';
    const state: LinkState = st === 404 ? 'revoked' : st === 403 && /suspend/i.test(body) ? 'suspended' : 'unavailable';
    setState(db, { project: pid }, state, state === 'revoked' ? 'the GitHub App was uninstalled or the installation no longer exists' : state === 'suspended' ? 'the owner suspended the GitHub App' : `GitHub could not be reached (${st ?? 'network'})`);
    return state;
  }
}
/** POST /github/webhook, dispatched before routing (raw body for the signature). Disabled without a webhook secret. */
export async function handleGitHubWebhook(db: Db, cfg: { github?: GitHubApp; vault?: unknown }, req: import('node:http').IncomingMessage): Promise<Reply> {
  const app = githubApp(db, cfg as never); if (!app?.webhookSecret) throw new HttpError(404, 'There is no such page.');
  const raw = (await readBody(req, 512 * 1024)).toString('utf8'); const sig = String(req.headers['x-hub-signature-256'] ?? '');
  const want = 'sha256=' + createHmac('sha256', app.webhookSecret).update(raw).digest('hex');
  if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) throw new HttpError(401, 'Bad signature.');
  const delivery = String(req.headers['x-github-delivery'] ?? ''), event = String(req.headers['x-github-event'] ?? '');
  if (!/^[\w-]{8,80}$/.test(delivery)) throw new HttpError(400, 'Missing delivery id.');
  let payload: Parameters<typeof handleGitHubEvent>[4]; try { payload = JSON.parse(raw); } catch { throw new HttpError(400, 'Bad payload.'); }
  // a withdrawal is recorded in the deletion ledger before it is applied, so that a restored database cannot reopen access
  const inst = payload.installation?.id ? String(payload.installation.id) : null;
  if (inst && event === 'installation' && ['deleted', 'suspend'].includes(String(payload.action)) && !db.prepare('SELECT 1 FROM github_events WHERE delivery_id = ?').get(delivery) && (cfg as { dataDir?: string }).dataDir)
    for (const x of db.prepare(`SELECT project_id FROM source_links WHERE installation_id = ? AND state = 'connected'`).all(inst) as { project_id: string }[]) recordLedger(db, cfg as LedgerCfg, 'github', x.project_id, null, 'state');
  const result = await handleGitHubEvent(db, app, delivery, event, payload);
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ result }) };
}
/** A signed GitHub App webhook (phase 2): installation deleted / suspended / unsuspended / permissions, repositories
 *  removed. Each delivery once; removal is applied at once (fail closed), anything that would restore access is verified
 *  with GitHub before it counts, so a late or replayed event cannot reopen access. */
export async function handleGitHubEvent(db: Db, app: GitHubApp, delivery: string, event: string, payload: { action?: string; installation?: { id?: number }; repositories_removed?: { full_name?: string }[] }): Promise<string> {
  const inst = payload.installation?.id ? String(payload.installation.id) : null; const action = String(payload.action ?? '');
  if (db.prepare('SELECT 1 FROM github_events WHERE delivery_id = ?').get(delivery)) return 'duplicate';
  const projects = inst ? (db.prepare('SELECT project_id FROM source_links WHERE installation_id = ?').all(inst) as { project_id: string }[]).map((x) => x.project_id) : [];
  let result = 'ignored';
  if (event === 'installation' && action === 'deleted') { if (inst) setState(db, { installation: inst }, 'revoked', 'the GitHub App was uninstalled (event)'); result = `revoked ${projects.length}`; }
  else if (event === 'installation' && action === 'suspend') { if (inst) setState(db, { installation: inst }, 'suspended', 'the owner suspended the GitHub App (event)'); result = `suspended ${projects.length}`; }
  else if (event === 'installation_repositories' && action === 'removed') {
    const gone = new Set((payload.repositories_removed ?? []).map((r) => r.full_name));
    for (const pid of projects) { const l = link(db, pid)!; const pinned = JSON.parse(l.repos_json) as Pinned[]; const kept = pinned.filter((p) => !gone.has(`${p.owner}/${p.name}`)); db.prepare('UPDATE source_links SET repos_json = ? WHERE project_id = ?').run(JSON.stringify(kept), pid); }
    result = `repositories removed from ${projects.length}`;
  }
  else if ((event === 'installation' && ['unsuspend', 'new_permissions_accepted', 'created'].includes(action)) || event === 'installation_repositories') { for (const pid of projects) await reconcileLink(db, app, pid); result = `reconciled ${projects.length}`; }
  db.prepare('INSERT INTO github_events (delivery_id, event, action, installation_id, received_at, result) VALUES (?, ?, ?, ?, ?, ?)').run(delivery, event, action, inst, now(), result);
  return result;
}

/** The source part of the next plan (repositories pinned to commits), or nothing. */
export function sourcePlanFor(db: Db, pid: string): { source?: { repos: { owner: string; name: string; sha: string }[]; deployedCommit?: string }; requirements: Requirement[] } {
  const l = link(db, pid); if (!l) return { requirements: [] };
  // revoked or suspended: no future reads; the source requirements stay in the plan and show the missing access
  if (l.state === 'revoked' || l.state === 'suspended') return { requirements: SOURCE_REQUIREMENTS };
  const repos = (JSON.parse(l.repos_json) as Pinned[]).map((r) => ({ owner: r.owner, name: r.name, sha: r.sha }));
  if (!repos.length) return { requirements: [] };
  return { source: { repos, ...(l.deployed_commit ? { deployedCommit: l.deployed_commit } : {}) }, requirements: SOURCE_REQUIREMENTS };
}
/** Per-job credential for the worker. Reconciles first: repositories the owner no longer grants are left out. */
export async function jobSourceAccess(db: Db, app: GitHubApp | undefined, pid: string): Promise<{ apiBase: string; token: string } | null> {
  if (!app || !link(db, pid)) return null;
  // checked again at the start of every job: a queued inspection never reads with a permission that was withdrawn
  const st = await reconcileLink(db, app, pid);
  if (st === 'unavailable') throw new Error('GitHub could not be reached; the source review was not run');
  const l = link(db, pid)!; if (st !== 'connected') return null;
  const pinned = JSON.parse(l.repos_json) as Pinned[]; if (!pinned.length) return null;
  const granted = new Map((await installationRepos(app, l.installation_id)).map((r) => [r.full_name, r.id]));
  const ids = pinned.map((p) => granted.get(`${p.owner}/${p.name}`)).filter((x): x is number => typeof x === 'number');
  if (!ids.length) return null;
  return { apiBase: api(app), token: await installationToken(app, l.installation_id, ids) };
}

/** The manifest the founder submits on GitHub to create the app. */
export function appManifest(baseUrl: string) {
  return {
    name: 'Tengvori Inspector', url: 'https://tengvori.com', description: 'Read-only source review for Tengvori software inspections. Reads code at a pinned commit; never writes, builds or runs it.',
    public: true, request_oauth_on_install: true, setup_on_update: true,
    redirect_url: `${baseUrl}/github/manifest-callback`, callback_urls: [`${baseUrl}/github/callback`], setup_url: `${baseUrl}/github/callback`,
    hook_attributes: { url: `${baseUrl}/github/webhook`, active: false },
    default_permissions: { contents: 'read', metadata: 'read' }, default_events: [] as string[],
  };
}
const manifestState = (c: Ctx) => createHmac('sha256', c.user!.csrf).update('github-manifest').digest('base64url').slice(0, 32);

/** With OAuth on install: the installing GitHub user must have access to the installation (prevents binding someone else's installation id). */
async function installerCanUse(app: GitHubApp, code: string, inst: string): Promise<boolean> {
  if (!app.clientId || !app.clientSecret) return false;
  const tok = await fetch(`${web(app)}/login/oauth/access_token`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'tengvori-inspector' }, body: JSON.stringify({ client_id: app.clientId, client_secret: app.clientSecret, code }), signal: AbortSignal.timeout(20_000), redirect: 'error' }).then((r) => r.json() as Promise<{ access_token?: string }>);
  if (!tok.access_token) return false;
  const list = await call<{ installations: { id: number }[] }>(`${api(app)}/user/installations?per_page=100`, tok.access_token);
  return list.installations.some((i) => String(i.id) === inst);
}

export const GITHUB_ROUTES: Route[] = [
  // ── founder: create the app from the manifest ──
  { method: 'GET', path: /^\/admin\/github$/, need: 'user', handler: (c) => {
    requireAdmin(c);
    const app = githubApp(c.db, c.cfg);
    const body = app
      ? `<p><span class="b b-ok">Registered</span> App <strong>${h(app.slug)}</strong> (id ${h(app.appId)})${app.createdAt ? `, created ${when(app.createdAt)}` : ''}. The private key is sealed in the vault.</p><p><a class="btn small ghost" href="${h(web(app))}/apps/${h(app.slug)}">Public app page</a></p>`
      : `<p>Creates the <strong>Tengvori Inspector</strong> GitHub App in the <code>tengvori</code> organisation with read-only permissions (Contents, Metadata), no webhook and user verification on install. After you press <strong>Create GitHub App</strong> on GitHub you return here and the key is stored automatically.</p>
<form method="post" action="https://github.com/organizations/tengvori/settings/apps/new?state=${encodeURIComponent(manifestState(c))}"><input type="hidden" name="manifest" value="${h(JSON.stringify(appManifest(c.cfg.baseUrl)))}"><button class="btn" type="submit">Continue to GitHub</button></form>`;
    const r = html(page('GitHub App', `<h1>GitHub App</h1><section class="card">${body}</section>`, c.nav('admin'), c.msg));
    // this page alone may submit a form to GitHub (the manifest)
    return { ...r, headers: { ...r.headers, 'content-security-policy': CSP.replace("form-action 'self'", "form-action 'self' https://github.com") } };
  } },
  { method: 'GET', path: /^\/github\/manifest-callback$/, need: 'user', handler: async (c) => {
    requireAdmin(c);
    const code = c.url.searchParams.get('code') ?? '', state = c.url.searchParams.get('state') ?? '';
    if (!safeEqual(state, manifestState(c)) || !/^[\w-]{8,100}$/.test(code)) throw new HttpError(400, 'This GitHub link is not valid. Start again from Platform admin.');
    if (!c.cfg.vault) throw new HttpError(503, 'The vault is not configured.');
    const r = await call<{ id: number; slug: string; pem: string; client_id: string; client_secret: string; owner?: { login: string } }>(`https://api.github.com/app-manifests/${code}/conversions`, null, { method: 'POST' });
    const app: GitHubApp = { appId: String(r.id), slug: r.slug, privateKey: r.pem, clientId: r.client_id, clientSecret: r.client_secret, createdAt: now() };
    setSetting(c.db, 'github_app_sealed', c.cfg.vault.sealJson(app).toString('base64'), c.user!.id);
    c.db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (NULL, ?, ?, ?, ?)').run(c.user!.id, 'github.app.created', `${r.slug} ${r.id} ${r.owner?.login ?? ''}`, now());
    return redirect('/admin/github');
  } },

  // ── buyer: connect, choose, pin ──
  { method: 'GET', path: /^\/p\/([\w-]{16})\/source$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!); const can = atLeast(p.role, 'reviewer'); const app = githubApp(c.db, c.cfg);
    const l = link(c.db, p.id); const pinned = l ? JSON.parse(l.repos_json) as Pinned[] : [];
    let body = '';
    if (!app) body = `<p class="notice">${c.l('Source review needs our GitHub App, which is still being registered. It is not available yet.', 'Кодын хяналтад манай GitHub App хэрэгтэй бөгөөд түүнийг бүртгэж байна. Одоогоор боломжгүй.')}</p>`;
    else if (!l) body = `<p>${c.l('The owner of the repository installs the Tengvori GitHub App on the repositories they choose. It can only read code; it cannot change anything.', 'Кодын сангийн эзэмшигч Tengvori GitHub App-ийг сонгосон сангууддаа суулгана. Энэ нь зөвхөн код уншина; юуг ч өөрчилж чадахгүй.')}</p>${can ? `<p><a class="btn" href="${h(web(app))}/apps/${h(app.slug)}/installations/new?state=${encodeURIComponent(stateFor(c, p.id))}">${c.l('Connect GitHub (read-only)', 'GitHub холбох (зөвхөн унших)')}</a></p>` : ''}`;
    else {
      let options = '';
      const st = await reconcileLink(c.db, app, p.id); const cur = link(c.db, p.id)!;
      const banner = st === 'connected' ? (cur.state_reason ? `<p class="notice">${h(cur.state_reason)}</p>` : '') : `<p class="notice">${st === 'revoked' ? c.l('GitHub access was withdrawn: the app was uninstalled or the installation no longer exists. Nothing is read any more; earlier reports stay. Connect again to review code.', 'GitHub-ийн эрх цуцлагдсан: апп устгагдсан эсвэл суулгалт байхгүй болсон. Цаашид юу ч уншихгүй; өмнөх тайлангууд хэвээр. Кодыг шалгах бол дахин холбоно уу.') : st === 'suspended' ? c.l('The repository owner suspended the GitHub App. Nothing is read until it is unsuspended.', 'Кодын сангийн эзэмшигч GitHub App-ийг түр зогсоосон. Сэргээх хүртэл юу ч уншихгүй.') : c.l('GitHub could not be reached just now. This is not a change of your permission; try again later.', 'GitHub-д одоогоор холбогдож чадсангүй. Энэ нь таны зөвшөөрлийн өөрчлөлт биш; дараа дахин оролдоно уу.')}</p>`;
      options += banner;
      // a withdrawn, suspended or unreachable installation is not asked for its repositories and offers no review
      if (st !== 'connected') body = `${banner}${can ? post(`/p/${p.id}/source/disconnect`, c.token, button(c.l('Disconnect GitHub', 'GitHub салгах'), 'btn small ghost'), 'inline') : ''}`;
      else try {
        const list = await installationRepos(app, l.installation_id);
        options += list.slice(0, 50).map((r) => `<label class="check"><input type="checkbox" name="repo" value="${h(r.full_name)}"${pinned.some((x) => `${x.owner}/${x.name}` === r.full_name) ? ' checked' : ''}> <span>${h(r.full_name)} <small class="muted">${r.private ? c.l('private', 'хувийн') : c.l('public', 'нийтийн')} · ${h(r.default_branch)}</small></span></label>`).join('');
      } catch { options += `<p class="notice">${c.l('The installation could not be read. The owner may have removed it.', 'Суулгалтыг уншиж чадсангүй. Эзэмшигч устгасан байж магадгүй.')}</p>`; }
      if (st === 'connected') body = `${pinned.length ? `<div class="list">${pinned.map((r) => `<div class="item"><div><strong>${h(r.owner)}/${h(r.name)}</strong><small>${c.l(`pinned to ${h(r.sha.slice(0, 12))} (${h(r.ref)}) ${when(r.pinnedAt)}`, `${h(r.sha.slice(0, 12))} (${h(r.ref)}) commit-д ${when(r.pinnedAt)}-нд бэхэлсэн`)}</small></div></div>`).join('')}</div>` : ''}
${can ? post(`/p/${p.id}/source/select`, c.token, `<fieldset class="choices"><legend>${c.l('Repositories to review (each is pinned to its latest commit now)', 'Шалгах сангууд (тус бүрийг одоогийн сүүлийн commit-д бэхэлнэ)')}</legend>${options}</fieldset>${button(c.l('Review these repositories', 'Эдгээр санг шалгах'), 'btn small')}`) : ''}
<h3>${c.l('Is this the version that is running?', 'Энэ нь ажиллаж буй хувилбар мөн үү?')}</h3><p class="muted small">${c.l('Code in a repository is not proof of what runs in production. If the developer tells you which commit is deployed, record it here; the report shows it as declared, not verified.', 'Кодын сан дахь код нь production дээр юу ажиллаж байгааг нотлохгүй. Хөгжүүлэгч аль commit ажиллаж байгааг хэлсэн бол энд тэмдэглэнэ; тайланд “мэдэгдсэн, баталгаажаагүй” гэж харагдана.')}</p>
${can ? post(`/p/${p.id}/source/deployed`, c.token, `${field(c.l('Deployed commit (as declared by the developer)', 'Ажиллаж буй commit (хөгжүүлэгчийн мэдэгдсэнээр)'), 'commit', { value: l.deployed_commit ?? '', max: 40, placeholder: 'e.g. 3f2c1ab' })}${button(c.l('Save', 'Хадгалах'), 'btn small ghost')}`) : ''}
${can ? post(`/p/${p.id}/source/disconnect`, c.token, button(c.l('Disconnect GitHub', 'GitHub салгах'), 'btn small ghost'), 'inline') : ''}`;
    }
    return html(page(c.l('Source code', 'Эх код'), withConsent(`<div class="pagehead"><div><p class="eyebrow">${h(p.name)}</p><h1>${c.l('Review the source code.', 'Эх кодыг шалгах.')}</h1><p class="lead">${c.l('Tengvori reads the code at an exact commit and checks for committed secrets, environment files, automated tests, locked dependencies and setup instructions. It never runs, installs or builds the code, and it does not send your code to AI.', 'Tengvori кодыг тодорхой commit дээр уншиж, commit хийгдсэн нууц мэдээлэл, орчны файл, автомат тест, түгжигдсэн хамаарал, суулгах заавар байгаа эсэхийг шалгана. Кодыг хэзээ ч ажиллуулахгүй, суулгахгүй, build хийхгүй, AI руу илгээхгүй.')}</p></div></div>
<section class="card">${body}</section>`, consentAside(c, { title: ['What code access means', 'Кодын хандалт юу гэсэн үг вэ'], allowed: [['Reading the repositories you select, at an exact commit', 'Таны сонгосон кодын санг тодорхой commit дээр унших'], ['Static review: what the code says, compared with your requirements', 'Статик шалгалт: код юу хийж байгааг шаардлагатай тань тулгах']],
  never: [['Writing, pushing or opening pull requests', 'Бичих, push хийх, pull request нээх'], ['Running or building the code', 'Кодыг ажиллуулах, build хийх'], ['Reading repositories you did not select', 'Таны сонгоогүй кодын санг унших']],
  until: ['Until you remove the repository or uninstall the GitHub app.', 'Кодын санг хасах эсвэл GitHub app-ыг устгах хүртэл.'], revoke: ['Remove a repository here, or uninstall the Tengvori app in GitHub settings.', 'Кодын санг энд хасах, эсвэл GitHub тохиргооноос Tengvori app-ыг устгана.'] })), c.nav('home'), c.msg));
  } },
  { method: 'GET', path: /^\/github\/callback$/, need: 'user', handler: async (c) => {
    const app = githubApp(c.db, c.cfg); if (!app) throw new HttpError(404, 'There is no such page.');
    const state = c.url.searchParams.get('state') ?? '', inst = c.url.searchParams.get('installation_id') ?? '', code = c.url.searchParams.get('code') ?? '';
    const pid = state.split('.')[0] ?? '';
    if (!/^[\w-]{16}$/.test(pid) || !safeEqual(state, stateFor(c, pid)) || !/^\d{1,20}$/.test(inst)) throw new HttpError(400, 'This GitHub link is not valid. Start again from the project.');
    const p = projectOf(c, pid); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    // the installing GitHub user must be able to use this installation
    if (!code || !(await installerCanUse(app, code, inst).catch(() => false))) throw new HttpError(403, 'GitHub did not confirm that you can use this installation. Install the app again from the project.');
    const other = c.db.prepare('SELECT org_id FROM source_links WHERE installation_id = ? AND org_id <> ? LIMIT 1').get(inst, p.org_id);
    if (other) throw new HttpError(409, 'This GitHub installation is already connected to another workspace.');
    c.db.prepare(`INSERT INTO source_links (project_id, org_id, installation_id, connected_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET installation_id = excluded.installation_id, repos_json = '[]', connected_by = excluded.connected_by, updated_at = excluded.updated_at`).run(p.id, p.org_id, inst, c.user!.id, now());
    audit(c, p.org_id, 'source.connected', inst);
    return redirect(`/p/${p.id}/source`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/source\/select$/, need: 'user', handler: async (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const app = githubApp(c.db, c.cfg); const l = link(c.db, p.id); if (!app || !l) throw new HttpError(400, 'Connect GitHub first.');
    const allowed = new Map((await installationRepos(app, l.installation_id)).map((r) => [r.full_name, r]));
    const tok = await installationToken(app, l.installation_id);
    const pinned: Pinned[] = [];
    for (const full of all(c.form, 'repo').slice(0, 5)) {
      const r = allowed.get(full); if (!r) continue;   // only repositories the owner granted
      const head = await call<{ sha: string }>(`${api(app)}/repos/${r.owner.login}/${r.name}/commits/${encodeURIComponent(r.default_branch)}`, tok);
      if (/^[0-9a-f]{40}$/.test(head.sha)) pinned.push({ id: r.id, owner: r.owner.login, name: r.name, ref: r.default_branch, sha: head.sha, pinnedAt: now() });
    }
    c.db.prepare('UPDATE source_links SET repos_json = ?, updated_at = ? WHERE project_id = ?').run(JSON.stringify(pinned), now(), p.id);
    audit(c, p.org_id, 'source.pinned', pinned.map((x) => `${x.owner}/${x.name}@${x.sha.slice(0, 12)}`).join(' ').slice(0, 280));
    return redirect(`/p/${p.id}/source`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/source\/deployed$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    const v = first(c.form, 'commit').trim().toLowerCase();
    if (v && !/^[0-9a-f]{7,40}$/.test(v)) throw new HttpError(400, 'Enter a commit id such as 3f2c1ab.');
    c.db.prepare('UPDATE source_links SET deployed_commit = ?, deployed_by = ?, updated_at = ? WHERE project_id = ?').run(v || null, v ? c.user!.id : null, now(), p.id);
    return redirect(`/p/${p.id}/source`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/source\/disconnect$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Not allowed.');
    revoke(c.db, c.cfg, 'github', p.id, c.user!.id);
    audit(c, p.org_id, 'source.disconnected', ''); return redirect(`/p/${p.id}/source`);
  } },
];

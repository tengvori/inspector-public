// Tengvori Inspector control plane: accounts, projects, scope grants, approved plans, durable jobs, reports.
// Every protected request checks the session, workspace membership and role; every state change needs CSRF + origin.
// Screens are in English or Mongolian (c.l(en, mn)); text the buyer wrote is shown as written.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { REPORT_CSS, renderReportApp, reportRingHtml, type ReportNote, developerActions, digest, isRestrictedAddress, originOf, passiveGrant, renderReportHtml, summaryCounts, correctionText, websiteCheckPlan, type ReportModel, type Requirement, type RoleAccess, type ScopeGrant, type ApiCheck, type ApiExpectation, type InspectionPlan, validatePlan, DECISION, minutesPerInspection } from '@tengvori/core';
type SourcePlan = { repos: { owner: string; name: string; sha: string }[]; deployedCommit?: string };
import { type Db, newId, now, tx, event, executionPaused, targetApproval } from './db.js';
import { createSession, createUser, endSession, hashPassword, issueEmailToken, consumeEmailToken, loadSession, LIMITS, noteFailure, passwordProblem, recentFailures, safeEqual, verifyPassword, dummyHash, atLeast, type Role, type SessionUser } from './auth.js';
import { HttpError, cookie, download, first, html, parseCookies, parseForm, redirect, send, type Form, type Reply } from './web.js';
import { deliver, type Mailer } from './mail.js';
import { branded } from './mailtpl.js';
import { handleInternal, targetAllowed } from './internal.js';
import { agentBlocked } from './agentjob.js';
import { CHECK_ROUTES, readiness, templateCases } from './checks.js';
import { PRIVACY_ROUTES, TERMS_ALLOWED, TERMS_ROUTES, recordSignup } from './privacy.js';
import { REQUEST_ROUTES } from './requests.js';
import type { AiRuntime } from './aiops.js';
import type { Vault } from './vault.js';
import { DOC_ROUTES, approvedRequirements, planRequirements, projectRequirements } from './documents.js';
import { DEMO_ORIGIN, DEMO_ROUTES } from './demo.js';
import { API_ROUTES, apiPlanFor } from './apiaccess.js';
import { GITHUB_ROUTES, handleGitHubWebhook, sourcePlanFor, type GitHubApp } from './github.js';
import { RETENTION_ROUTES, revoke } from './retention.js';
import { AIPLAN_ROUTES, SAFE_SYNTHETIC, aiPlanCard, approvedCases } from './aiplan.js';
import type { PolarApi } from './billing.js';
import { EVIDENCE_ROUTES } from './evidence.js';
import { FINDING_ROUTES, notesOf } from './findings.js';
import { MONITORING_ROUTES } from './monitoring.js';
import { WORKSPACE_ROUTES } from './workspace.js';
import { BILLING_UI_ROUTES } from './billingui.js';
import { OAUTH_ROUTES, type OAuthConfig } from './oauth.js';
import { authPage } from './authui.js';
import { SETTINGS_ROUTES, beginTwoStep, hasTotp } from './settings.js';
import { RESET_ROUTES } from './reset.js';
import { TEAM_ROUTES } from './team.js';
import { PROJECT_TAB_PATH } from './shell.js';
import { inspectionPreview, costText, costData, termsProblem } from './preview.js';
import { WIZARD_ROUTES, wizardFrame, requirementsExtras, traceTable } from './wizard.js';
import { BILLING_ROUTES, chainRoot, chargeFor, decideCharge, currentPlan, includedRetest, retestStatus, handleWebhook, restoreUnusedCredit, runProduct, shellInfo } from './billing.js';
import { HANDOVER_ROUTES, accessPlan, activeIdentities, authEligible } from './handover.js';
import { ADMIN_ROUTES, isPlatformAdmin, notifyAdminsOfTarget } from './admin.js';
import { REVIEW_ROUTES, applyReview, recordProvenance } from './review.js';
import { CONTROL_ROUTES } from './controlgrants.js';
import { OBLIGATION_ROUTES, obligationCard, planObligations } from './obligationreview.js';
import { badge, button, errorPage, field, h, page, post, when, type Nav } from './views.js';
import { LANG_COOKIE, PURPOSE_TEXT, errorMn, pickLang, type Lang } from './i18n.js';

export interface Config { baseUrl: string; dataDir: string; mailer?: Mailer; oauth?: OAuthConfig; allowLoopbackTargets?: boolean; workerToken?: string; targetPolicy?: 'approved' | 'open'; ai?: AiRuntime | null; aiKeyConfigured?: boolean; vault?: Vault; spoolDir?: string; polarWebhookSecret?: string; github?: GitHubApp; brokerToken?: string; polarApi?: PolarApi }
export interface Ctx { req: IncomingMessage; url: URL; db: Db; cfg: Config; user: SessionUser | null; form: Form; params: string[]; token: string; setCookies: string[]; secure: boolean; msg: string | null; lang: Lang; l(en: string, mn: string): string; nav(here?: string, refresh?: number): Nav }
export type Route = { method: 'GET' | 'POST'; path: RegExp; need: 'public' | 'user'; handler: (c: Ctx) => Reply | Promise<Reply> };

const STATIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'static');
const STATIC: Record<string, string> = { 'app.css': 'text/css; charset=utf-8', 'app.js': 'text/javascript; charset=utf-8', 'logo-light.svg': 'image/svg+xml', 'logo-dark.svg': 'image/svg+xml', 'favicon.svg': 'image/svg+xml', 'geist.woff2': 'font/woff2', 'inter-cyrillic.woff2': 'font/woff2', 'inter-cyrillic-ext.woff2': 'font/woff2', 'inter-latin-ext.woff2': 'font/woff2', 'geist-latin.woff2': 'font/woff2', 'geist-latin-ext.woff2': 'font/woff2', 'geist-cyrillic.woff2': 'font/woff2', 'geist-cyrillic-ext.woff2': 'font/woff2', 'geist-mono-latin.woff2': 'font/woff2', 'palette.js': 'text/javascript; charset=utf-8' };
const MESSAGES: Record<string, [string, string]> = {
  welcome: ['Welcome to Tengvori.', 'Tengvori-д тавтай морил.'], saved: ['Saved.', 'Хадгаллаа.'], invited: ['Invitation sent.', 'Урилга илгээлээ.'], joined: ['You joined the workspace.', 'Та ажлын орчинд нэгдлээ.'], admin_mfa: ['Platform admin needs two-step verification. Turn it on below.', 'Платформын удирдлагад хоёр шаттай баталгаажуулалт заавал. Доороос асаана уу.'], oauth_exists: ['An account with this email already exists. Sign in with your password, then connect the provider in Settings.', 'Энэ имэйлтэй бүртгэл аль хэдийн байна. Нууц үгээрээ нэвтэрч, Тохиргооноос холбоно уу.'], oauth_cancelled: ['Sign-in was cancelled.', 'Нэвтрэлтийг цуцалсан.'], code_wrong: ['That code did not match. Try the current code in your app.', 'Код таарсангүй. Апп дээрх одоогийн кодыг оруулна уу.'], connected: ['Connected.', 'Холбогдлоо.'], disconnected: ['Disconnected.', 'Салгалаа.'], verified: ['Email confirmed. You can start inspections.', 'Имэйл баталгаажлаа. Шалгалт эхлүүлж болно.'],
  monitor_on: ['Monitoring is on.', 'Тогтмол хяналт асаалттай.'], monitor_paused: ['Monitoring paused.', 'Тогтмол хяналт түр зогслоо.'], monitor_off: ['Monitoring turned off.', 'Тогтмол хяналт унтарлаа.'],
  started: ['Inspection started.', 'Шалгалт эхэллээ.'], stopped: ['Stop requested. The inspection ends after the current step.', 'Зогсоох хүсэлт илгээлээ. Шалгалт одоогийн алхмын дараа зогсоно.'],
  granted: ['Permission recorded.', 'Зөвшөөрөл бүртгэгдлээ.'], sent: ['If an account exists for that address, we sent a link.', 'Энэ хаягаар бүртгэл байгаа бол бид холбоос илгээлээ.'],
  reset: ['Password changed. Other sessions were signed out.', 'Нууц үг солигдлоо. Бусад төхөөрөмжөөс гаргалаа.'], approved: ['Requirements approved. They are part of the next inspection.', 'Шаардлагууд батлагдлаа. Дараагийн шалгалтад орно.'],
  deleted: ['Document deleted.', 'Баримтыг устгалаа.'], lang: ['Language changed.', 'Хэл солигдлоо.'],
};
export const COOKIE = (secure: boolean) => (secure ? '__Host-ti' : 'ti');
const PRE = (secure: boolean) => (secure ? '__Host-tipre' : 'tipre');

export function createApp(db: Db, cfg: Config) {
  const secure = cfg.baseUrl.startsWith('https://');
  const origin = new URL(cfg.baseUrl).origin;
  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const setCookies: string[] = [];
    let ctx: Ctx | null = null; let lang: Lang = 'en';
    try {
      const url = new URL(req.url || '/', origin);
      if (url.pathname === '/billing/polar/webhook' && req.method === 'POST') return send(res, await handleWebhook(db, req, cfg.polarWebhookSecret ?? ''), secure);
      if (url.pathname === '/github/webhook' && req.method === 'POST') return send(res, await handleGitHubWebhook(db, cfg, req), secure);
      if (url.pathname === '/billing/polar/sandbox-webhook' && req.method === 'POST') return send(res, await handleWebhook(db, req, cfg.polarApi?.webhookSecret ?? '', cfg.polarApi), secure);
      const internal = await handleInternal(db, cfg, req, url);
      if (internal) return send(res, internal, secure);
      if (url.pathname === '/healthz') return send(res, { status: 200, headers: { 'content-type': 'text/plain' }, body: 'ok' }, secure);
      if (url.pathname.startsWith('/static/')) {
        const name = url.pathname.slice(8);
        if (name === 'report.css') return send(res, { status: 200, headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=3600' }, body: REPORT_CSS }, secure);
        if (!Object.hasOwn(STATIC, name)) throw new HttpError(404, 'No such file.');
        return send(res, { status: 200, headers: { 'content-type': STATIC[name]!, 'cache-control': 'public, max-age=3600' }, body: readFileSync(join(STATIC_DIR, name)) }, secure);
      }
      const method = req.method === 'HEAD' ? 'GET' : req.method;
      if (method !== 'GET' && method !== 'POST') throw new HttpError(405, 'Method not allowed.');
      const cookies = parseCookies(req);
      const user = loadSession(db, cookies[COOKIE(secure)]);
      lang = pickLang(user?.locale, cookies[LANG_COOKIE], req);
      // language switch: a cookie for everyone, and the account setting when signed in
      if (url.pathname === '/lang' && method === 'GET') {
        const to: Lang = url.searchParams.get('to') === 'mn' ? 'mn' : 'en';
        if (user) db.prepare('UPDATE users SET locale = ? WHERE id = ?').run(to, user.id);
        return send(res, redirect(safeNext(url.searchParams.get('next'))), secure, [cookie(LANG_COOKIE, to, { secure, maxAgeSeconds: 365 * 86400 })]);
      }
      let pre = cookies[PRE(secure)] ?? '';
      if (!/^[A-Za-z0-9_-]{43}$/.test(pre)) { pre = randomBytes(32).toString('base64url'); setCookies.push(cookie(PRE(secure), pre, { secure })); }
      let form: Form = { fields: Object.create(null), files: Object.create(null) };
      if (method === 'POST') {
        const o = req.headers.origin;
        if (o && o !== origin) throw new HttpError(403, 'This form was sent from another site.');
        form = await parseForm(req);
        if (!safeEqual(first(form, '_csrf'), user ? user.csrf : pre)) throw new HttpError(403, 'The form expired. Reload the page and try again.');
      }
      const mk = url.searchParams.get('m');
      const l = (en: string, mn: string) => (lang === 'mn' ? mn : en);
      ctx = { req, url, db, cfg, user, form, params: [], token: user ? user.csrf : pre, setCookies, secure, lang, l, msg: mk && Object.hasOwn(MESSAGES, mk) ? l(...MESSAGES[mk]!) : null,
        nav: (here, refresh) => { const sh = user ? shellInfo(db, user.id, lang) : undefined; const pm = user ? url.pathname.match(PROJECT_TAB_PATH) : null; const pr = pm ? db.prepare('SELECT p.name FROM projects p JOIN memberships m ON m.org_id = p.org_id AND m.user_id = ? WHERE p.id = ?').get(user!.id, pm[1]!) as { name: string } | undefined : undefined; return { lang, path: url.pathname + url.search, ...(pm && pr ? { project: { id: pm[1]!, name: pr.name, tab: pm[2] ?? 'overview' }, crumb: pr.name } : {}), ...(user ? { user: { name: user.name, email: user.email, verified: user.verified, theme: user.theme, admin: isPlatformAdmin(db, user.id) }, csrf: user.csrf } : {}), ...(sh ? { shell: sh } : {}), ...(here ? { here } : {}), ...(refresh ? { refresh } : {}) }; } };
      for (const r of ROUTES) {
        if (r.method !== method) continue;
        const m = url.pathname.match(r.path); if (!m) continue;
        ctx.params = m.slice(1);
        if (r.need === 'user' && !user) {
          if (method === 'GET') return send(res, redirect('/login?next=' + encodeURIComponent(url.pathname)), secure, setCookies);
          throw new HttpError(401, 'Sign in first.');
        }
        // a Google/GitHub account that has not accepted the terms reaches only the acceptance page, sign-out and deletion
        if (user?.termsRequired && !TERMS_ALLOWED.test(url.pathname)) {
          if (method === 'GET') return send(res, redirect('/welcome/terms?next=' + encodeURIComponent(url.pathname + url.search)), secure, setCookies);
          throw new HttpError(403, l('Accept the terms first.', 'Эхлээд нөхцөлийг зөвшөөрнө үү.'));
        }
        return send(res, await r.handler(ctx), secure, setCookies);
      }
      throw new HttpError(404, 'There is no such page.');
    } catch (e) {
      // a guard that sends the person somewhere (e.g. admin step-up) answers with a redirect instead of an error page
      if (e instanceof HttpError && e.location) { send(res, redirect(e.location), secure, setCookies); return; }
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(new Date().toISOString(), req.method, (req.url ?? '').replace(/\?.*$/, ''), e);
      const text = e instanceof HttpError ? e.message : 'An unexpected error happened. It has been logged.';
      send(res, html(errorPage(status, lang === 'mn' ? errorMn(text) : text, ctx ? ctx.nav() : { lang }), status), secure, setCookies);
    }
  };
}

// ── helpers ──
export const orgOf = (c: Ctx): { orgId: string; role: Role } => {
  const r = c.db.prepare('SELECT org_id, role FROM memberships WHERE user_id = ? ORDER BY (org_id = (SELECT current_org_id FROM users WHERE id = ?)) DESC, created_at LIMIT 1').get(c.user!.id, c.user!.id) as { org_id: string; role: Role } | undefined;
  if (!r) throw new HttpError(403, 'You are not a member of a workspace.');
  return { orgId: r.org_id, role: r.role };
};
interface ProjectRow { id: string; org_id: string; name: string; purpose: string; url: string; origin: string; created_at: string; archived_at?: string | null }
export const projectOf = (c: Ctx, id: string): ProjectRow & { role: Role } => {
  const p = c.db.prepare('SELECT p.*, m.role FROM projects p JOIN memberships m ON m.org_id = p.org_id AND m.user_id = ? WHERE p.id = ?').get(c.user!.id, id) as (ProjectRow & { role: Role }) | undefined;
  if (!p) throw new HttpError(404, 'There is no such project, or you are not a member of its workspace.');
  return p;
};
export const activeGrant = (db: Db, projectId: string): { grant: ScopeGrant; attestation: string } | null => {
  const r = db.prepare('SELECT grant_json, attestation FROM scope_grants WHERE project_id = ? AND revoked_at IS NULL ORDER BY created_at DESC, version DESC LIMIT 1').get(projectId) as { grant_json: string; attestation: string } | undefined;
  if (!r) return null;
  const g = JSON.parse(r.grant_json) as ScopeGrant;
  return Date.parse(g.expiresAt) > Date.now() ? { grant: g, attestation: r.attestation } : null;
};
/** The page budget of the permission follows the current plan (truth audit 2026-12-14: a permission confirmed on the free
 *  plan kept a paid inspection at 10 pages, and signed-in permissions were fixed at 20 pages). Scope, roles, actions and
 *  expiry are unchanged: only the plan's page and time budget is raised, as a new grant version. */
export function fitGrantToPlan(db: Db, p: { id: string; org_id: string; origin: string }, g: { grant: ScopeGrant; attestation: string }, retestOf: string | null = null): { grant: ScopeGrant; attestation: string } {
  if (targetApproval(db, p.origin)?.kind === 'synthetic') return g;
  const prod = runProduct(db, p.org_id, p.id, retestOf);
  const pages = prod.limits.pagesPerInspection, minutes = minutesPerInspection(prod);
  if (g.grant.maxPages >= pages && g.grant.maxMinutes >= minutes) return g;
  const ng: ScopeGrant = { ...g.grant, version: g.grant.version + 1, maxPages: Math.max(g.grant.maxPages, pages), maxMinutes: Math.max(g.grant.maxMinutes, minutes) };
  db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(ng.id, ng.version, p.org_id, p.id, JSON.stringify(ng), g.attestation, now());
  return { grant: ng, attestation: g.attestation };
}
/** Client address: the socket peer, or the last X-Forwarded-For hop when the peer is the local reverse proxy. */
export const clientIp = (req: IncomingMessage) => { const peer = req.socket.remoteAddress ?? ''; const xf = String(req.headers['x-forwarded-for'] ?? '').split(',').pop()!.trim(); return (peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1') && xf ? xf : peer; };
export const safeNext = (n: string | null) => (n && /^\/(?!\/)[\w\-./?=&%]{0,200}$/.test(n) ? n : '/');
const purpose = (c: Ctx, k: string) => PURPOSE_TEXT[k]?.[c.lang] ?? k;

/** Public target check at project creation: http(s), no credentials, not private/loopback (DNS checked too). */
export async function checkTarget(raw: string, allowLoopback: boolean): Promise<{ url: string; origin: string } | string> {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return 'Enter a web address such as https://your-software.com'; }
  const o = originOf(u.href);
  if (!o) return 'Only http:// and https:// addresses without a username or password are supported.';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const loop = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (loop && allowLoopback) return { url: u.href, origin: o };
  if (/(^localhost$|\.local$|\.internal$|\.localhost$)/i.test(host)) return 'Addresses on a private network cannot be checked from the cloud.';
  if (isIP(host)) { if (isRestrictedAddress(host)) return 'Addresses on a private network cannot be checked from the cloud.'; return { url: u.href, origin: o }; }
  try {
    const addrs = await lookup(host, { all: true, verbatim: true });
    if (!addrs.length || addrs.some((a) => isRestrictedAddress(a.address))) return 'This address points to a private network and cannot be checked.';
  } catch { return 'We could not find this address. Check the spelling.'; }
  return { url: u.href, origin: o };
}

// ── routes ──
const ROUTES: Route[] = [
  ...WIZARD_ROUTES,
  // accounts
  { method: 'GET', path: /^\/signup$/, need: 'public', handler: (c) => html(authPage(c, c.l('Create your account', 'Бүртгэл үүсгэх'), c.l('Create your Tengvori account.', 'Tengvori бүртгэл үүсгэх.'), c.l('Check the software you commissioned. No card needed for a website preview.', 'Захиалсан програмаа шалга. Урьдчилсан шалгалтад карт шаардлагагүй.'),
post('/signup', c.token, `${field(c.l('Full name', 'Овог нэр'), 'name', { required: true, auto: 'name', max: 120 })}${field(c.l('Email address', 'Имэйл хаяг'), 'email', { type: 'email', required: true, auto: 'username', max: 254, placeholder: 'you@example.com' })}${field(c.l('Password', 'Нууц үг'), 'password', { type: 'password', required: true, auto: 'new-password', hint: c.l('At least 10 characters.', 'Дор хаяж 10 тэмдэгт.'), max: 200 })}
<label class="check"><input type="checkbox" name="terms" value="1" required> <span>${c.l('I agree to the <a href="https://tengvori.com/privacy/">Privacy notice</a> and will only inspect software I own or am allowed to test.', '<a href="https://tengvori.com/mn/privacy/">Нууцлалын мэдэгдлийг</a> зөвшөөрч, зөвхөн өөрийн эсвэл шалгах зөвшөөрөлтэй програмаа шалгана.')}</span></label>${button(c.l('Create account', 'Бүртгэл үүсгэх'), 'btn btn-dark wide')}`),
`<p class="alt">${c.l('Already have an account?', 'Бүртгэлтэй юу?')} <a href="/login">${c.l('Sign in.', 'Нэвтрэх.')}</a></p>`)) },
  { method: 'POST', path: /^\/signup$/, need: 'public', handler: async (c) => {
    const name = first(c.form, 'name').trim(), email = first(c.form, 'email').trim().toLowerCase(), pw = first(c.form, 'password');
    const ip = clientIp(c.req);
    if (recentFailures(c.db, 'signup:' + ip) >= LIMITS.signupsPerIp) throw new HttpError(429, 'Too many new accounts from this network. Try again later.');
    if (!name || name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || first(c.form, 'terms') !== '1') throw new HttpError(400, 'Fill in every field and accept the terms.');
    const problem = passwordProblem(pw, email); if (problem) throw new HttpError(400, problem);
    if (c.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(400, 'An account with this email already exists. Sign in instead.');
    noteFailure(c.db, 'signup:' + ip);
    const userId = await createUser(c.db, email, name, pw);
    c.db.prepare('UPDATE users SET locale = ? WHERE id = ?').run(c.lang, userId);
    recordSignup(c.db, userId, c.lang, 'checkbox');   // the terms checkbox above is the agreement (phase 2)
    const orgId = newId();
    tx(c.db, () => { c.db.prepare('INSERT INTO orgs (id, name, created_at) VALUES (?, ?, ?)').run(orgId, `${name}'s workspace`.slice(0, 120), now()); c.db.prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(orgId, userId, 'owner', now()); });
    if (c.cfg.mailer) await sendVerify(c, userId, email); else c.db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ?').run(now(), userId);
    const s = createSession(c.db, userId); c.setCookies.push(cookie(COOKIE(c.secure), s.token, { secure: c.secure, maxAgeSeconds: 14 * 86400 }));
    return redirect('/?m=welcome');
  } },
  { method: 'GET', path: /^\/login$/, need: 'public', handler: (c) => { const next = safeNext(c.url.searchParams.get('next')); return html(authPage(c, c.l('Sign in', 'Нэвтрэх'), c.l('Welcome to Tengvori.', 'Tengvori-д тавтай морил.'), c.l('Sign in to your inspection workspace.', 'Шалгалтын ажлын орчиндоо нэвтэрнэ үү.'),
post('/login', c.token, `<input type="hidden" name="next" value="${h(next)}">${field(c.l('Email address', 'Имэйл хаяг'), 'email', { type: 'email', required: true, auto: 'username', max: 254, placeholder: 'you@example.com' })}${field(c.l('Password', 'Нууц үг'), 'password', { type: 'password', required: true, auto: 'current-password', max: 200 })}<p class="forgot"><a href="/forgot">${c.l('Forgot your password?', 'Нууц үгээ мартсан уу?')}</a></p>${button(c.l('Sign in', 'Нэвтрэх'), 'btn btn-dark wide')}`),
`<p class="alt">${c.l('New to Tengvori?', 'Шинэ хэрэглэгч үү?')} <a href="/signup">${c.l('Create an account.', 'Бүртгэл үүсгэх.')}</a></p>`, next)); } },
  { method: 'POST', path: /^\/login$/, need: 'public', handler: async (c) => {
    const email = first(c.form, 'email').trim().toLowerCase(), pw = first(c.form, 'password'), ip = clientIp(c.req);
    if (recentFailures(c.db, 'email:' + email) >= LIMITS.perEmail || recentFailures(c.db, 'ip:' + ip) >= LIMITS.perIp) throw new HttpError(429, 'Too many attempts. Wait 15 minutes and try again.');
    const u = c.db.prepare('SELECT id, pw_hash FROM users WHERE email = ?').get(email) as { id: string; pw_hash: string } | undefined;
    const ok = u ? await verifyPassword(pw, u.pw_hash) : (await verifyPassword(pw, await dummyHash()), false);
    if (!u || !ok) { noteFailure(c.db, 'email:' + email); noteFailure(c.db, 'ip:' + ip); throw new HttpError(400, "We couldn't sign you in with those details."); }
    if (c.user) revoke(c.db, c.cfg, 'session', c.user.sessionHash, c.user.id);
    // two-step verification on: the password alone does not sign in; a short single-use challenge waits for the code
    if (hasTotp(c, u.id)) return redirect(beginTwoStep(c, u.id, first(c.form, 'next')));
    const s = createSession(c.db, u.id); c.setCookies.push(cookie(COOKIE(c.secure), s.token, { secure: c.secure, maxAgeSeconds: 14 * 86400 }));
    return redirect(safeNext(first(c.form, 'next')));
  } },
  { method: 'POST', path: /^\/logout$/, need: 'user', handler: (c) => { revoke(c.db, c.cfg, 'session', c.user!.sessionHash, c.user!.id); c.setCookies.push(cookie(COOKIE(c.secure), '', { secure: c.secure, maxAgeSeconds: 0 })); return redirect('/login'); } },
  { method: 'GET', path: /^\/verify$/, need: 'public', handler: (c) => html(page(c.l('Verify your email', 'Имэйлээ баталгаажуулах'), `<div class="auth"><h1>${c.l('Verify your email.', 'Имэйлээ баталгаажуулна уу.')}</h1><p class="lead">${c.l('Confirm this address to start inspections.', 'Шалгалт эхлүүлэхийн тулд энэ хаягийг баталгаажуулна уу.')}</p>${post('/verify', c.token, `<input type="hidden" name="t" value="" data-from-hash>${button(c.l('Confirm email address', 'Имэйл хаягаа баталгаажуулах'))}`)}</div>`, c.nav(), c.msg)) },
  { method: 'POST', path: /^\/verify$/, need: 'public', handler: (c) => {
    const uid = consumeEmailToken(c.db, first(c.form, 't'), 'verify');
    if (!uid) throw new HttpError(400, 'This link is no longer valid. Sign in and request a new one.');
    c.db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ?').run(now(), uid);
    return redirect(c.user ? '/?m=verified' : '/login?m=verified');
  } },
  { method: 'POST', path: /^\/verify\/resend$/, need: 'user', handler: async (c) => { if (!c.user!.verified && c.cfg.mailer) await sendVerify(c, c.user!.id, c.user!.email); return redirect('/?m=sent'); } },
  // settings (profile, security, connected accounts, AI, data) live in settings.ts

  { method: 'POST', path: /^\/account\/ai$/, need: 'user', handler: (c) => {
    const { orgId, role } = orgOf(c); if (!atLeast(role, 'admin')) throw new HttpError(403, 'Not allowed.');
    const on = first(c.form, 'on') === '1';
    if (on) c.db.prepare(`INSERT INTO org_settings (org_id, ai_consent_at, ai_consent_by) VALUES (?, ?, ?) ON CONFLICT(org_id) DO UPDATE SET ai_consent_at = excluded.ai_consent_at, ai_consent_by = excluded.ai_consent_by`).run(orgId, now(), c.user!.id);
    else revoke(c.db, c.cfg, 'ai_consent', orgId, c.user!.id);
    audit(c, orgId, on ? 'ai.consent.given' : 'ai.consent.withdrawn', ''); return redirect('/account');
  } },

  // overview, projects and the other workspace pages live in workspace.ts
  // the first step of the inspection wizard (GET /new) lives in wizard.ts
  { method: 'POST', path: /^\/new$/, need: 'user', handler: async (c) => {
    const { orgId, role } = orgOf(c);
    if (!atLeast(role, 'reviewer')) throw new HttpError(403, 'Viewers cannot add software.');
    const t = await checkTarget(first(c.form, 'url').trim(), !!c.cfg.allowLoopbackTargets);
    if (typeof t === 'string') throw new HttpError(400, t);
    const pur = Object.hasOwn(PURPOSE_TEXT, first(c.form, 'purpose')) ? first(c.form, 'purpose') : 'accept';
    if ((c.db.prepare('SELECT COUNT(*) n FROM projects WHERE org_id = ?').get(orgId) as { n: number }).n >= 20) throw new HttpError(400, 'A workspace can hold 20 projects during early access.');
    const id = newId();
    c.db.prepare('INSERT INTO projects (id, org_id, name, purpose, url, origin, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, orgId, (first(c.form, 'name').trim() || new URL(t.origin).hostname).slice(0, 80), pur, t.url, t.origin, c.user!.id, now());
    audit(c, orgId, 'project.created', t.origin);
    if (!targetAllowed(c.db, c.cfg, t.origin)) await notifyAdminsOfTarget(c, t.origin);
    return redirect(`/p/${id}/permission`);
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    const g = activeGrant(c.db, p.id);
    const jobs = c.db.prepare('SELECT id, state, created_at, finished_at, report_json, retest_of FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 20').all(p.id) as { id: string; state: string; created_at: string; finished_at: string | null; report_json: string | null; retest_of: string | null }[];
    const approved = targetAllowed(c.db, c.cfg, p.origin);
    const step = (n: number, done: boolean, title: string, body: string) => `<li class="${done ? 'done' : ''}"><span class="n">${done ? '✓' : n}</span><div><strong>${title}</strong><p>${body}</p></div></li>`;
    const reqs = approvedRequirements(c.db, c.cfg, p.id).items.length, ids = activeIdentities(c.db, p.id).length;
    const DEC: Record<string, [string, string]> = Object.fromEntries(Object.entries(DECISION).map(([k, v]) => [k, [v.headline.en.replace(' — {n} requirement(s) remain unverified', ''), v.headline.mn.replace(' — {n} шаардлага баталгаажаагүй', '')]]));
    return html(page(p.name, `<div class="pagehead"><div><p class="eyebrow">${h(purpose(c, p.purpose))}</p><h1>${h(p.name)}</h1><p class="muted">${p.origin === DEMO_ORIGIN ? c.l('Built-in synthetic app (fictional, with known problems)', 'Туршилтын зохиомол апп (санаатай алдаатай)') : h(p.origin)}</p></div>${!g ? `<a class="btn" href="/p/${p.id}/permission">${c.l('Confirm permission', 'Зөвшөөрөл баталгаажуулах')}</a>` : approved ? `<a class="btn" href="/p/${p.id}/review">${jobs.length ? c.l('Run again', 'Дахин ажиллуулах') : c.l('Review and start', 'Хянаад эхлүүлэх')}</a>` : ''}</div>
${p.archived_at ? `<p class="notice">${c.l('<strong>Archived.</strong> Reports and evidence are kept; new inspections and monitoring are off until you restore the project.', '<strong>Архивласан.</strong> Тайлан, нотолгоо хадгалагдсан; төслийг сэргээх хүртэл шинэ шалгалт, хяналт хийгдэхгүй.')}</p>` : ''}
${approved ? '' : `<p class="notice">${c.l(`<strong>Waiting for approval.</strong> During early access we approve each website before its first check, so inspections stay safe for everyone. You will get an email when ${h(p.origin)} is approved.`, `<strong>Баталгаажуулалт хүлээж байна.</strong> Шалгалтыг бүх хүнд аюулгүй байлгахын тулд эрт хандалтын үед сайт бүрийг эхний шалгалтаас өмнө баталгаажуулдаг. ${h(p.origin)} баталгаажмагц имэйлээр мэдэгдэнэ.`)}</p>`}
<ol class="steps">${step(1, true, c.l('Software added', 'Програм нэмсэн'), h(p.url))}${step(2, !!g, c.l('Permission confirmed', 'Зөвшөөрөл баталгаажсан'), g ? c.l(`Website check of ${h(p.origin)} until ${when(g.grant.expiresAt)}`, `${h(p.origin)}-ийн вэбсайтын шалгалт, ${when(g.grant.expiresAt)} хүртэл`) : c.l('Confirm you are allowed to check this website.', 'Энэ вэбсайтыг шалгах эрхтэй гэдгээ баталгаажуулна уу.'))}${step(3, jobs.length > 0, c.l('Website check', 'Вэбсайтын шалгалт'), jobs.length ? c.l(`${jobs.length} inspection(s)`, `${jobs.length} шалгалт`) : c.l('Review what will be checked, then start.', 'Юуг шалгахыг хянаад эхлүүлнэ.'))}
${step(4, reqs > 0, c.l('Requirements from your contract (optional)', 'Гэрээний шаардлага (заавал биш)'), reqs ? `${c.l(`${reqs} approved requirement(s)`, `${reqs} батлагдсан шаардлага`)} · <a href="/p/${p.id}/requirements">${c.l('Review or add documents', 'Баримт хянах, нэмэх')}</a>` : c.l(`<a href="/p/${p.id}/requirements">Add your contract or feature list</a> to see which promised features were verified.`, `Амласан боломжуудаас аль нь баталгаажсаныг харахын тулд <a href="/p/${p.id}/requirements">гэрээ эсвэл боломжийн жагсаалтаа нэмнэ үү</a>.`))}
${step(5, ids > 0 && !!g && g.grant.actionClass !== 'passive', c.l('Signed-in features and developer handover (optional)', 'Нэвтэрсэн хэсэг, хөгжүүлэгчээс мэдээлэл авах (заавал биш)'), ids ? `${c.l(`${ids} test account(s)`, `${ids} тест бүртгэл`)} · <a href="/p/${p.id}/access">${c.l('Manage test access', 'Тест хандалт удирдах')}</a>` : c.l(`<a href="/p/${p.id}/access">Ask your developer for test accounts</a> to check what is behind the sign-in.`, `Нэвтэрсний дараах хэсгийг шалгахын тулд <a href="/p/${p.id}/access">хөгжүүлэгчээсээ тест бүртгэл хүснэ үү</a>.`))}
${(() => { const api = c.db.prepare('SELECT 1 FROM api_plans WHERE project_id = ?').get(p.id); return step(6, !!api, c.l('API (optional)', 'API (заавал биш)'), api ? c.l(`API description added · <a href="/p/${p.id}/api">Review</a>`, `API-ийн тодорхойлолт нэмсэн · <a href="/p/${p.id}/api">Хянах</a>`) : c.l(`<a href="/p/${p.id}/api">Add the API description</a> to compare the API with what was documented.`, `API-г баримтжуулсантай нь тулгахын тулд <a href="/p/${p.id}/api">API-ийн тодорхойлолтыг нэмнэ үү</a>.`)); })()}
${(() => { const src = c.db.prepare('SELECT repos_json FROM source_links WHERE project_id = ?').get(p.id) as { repos_json: string } | undefined; const n = src ? (JSON.parse(src.repos_json || '[]') as unknown[]).length : 0; return step(7, n > 0, c.l('Source code (optional)', 'Эх код (заавал биш)'), src ? c.l(`GitHub connected · ${n} repository(ies) pinned · <a href="/p/${p.id}/source">Manage</a>`, `GitHub холбогдсон · ${n} сан бэхэлсэн · <a href="/p/${p.id}/source">Удирдах</a>`) : c.l(`<a href="/p/${p.id}/source">Connect the repository</a> for a read-only review of the code.`, `Кодыг зөвхөн уншиж шалгуулахын тулд <a href="/p/${p.id}/source">кодын сангаа холбоно уу</a>.`)); })()}
${(() => { const s = c.db.prepare('SELECT state FROM schedules WHERE project_id = ?').get(p.id) as { state: string } | undefined; return step(8, s?.state === 'active', c.l('Monitoring (optional)', 'Тогтмол хяналт (заавал биш)'), s ? `${s.state === 'active' ? c.l('On', 'Асаалттай') : c.l('Paused', 'Түр зогссон')} · <a href="/p/${p.id}/monitoring">${c.l('Manage monitoring', 'Хяналт удирдах')}</a>` : c.l(`<a href="/p/${p.id}/monitoring">Re-run these checks on a schedule</a> and get an email when something changes.`, `<a href="/p/${p.id}/monitoring">Эдгээр шалгалтыг хуваарийн дагуу давтаж</a>, өөрчлөлт гарахад имэйл аваарай.`)); })()}</ol>
${jobs.length ? `<section class="card"><h2>${c.l('Inspections', 'Шалгалтууд')}</h2><div class="list">${jobs.map((j) => { const r = j.report_json ? JSON.parse(j.report_json) as ReportModel : null; return `<a class="item" href="/p/${p.id}/i/${j.id}"><div><strong>${j.retest_of ? c.l('Retest', 'Дахин шалгалт') : c.l('Inspection', 'Шалгалт')}</strong><small>${when(j.created_at)}</small></div><div>${r ? `<span class="b b-${r.decision.state === 'action_required' ? 'bad' : r.decision.state === 'ready_for_review' ? 'ok' : 'warn'}">${h(c.l(...(DEC[r.decision.state] ?? [r.decision.headline, r.decision.headline])))}</span>` : badge(j.state, c.lang)}</div></a>`; }).join('')}</div></section>` : ''}`, c.nav('home'), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/rename$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, c.l('Your role cannot change this project.', 'Таны эрх энэ төслийг өөрчлөх боломжгүй.'));
    const name = first(c.form, 'name').trim().replace(/\s+/g, ' ');
    if (!name || name.length > 80) throw new HttpError(400, c.l('Enter a name (up to 80 characters).', 'Нэр оруулна уу (80 тэмдэгт хүртэл).'));
    c.db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(name, p.id); audit(c, p.org_id, 'project.renamed', p.id);
    return redirect(`/p/${p.id}?m=saved`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/archive$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'admin')) throw new HttpError(403, c.l('Only workspace admins can archive projects.', 'Зөвхөн админ төсөл архивлана.'));
    const archive = first(c.form, 'archived') === '1';
    c.db.prepare('UPDATE projects SET archived_at = ? WHERE id = ?').run(archive ? now() : null, p.id);
    // monitoring stops with the project; restoring leaves it paused so nothing runs unexpectedly
    if (archive) c.db.prepare(`UPDATE schedules SET state = 'paused', pause_reason = 'user', next_run_at = NULL, updated_at = ? WHERE project_id = ? AND state = 'active'`).run(now(), p.id);
    audit(c, p.org_id, archive ? 'project.archived' : 'project.restored', p.id);
    return redirect(archive ? '/projects?m=saved' : `/p/${p.id}?m=saved`);
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/permission$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    const lim = currentPlan(c.db, p.org_id, Date.now(), p.id).product.limits;
    return html(page(c.l('Permission', 'Зөвшөөрөл'), wizardFrame(c, p, 1, `<div class="narrow"><p class="eyebrow">${h(p.name)}</p><h1>${c.l("Confirm you're allowed to check this website.", 'Энэ вэбсайтыг шалгах эрхтэй гэдгээ баталгаажуулна уу.')}</h1><p class="lead">${c.l(`The website check only looks at publicly reachable pages of <strong>${h(p.origin)}</strong>, like a careful visitor: it opens up to ${lim.pagesPerInspection} pages, takes screenshots and reads the page code. It does not sign in, submit forms, buy anything or try to break in.`, `Вэбсайтын шалгалт <strong>${h(p.origin)}</strong>-ийн нийтэд нээлттэй хуудсуудыг болгоомжтой зочин шиг л харна: ${lim.pagesPerInspection} хүртэл хуудас нээж, screenshot авч, хуудасны кодыг уншина. Нэвтрэхгүй, форм илгээхгүй, юу ч худалдаж авахгүй, эвдэх оролдлого хийхгүй.`)}</p>
${post(`/p/${p.id}/permission`, c.token, `<label class="check"><input type="checkbox" name="owner" value="1" required> <span>${c.l('I own this website, or the person or company that owns it has allowed me to check it.', 'Энэ вэбсайт минийх, эсвэл эзэмшигч хүн, байгууллага нь надад шалгах зөвшөөрөл өгсөн.')}</span></label>
<label class="check"><input type="checkbox" name="scope" value="1" required> <span>${c.l(`I understand Tengvori will only visit pages on ${h(p.origin)} and will not test other sites it links to.`, `Tengvori зөвхөн ${h(p.origin)}-ийн хуудсуудыг нээх бөгөөд холбоосоор орох бусад сайтыг шалгахгүй гэдгийг ойлгож байна.`)}</span></label>${button(c.l('Confirm permission', 'Зөвшөөрөл баталгаажуулах'))}`)}</div>`, { back: '/new' }), c.nav('new'), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/permission$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Viewers cannot grant permission.');
    if (first(c.form, 'owner') !== '1' || first(c.form, 'scope') !== '1') throw new HttpError(400, 'Confirm both statements.');
    const gid = newId();
    // page and time limits come from the plan catalog (free website check: 10 pages, 5 minutes)
    const lim = currentPlan(c.db, p.org_id, Date.now(), p.id).product.limits;
    // steps let approved requirement checks navigate and read public pages (a passive grant never fills forms, and every
    // data-changing request is refused by default); without them no requirement on a public site could ever be checked
    const g = passiveGrant(gid, p.origin, 30, { maxPages: lim.pagesPerInspection, maxMinutes: minutesPerInspection(currentPlan(c.db, p.org_id, Date.now(), p.id).product), maxSteps: 60 }); Object.assign(g, c.cfg.allowLoopbackTargets && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(p.origin) ? { allowLoopback: true, environment: 'local_fixture' } : {});
    c.db.prepare('INSERT INTO scope_grants (id, version, org_id, project_id, grant_json, attestation, granted_by, created_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?)')
      .run(gid, p.org_id, p.id, JSON.stringify(g), 'owner-or-permitted; passive public pages only', c.user!.id, now());
    audit(c, p.org_id, 'grant.created', `${p.origin} passive`);
    return redirect(`/p/${p.id}/requirements?m=granted`);   // wizard step 2
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/review$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    const g = activeGrant(c.db, p.id); if (!g) return redirect(`/p/${p.id}/permission`);
    const can = c.user!.verified && atLeast(p.role, 'reviewer') && targetAllowed(c.db, c.cfg, p.origin) && !executionPaused(c.db);
    const si = signedInFor(c.db, c.cfg, p, g.grant); const docs = approvedRequirements(c.db, c.cfg, p.id).items.length;
    const readOnly = g.grant.actionClass === 'read_only_authenticated';
    const site = p.origin === DEMO_ORIGIN ? c.l('the demo app', 'демо апп') : h(p.origin);
    return html(page(c.l('Review your inspection', 'Шалгалтын төлөвлөгөө'), wizardFrame(c, p, 4, `<div class="narrow"><p class="eyebrow">${h(p.name)}</p><h1>${c.l('Review what we’ll check.', 'Шалгалтын төлөвлөгөө.')}</h1>
<section class="card"><h2>${c.l('What will be checked', 'Юуг шалгах вэ')}</h2><ul class="ticks"><li>${c.l(`Up to ${g.grant.maxPages} reachable pages on ${site}`, `${site}-ийн ${g.grant.maxPages} хүртэл хуудас`)}</li><li>${c.l('Pages load without errors, and their files load without browser errors', 'Хуудсууд алдаагүй ачаалагдах, файлууд нь хөтчийн алдаагүй ачаалагдах эсэх')}</li><li>${c.l('Layout on a phone (390 px) and a tablet (768 px)', 'Гар утас (390 px), таблетын (768 px) харагдац')}</li><li>${c.l('Automated accessibility rules', 'Хүртээмжийн автомат дүрэм')}</li><li>${c.l('Security headers visible to any visitor (observation only)', 'Ямар ч зочинд харагдах хамгаалалтын header (зөвхөн ажиглалт)')}</li>
${si.access.map((a) => `<li>${c.l(`Sign in as <strong>${h(a.role)}</strong>${a.allowed.length ? `, open ${a.allowed.length} page(s) meant for this role` : ''}${a.denied.length ? `, and confirm ${a.denied.length} page(s) for other roles are refused` : ''}`, `<strong>${h(a.role)}</strong> эрхээр нэвтэрч${a.allowed.length ? `, энэ эрхэд зориулсан ${a.allowed.length} хуудсыг нээж` : ''}${a.denied.length ? `, бусад эрхийн ${a.denied.length} хуудсанд хандах эрх хориглогдсон эсэхийг шалгана` : ''}`)}</li>`).join('')}
${si.source ? `<li>${c.l(`Source review of ${si.source.repos.length} repository(ies) at pinned commits (read only, nothing executed)`, `${si.source.repos.length} кодын санг бэхэлсэн commit дээр шалгана (зөвхөн уншина, юу ч ажиллуулахгүй)`)}</li>` : ''}
${si.api ? `<li>${c.l(`${si.api.checks.length} read-only API request(s) compared with the API description`, `API тодорхойлолттой тулгах зөвхөн унших ${si.api.checks.length} API хүсэлт`)}</li>` : ''}
${docs ? `<li>${c.l(`${docs} approved requirement(s) from your documents (those without an automated check are shown as not yet verified)`, `Баримтаас батлагдсан ${docs} шаардлага (автомат шалгалтгүй нь “хараахан баталгаажаагүй” гэж харагдана)`)}</li>` : ''}</ul></section>
${traceTable(c, p)}
${obligationCard(c, p)}
${aiPlanCard(c, p)}
<section class="card"><h2>${c.l('What will not happen', 'Юу болохгүй вэ')}</h2><ul class="ticks no"><li>${si.access.length ? (readOnly ? c.l('On the live system nothing is submitted: requests that would change data are blocked', 'Ажиллаж буй систем дээр юу ч илгээхгүй: өгөгдөл өөрчлөх хүсэлтийг хаана') : c.l('Only made-up test data is entered; nothing is paid, deleted, sent or re-permissioned', 'Зөвхөн зохиомол тест өгөгдөл оруулна; юу ч төлөхгүй, устгахгүй, илгээхгүй, эрх өөрчлөхгүй')) : c.l('No sign-in, no forms submitted', 'Нэвтрэхгүй, форм илгээхгүй')}; ${c.l('no purchases, no messages sent', 'худалдан авалт, мессеж илгээхгүй')}</li><li>${c.l(`No pages outside ${site} are opened; their files are blocked`, `${site}-ээс гадуурх хуудсыг нээхгүй; тэдгээрийн файлыг хаана`)}</li><li>${c.l('No security testing or attempts to break in', 'Аюулгүй байдлын туршилт, эвдэх оролдлого хийхгүй')}</li>${si.access.length ? `<li>${c.l('Test account passwords never appear in screenshots or the report', 'Тест бүртгэлийн нууц үг screenshot болон тайланд хэзээ ч харагдахгүй')}</li>` : ''}</ul></section>
${si.held ? `<p class="notice">${c.l('Some signed-in or API checks are held back: they are part of the Delivery Inspection, open to early-access pilots. <a href="/plan">See plans</a>.', 'Нэвтэрсэн хэсэг эсвэл API-ийн зарим шалгалтыг түр хойшлуулсан: эдгээр нь Хүлээн авах шалгалтын хэсэг бөгөөд эрт хандалтын pilot-д нээлттэй. <a href="/plan">Багцууд</a>.')}</p>` : ''}${!si.access.length && !si.held ? `<p class="muted small">${c.l(`Want the signed-in part checked too? <a href="/p/${p.id}/access">Add test access</a>.`, `Нэвтэрсэн хэсгийг ч шалгуулах уу? <a href="/p/${p.id}/access">Тест хандалт нэмэх</a>.`)}</p>` : ''}
<section class="card"><h2>${c.l('Limits and cost', 'Хязгаар ба төлбөр')}</h2><p>${c.l(`Up to ${g.grant.maxPages} pages, ${g.grant.maxRequests} requests and ${g.grant.maxMinutes} minutes. Screenshots of visited pages are kept with the report.`, `${g.grant.maxPages} хүртэл хуудас, ${g.grant.maxRequests} хүсэлт, ${g.grant.maxMinutes} минут. Нээсэн хуудсуудын screenshot тайлантай хамт хадгалагдана.`)}</p></section>
${can ? '' : `<p class="notice">${!c.user!.verified ? c.l('Confirm your email address to start inspections.', 'Шалгалт эхлүүлэхийн тулд имэйл хаягаа баталгаажуулна уу.') : !targetAllowed(c.db, c.cfg, p.origin) ? c.l('This website is waiting for approval. You will get an email when it is approved.', 'Энэ вэбсайт баталгаажуулалт хүлээж байна. Баталгаажмагц имэйлээр мэдэгдэнэ.') : executionPaused(c.db) ? c.l('Inspections are paused for maintenance. Try again later.', 'Засвар үйлчилгээний улмаас шалгалтыг түр зогсоосон. Дараа дахин оролдоно уу.') : c.l('Your role cannot start inspections.', 'Таны эрх шалгалт эхлүүлэх боломжгүй.')}</p>`}</div>`, { back: `/p/${p.id}/setup/access`, next: `/p/${p.id}/run` }), c.nav('new'), c.msg));
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/start$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    if (p.archived_at) throw new HttpError(409, c.l('This project is archived. Restore it first.', 'Энэ төсөл архивлагдсан. Эхлээд сэргээнэ үү.'));
    if (!c.user!.verified) throw new HttpError(403, 'Confirm your email address first.');
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Your role cannot start inspections.');
    const g0 = activeGrant(c.db, p.id); if (!g0) throw new HttpError(400, 'Confirm permission first.');
    gate(c, p.origin);
    // an AI-assisted inspection only when every AI precondition holds (feature flags, consent, paid plan, no grace)
    const mode = first(c.form, 'mode') === 'agent' ? 'agent' as const : 'approved' as const;
    if (mode === 'agent') { const why = agentBlocked(c.db, c.cfg.ai, p.org_id, p.id); if (why) throw new HttpError(409, c.l(`AI-assisted inspection is not available: ${why}.`, `AI-тай шалгалт боломжгүй: ${why}.`)); }
    // readiness, revalidated at start: partial coverage needs the buyer's informed confirmation; no runnable requirement
    // check means no paid credit is used (phase 1.5 §4)
    const rd = readiness(c.db, c.cfg, p, g0.grant);   // fitting the grant only raises page and time limits
    if (mode === 'approved' && rd.belowMinimum) throw new HttpError(409, c.l(`Only ${rd.coveragePct}% of the checkable requirements have a ready check; a paid inspection needs at least ${rd.minCoverage}%. Prepare more checks first. Nothing was charged.`, `Шалгаж болох шаардлагын зөвхөн ${rd.coveragePct}% нь бэлэн шалгалттай; төлбөртэй шалгалтад дор хаяж ${rd.minCoverage}% хэрэгтэй. Эхлээд нэмэлт шалгалт бэлтгэнэ үү. Төлбөр хасаагүй.`));
    if (rd.partial && rd.ready > 0 && mode === 'approved' && !rd.freePreview && first(c.form, 'ack') !== '1') throw new HttpError(409, c.l(`Only ${rd.ready} of ${rd.total} approved requirements can be checked now. Review the readiness list and confirm that you want to start with partial coverage.`, `Батлагдсан ${rd.total} шаардлагаас зөвхөн ${rd.ready} нь одоо шалгагдах боломжтой. Бэлэн байдлын жагсаалтыг үзээд хэсэгчилсэн хамрах хүрээтэй эхлүүлэхээ баталгаажуулна уу.`));
    // run 4 P0: the one preview the confirmation was rendered from; if the terms the buyer saw differ from the terms in
    // force (requirements, checks, plan or credits changed meanwhile), nothing starts and they review the new terms
    // the terms are those of the permission the buyer saw (fitting the grant to the plan's limits makes a new version)
    const pv = mode === 'approved' ? inspectionPreview(c.db, c.cfg, p, g0.grant) : null;
    const seen = first(c.form, 'terms');
    if (pv && termsProblem(pv, seen)) throw new HttpError(409, c.l('The plan or its cost changed since you reviewed it. Nothing was started or charged. Review the updated plan and start again.', 'Таныг хянаснаас хойш төлөвлөгөө эсвэл төлбөр өөрчлөгдсөн. Юу ч эхлээгүй, төлбөр хасаагүй. Шинэчлэгдсэн төлөвлөгөөг хянаад дахин эхлүүлнэ үү.'));
    // only now, with the buyer's terms confirmed, is the permission fitted to the plan's limits (a refusal changes nothing)
    const g = fitGrantToPlan(c.db, p, g0);
    const free = !!pv?.noCharge;
    const ack = rd.partial && !free ? `${new Date().toISOString()} ${c.user!.id}: started with ${rd.ready}/${rd.total} requirements ready` : undefined;
    const jobId = startJob(c.db, p, g.grant, c.user!.id, null, projectRequirements(c.db, c.cfg, p.id), signedInFor(c.db, c.cfg, p, g.grant), { mode, noCharge: free, ...(ack ? { ack } : {}), ...(pv ? { expect: { kind: pv.decision.charge.kind, entitlementId: pv.decision.charge.entitlementId, left: pv.left } } : {}) });
    audit(c, p.org_id, mode === 'agent' ? 'inspection.started.ai_assisted' : 'inspection.started', jobId);
    return redirect(`/p/${p.id}/i/${jobId}?m=started`);
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!);
    const j = jobOf(c, p, c.params[1]!);
    const events = c.db.prepare('SELECT at, text FROM job_events WHERE job_id = ? ORDER BY id').all(j.id) as { at: string; text: string }[];
    const running = j.state === 'queued' || j.state === 'running';
    const r = j.report_json ? JSON.parse(j.report_json) as ReportModel : null;
    const body = running ? `<div class="rb rb-run"><header class="rb-hero rb-tone-muted"><div class="rb-hero-main"><p class="rb-eyebrow"><span>${h(p.name)}</span></p><h1>${c.l('Inspection in progress', 'Шалгалт явагдаж байна')}</h1><p class="lead">${badge(j.state, c.lang)} ${c.l('This page refreshes by itself.', 'Энэ хуудас өөрөө шинэчлэгдэнэ.')}</p><div class="rb-scan" aria-hidden="true"><span></span></div></div></header><section class="rb-section"><h2>${c.l('What has happened so far', 'Одоог хүртэл юу болсон')}</h2><ol class="rb-timeline">${events.map((e, i) => `<li${i === events.length - 1 ? ' aria-current="step"' : ''}><time>${when(e.at)}</time><span>${h(e.text)}</span></li>`).join('')}</ol></section>${post(`/p/${p.id}/i/${j.id}/stop`, c.token, button(c.l('Stop inspection', 'Шалгалт зогсоох'), 'btn ghost'))}</div>`
      : r ? summary(p, j, r, c) : `<div class="narrow"><h1>${badge(j.state, c.lang)}</h1><p class="lead">${h(j.stop_reason ?? '')}</p></div>`;
    return html(page(c.l('Inspection', 'Шалгалт'), body, c.nav('home', running ? 3 : undefined), c.msg));
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/report$/, need: 'user', handler: (c) => {
    // run 4 Design B: the flagship report inside the workspace (decision, next actions, requirement workbench, findings
    // explorer with evidence and history, coverage, retest comparison); the document stays at /report/print
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    if (!j.report_json) throw new HttpError(404, 'The report is not ready.');
    const ev = j.evidence_json ? JSON.parse(j.evidence_json) as { id: string; file: string; omitted?: boolean; gap?: string }[] : [];
    const lang = reportLang(c); const base = `/p/${p.id}/i/${j.id}`;
    const stored = (e: { file: string; omitted?: boolean; gap?: string }) => !e.omitted && e.gap !== 'write_failed' && e.gap !== 'missing' && !j.evidence_purged_at && existsSync(join(c.cfg.dataDir, 'evidence', j.id, e.file));
    const notes: Record<string, ReportNote[]> = {};
    for (const n of notesOf(c.db, j.id)) (notes[n.finding_id] ??= []).push(n);
    const omitted = ev.filter((x) => x.omitted).length;
    const broken = ev.filter((x) => x.gap === 'write_failed' || x.gap === 'missing' || x.gap === 'previous').length;
    const capNote = [omitted ? (lang === 'mn' ? `${omitted} дэлгэцийн зургийг хадгалаагүй: энэ шалгалтын багцын нотолгоо хадгалах багтаамж дүүрсэн. Шалгалт, дүгнэлт бүрэн; эдгээр зургийн холбоос «хадгалаагүй» гэж харагдана.` : `${omitted} screenshot(s) were not kept: this inspection reached its plan's evidence storage allowance. The checks and verdicts are complete; links to those screenshots say they were not kept.`) : '',
      broken ? (lang === 'mn' ? `${broken} дэлгэцийн зургийг бүрэн хадгалж чадаагүй (манай талын хадгалалтын алдаа): холбоос нь юу болсныг хэлнэ. Шалгалт, дүгнэлт бүрэн.` : `${broken} screenshot(s) could not be stored as taken (a storage error on our side); their links say what happened. The checks and verdicts are complete.`) : ''].filter(Boolean).join(' ');
    const d = j.evidence_purged_at?.slice(0, 10) ?? '';
    const note = lang === 'mn' ? `Энэ шалгалтын нотолгоог (дэлгэцийн зураг, бүртгэл) хадгалах хугацаа дууссаны дараа ${d}-нд устгасан. Тайлан, дүгнэлт, алдааны жагсаалт хэвээр.` : `The evidence of this inspection (screenshots and logs) was removed on ${d}, at the end of its retention period. The report, its verdicts and findings remain.`;
    const notices = [j.evidence_purged_at ? note : '', capNote].filter(Boolean);
    const body = renderReportApp(withCorrections(c.db, j.id, JSON.parse(j.report_json) as ReportModel), { lang, notes, notices,
      evidenceHref: (id) => { const i = ev.findIndex((x) => x.id === id); return i >= 0 ? `${base}/ev/${i + 1}` : null; },
      evidenceImage: (id) => { const e = ev.find((x) => x.id === id); return e && stored(e) ? `${base}/e/${encodeURIComponent(e.file)}` : null; },
      links: { findings: `${base}/findings`, compare: `${base}/compare`, export: `${base}/export`, actions: `${base}/actions.txt`, print: `${base}/report/print`, requirements: `/p/${p.id}/requirements`, access: `/p/${p.id}/access` } });
    return html(page(c.l('Report', 'Тайлан'), body, { ...c.nav('home'), lang, crumb: `${p.name} · ${lang === 'mn' ? 'Тайлан' : 'Report'}` }));
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/report\/print$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    if (!j.report_json) throw new HttpError(404, 'The report is not ready.');
    const ev = j.evidence_json ? JSON.parse(j.evidence_json) as { id: string; file: string; omitted?: boolean; gap?: string }[] : [];
    const lang = reportLang(c);
    // phase 4.7 (run 3): responses and decisions, the side-by-side retest and the share-safe export, from the report
    const links = `<p class="links"><a href="/p/${p.id}/i/${j.id}/findings">${lang === 'mn' ? 'Олдвор, хариу, шийдвэр' : 'Findings, responses and decisions'}</a> · <a href="/p/${p.id}/i/${j.id}/compare">${lang === 'mn' ? 'Өмнөх шалгалттай харьцуулах' : 'Compare with the earlier run'}</a> · <a href="/p/${p.id}/i/${j.id}/export">${lang === 'mn' ? 'Экспорт, хуваалцах' : 'Export or share'}</a></p>`;
    const out = renderReportHtml(withCorrections(c.db, j.id, JSON.parse(j.report_json) as ReportModel), (id) => { const i = ev.findIndex((x) => x.id === id); return i >= 0 ? `/p/${p.id}/i/${j.id}/ev/${i + 1}` : null; }, { cssHref: `/static/report.css?v=${REPORT_V}`, lang });
    // screenshots not kept at capture because the inspection's evidence allowance was full (phase 2.7, C24): said at the top
    const omitted = ev.filter((x) => x.omitted).length;
    // run 3 (P0): screenshots that could not be stored, or of which only an earlier upload is kept, are said too
    const broken = ev.filter((x) => x.gap === 'write_failed' || x.gap === 'missing' || x.gap === 'previous').length;
    const capNote = [omitted ? (lang === 'mn' ? `${omitted} дэлгэцийн зургийг хадгалаагүй: энэ шалгалтын багцын нотолгоо хадгалах багтаамж дүүрсэн. Шалгалт, дүгнэлт бүрэн; эдгээр зургийн холбоос «хадгалаагүй» гэж харагдана.` : `${omitted} screenshot(s) were not kept: this inspection reached its plan's evidence storage allowance. The checks and verdicts are complete; links to those screenshots say they were not kept.`) : '',
      broken ? (lang === 'mn' ? `${broken} дэлгэцийн зургийг бүрэн хадгалж чадаагүй (манай талын хадгалалтын алдаа): холбоос нь юу болсныг хэлнэ. Шалгалт, дүгнэлт бүрэн.` : `${broken} screenshot(s) could not be stored as taken (a storage error on our side); their links say what happened. The checks and verdicts are complete.`) : ''].filter(Boolean).join(' ');
    const top = (note: string) => out.replace('<body><div class="w">', `<body><div class="w">${links}<p class="expired" role="note">${h(note)}</p>${capNote ? `<p class="expired" role="note">${h(capNote)}</p>` : ''}`);
    // after its retention period the evidence is gone but the report stays: say so at the top, with the date (phase 2.6)
    if (!j.evidence_purged_at) return html(out.replace('<body><div class="w">', `<body><div class="w">${links}${capNote ? `<p class="expired" role="note">${h(capNote)}</p>` : ''}`));
    const d = j.evidence_purged_at.slice(0, 10);
    const note = lang === 'mn' ? `Энэ шалгалтын нотолгоог (дэлгэцийн зураг, бүртгэл) хадгалах хугацаа дууссаны дараа ${d}-нд устгасан. Тайлан, дүгнэлт, алдааны жагсаалт хэвээр.` : `The evidence of this inspection (screenshots and logs) was removed on ${d}, at the end of its retention period. The report, its verdicts and findings remain.`;
    return html(top(note));
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/actions\.txt$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    if (!j.report_json) throw new HttpError(404, 'The report is not ready.');
    return download(`tengvori-${j.id}-developer-actions.txt`, 'text/plain; charset=utf-8', developerActions(JSON.parse(j.report_json) as ReportModel, reportLang(c)));
  } },
  { method: 'GET', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/e\/([\w.-]{1,80}\.png)$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    const ev = j.evidence_json ? JSON.parse(j.evidence_json) as { file: string }[] : [];
    const name = basename(c.params[2]!);
    if (!ev.some((e) => e.file === name)) throw new HttpError(404, 'No such evidence.');
    const f = join(c.cfg.dataDir, 'evidence', j.id, name);
    if (!existsSync(f)) throw new HttpError(404, 'Evidence was removed.');
    return { status: 200, headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=3600', ...(c.url.searchParams.get('download') === '1' ? { 'content-disposition': `attachment; filename="tengvori-${j.id}-${name}"` } : {}) }, body: readFileSync(f) };
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/stop$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    if (!atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Your role cannot stop inspections.');
    tx(c.db, () => {
      c.db.prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(j.id);
      c.db.prepare(`UPDATE jobs SET state = 'cancelled', finished_at = ?, stop_reason = 'stopped before it started' WHERE id = ? AND state = 'queued'`).run(now(), j.id);
      event(c.db, j.id, 'stop', 'stop requested by ' + c.user!.name);
    });
    // stopped while still waiting: nothing ran, so an unused credit goes back (billing policy switch applies)
    restoreUnusedCredit(c.db, j.id, 'stopped before it started');
    return redirect(`/p/${p.id}/i/${j.id}?m=stopped`);
  } },
  { method: 'POST', path: /^\/p\/([\w-]{16})\/i\/([\w-]{16})\/retest$/, need: 'user', handler: (c) => {
    const p = projectOf(c, c.params[0]!); const j = jobOf(c, p, c.params[1]!);
    if (!c.user!.verified || !atLeast(p.role, 'reviewer')) throw new HttpError(403, 'Your role cannot start inspections.');
    const g0 = activeGrant(c.db, p.id); if (!g0) throw new HttpError(400, 'Permission expired. Confirm it again.');
    gate(c, p.origin);
    // "repeat" (default) re-runs exactly the checks of that inspection: same plan, requirement versions, assertions and
    // expected values, no AI. "fresh" builds a new plan from the latest approvals (new requirements, checks, access).
    const fresh = first(c.form, 'kind') === 'fresh';
    // a retest beyond the included ones runs only when the buyer chose "as a new inspection" (it uses one inspection)
    const useInspection = first(c.form, 'use') === 'inspection';
    const pv = inspectionPreview(c.db, c.cfg, p, g0.grant, { retestOf: j.id, repeat: !fresh, useInspection });
    const seen = first(c.form, 'terms');
    if (termsProblem(pv, seen)) throw new HttpError(409, c.l('The cost of this retest changed since you saw it. Nothing was started or charged. Review it again.', 'Таны харснаас хойш энэ дахин шалгалтын төлбөр өөрчлөгдсөн. Юу ч эхлээгүй, төлбөр хасаагүй. Дахин хянана уу.'));
    const g = fitGrantToPlan(c.db, p, g0, j.id);   // after the terms check: a refusal changes nothing
    const id = startJob(c.db, p, g.grant, c.user!.id, j.id, projectRequirements(c.db, c.cfg, p.id), signedInFor(c.db, c.cfg, p, g.grant, j.id), { ...(fresh ? {} : { repeatOf: j.id }), useInspection, expect: { kind: pv.decision.charge.kind, entitlementId: pv.decision.charge.entitlementId, left: pv.left } });
    audit(c, p.org_id, fresh ? 'inspection.retest.fresh' : 'inspection.retest.repeat', id);
    return redirect(`/p/${p.id}/i/${id}?m=started`);
  } },
  ...OAUTH_ROUTES,
  ...SETTINGS_ROUTES,
  ...PRIVACY_ROUTES, ...TERMS_ROUTES, ...REQUEST_ROUTES,
  ...RESET_ROUTES,
  ...TEAM_ROUTES,
  ...WORKSPACE_ROUTES,
  ...CHECK_ROUTES,
  ...DOC_ROUTES,
  ...HANDOVER_ROUTES,
  ...MONITORING_ROUTES,
  ...DEMO_ROUTES,
  ...API_ROUTES,
  ...GITHUB_ROUTES,
  ...RETENTION_ROUTES,
  ...AIPLAN_ROUTES,
  ...EVIDENCE_ROUTES,
  ...FINDING_ROUTES,
  ...BILLING_UI_ROUTES,
  ...BILLING_ROUTES,
  ...ADMIN_ROUTES,
  ...REVIEW_ROUTES,
  ...CONTROL_ROUTES,
  ...OBLIGATION_ROUTES,
];

/** The two retest buttons with what they use (phase 2.7): an included retest, a free re-run after a stop on our side, or,
 *  once the included retests are used, a new inspection the buyer chooses explicitly (never silently). */
function retestButtons(c: Ctx, p: ProjectRow, j: JobRow): { buttons: string; note: string } {
  const st = retestStatus(c.db, j.id); const inc = st ? includedRetest(c.db, j.id) : null;
  const asNew = !!st && !inc; const blocked = asNew && !st.baseLeft;
  const use = asNew ? '<input type="hidden" name="use" value="inspection">' : '';
  const sfx = asNew ? c.l(' as a new inspection', ' шинэ шалгалтаар') : '';
  // run 4 P0: each button carries the cost of exactly that retest, from the preview its start re-checks
  const g = activeGrant(c.db, p.id);
  const pvs = g ? { repeat: inspectionPreview(c.db, c.cfg, p, g.grant, { retestOf: j.id, repeat: true, useInspection: asNew }), fresh: inspectionPreview(c.db, c.cfg, p, g.grant, { retestOf: j.id, repeat: false, useInspection: asNew }) } : null;
  const btn = (kind: 'repeat' | 'fresh', en: string, mn: string, cls?: string) => { const pv = pvs?.[kind];
    return `<span class="rt-cost" ${pv ? costData(pv) : ''}>${post(`/p/${p.id}/i/${j.id}/retest`, c.token, `<input type="hidden" name="kind" value="${kind}">${use}${pv ? `<input type="hidden" name="terms" value="${pv.terms}">` : ''}${button(c.l(en, mn) + sfx + (pv ? (pv.credits ? c.l(' · 1 credit', ' · 1 кредит') : c.l(' · free', ' · үнэгүй')) : ''), cls)}`)}</span>`; };
  const buttons = blocked ? '' : btn('repeat', 'Repeat these checks', 'Эдгээр шалгалтыг давтах') + btn('fresh', 'Check again with latest requirements', 'Сүүлийн шаардлагаар дахин шалгах', 'btn ghost');
  const costs = pvs ? `<p class="muted small" data-retest-cost>${h(c.l('Repeat these checks', 'Эдгээр шалгалтыг давтах'))}: ${h(costText(c, pvs.repeat))}${pvs.fresh.terms !== pvs.repeat.terms ? ` · ${h(c.l('Latest requirements', 'Сүүлийн шаардлага'))}: ${h(costText(c, pvs.fresh))}` : ''}</p>` : '';
  if (!st) return { buttons, note: costs };
  const scope = st.scope === 'month' ? c.l('this month', 'энэ сард') : c.l('for this inspection', 'энэ шалгалтад');
  const note = inc?.kind === 'recovery' ? c.l('This run stopped on our side: running it again is free and uses no retest.', 'Энэ ажил манай талын шалтгаанаар зогссон: дахин ажиллуулахад үнэгүй, дахин шалгалтын эрх хасагдахгүй.')
    : inc ? c.l(`Included retests used ${scope}: ${st.used} of ${st.limit}.`, `Багцад орсон дахин шалгалт ${scope}: ${st.limit}-ээс ${st.used} ашигласан.`)
    : blocked ? c.l(`The ${st.limit} included retests ${scope} are used and no inspection is left. A retest needs a new inspection credit or the next month.`, `${scope} багцад орсон ${st.limit} дахин шалгалт дууссан, үлдсэн шалгалт алга. Дахин шалгахад шинэ кредит эсвэл дараагийн сар хэрэгтэй.`)
    : c.l(`The ${st.limit} included retests ${scope} are used. Running it again uses one of your ${st.baseLeft} remaining inspection(s).`, `${scope} багцад орсон ${st.limit} дахин шалгалт дууссан. Дахин ажиллуулбал үлдсэн ${st.baseLeft} шалгалтаас нэгийг ашиглана.`);
  return { buttons, note: `<p class="muted small" data-retests>${h(note)}</p>${costs}` };
}
function summary(p: ProjectRow, j: JobRow, r: ReportModel, c: Ctx): string {
  const corr = withCorrections(c.db, j.id, r).corrections ?? [];
  const tone = r.decision.state === 'action_required' ? 'bad' : r.decision.state === 'ready_for_review' ? 'ok' : r.decision.state === 'preview' ? 'info' : 'warn';
  const issues = r.findings.filter((f) => f.severity !== 'info');
  const mn = c.lang === 'mn';
  // the summary reuses the report's own wording (both languages) so the two never disagree
  const SEV: Record<string, string> = { critical: c.l('Critical', 'Ноцтой'), high: c.l('High', 'Өндөр'), medium: c.l('Medium', 'Дунд'), low: c.l('Low', 'Бага'), info: c.l('Info', 'Мэдээлэл') };
  const dd = DECISION[r.decision.state]; const nv = String(r.buyerCounts?.notVerified ?? r.counts.notVerified);
  const d = [dd.headline.en.replace('{n}', nv), dd.detail.en, dd.headline.mn.replace('{n}', nv), dd.detail.mn];

  const COV: Record<string, [string, string]> = { action_required: ['Action required', 'Засвар шаардлагатай'], verified: ['Verified within scope', 'Хүрээнд баталгаажсан'], partial: ['Partially verified', 'Хэсэгчлэн баталгаажсан'], pending: ['Not yet verified', 'Хараахан баталгаажаагүй'], not_connected: ['Not connected', 'Холбогдоогүй'], limited: ['Limited scope', 'Хязгаарлагдмал хүрээ'], not_provided: ['Not provided', 'Өгөгдөөгүй'] };
  const AREA: Record<string, string> = { functional: 'Функциональ шаардлага', contract: 'Гэрээний шаардлага', signed_in: 'Нэвтэрсэн хэсгийн ажиллагаа', website: 'Вэбсайтын чанар', mobile: 'Гар утас, таблетад тохирох байдал', accessibility: 'Хүртээмж (автомат дүрэм)', source: 'Эх кодын хяналт', security: 'Аюулгүй байдлын үнэлгээ' };
  const rb = retestButtons(c, p, j);
  const toneB = tone === 'info' ? 'muted' : tone;
  const base = `/p/${p.id}/i/${j.id}`;
  // run 4 Design B: the same decision hero as the report (stamp, reasoning, ring), the actions, the top issues as rows that
  // open, and coverage; the full workbench is one click away
  return `<div class="rb rb-sum">
<header class="rb-hero rb-tone-${toneB}"><div class="rb-hero-main"><p class="rb-eyebrow"><span>${h(p.name)} · ${when(j.finished_at)}</span></p><h1>${c.l('Your inspection report', 'Шалгалтын тайлан')}</h1>
${corr.map((x) => { const k = correctionText(x, c.lang); return `<div class="rb-correction rb-tone-${k.tone}"><b>${h(k.title)}</b> ${h(k.body)}${x.supersededBy ? ` <a href="/p/${p.id}/i/${h(x.supersededBy)}">${c.l('Open the newer report', 'Шинэ тайланг нээх')}</a>` : ''}</div>`; }).join('')}
<div class="rb-verdict"><span class="rb-stamp" aria-hidden="true"></span><div><p class="rb-verdict-h">${h(mn ? d[2] : d[0])}</p><p class="rb-verdict-d">${h(mn ? d[3] : d[1])}</p></div></div></div>
${reportRingHtml(r, c.lang)}
<nav class="rb-actions" aria-label="${c.l('Report actions', 'Тайлангийн үйлдэл')}"><a class="btn small" href="${base}/report">${c.l('Open full report', 'Бүтэн тайлан нээх')}</a><a class="btn ghost small" href="${base}/actions.txt">${c.l('Send to developer (text)', 'Хөгжүүлэгчид илгээх (текст)')}</a>${rb.buttons}</nav></header>
${rb.note}
<p class="rb-fine">${c.l('Repeat these checks: exactly the same checks, expected values and test data as this report, so results can be compared. Check again with latest requirements: a new plan from your current requirements, access and approved checks.', 'Эдгээр шалгалтыг давтах: энэ тайлантай яг ижил шалгалт, хүлээгдэх утга, тест өгөгдлөөр ажиллана, тиймээс үр дүнг харьцуулж болно. Сүүлийн шаардлагаар дахин шалгах: одоогийн шаардлага, хандалт, батлагдсан шалгалтаас шинэ төлөвлөгөө гаргана.')}</p>
${r.pages ? `<p class="rb-facts"><span>${c.l(`Pages: ${r.pages.discovered} found · ${r.pages.inspected} inspected · automated checks run: ${r.checksRun ?? 0}`, `Хуудас: ${r.pages.discovered} илэрсэн · ${r.pages.inspected} шалгасан · хийгдсэн автомат шалгалт: ${r.checksRun ?? 0}`)}</span></p>` : ''}
<section class="rb-section"><div class="rb-bench-head"><h2>${r.kind === 'website_preview' ? c.l('Website observations (not acceptance criteria)', 'Вэбсайтын ажиглалт (хүлээн авалтын шалгуур биш)') : c.l('Issues requiring attention', 'Анхаарах асуудлууд')} <small>${issues.length}</small></h2></div>
${issues.length ? `<div class="rb-finds">${issues.slice(0, 8).map((f) => { const x = mn && f.mn ? f.mn : f; return `<details class="rb-find rb-row"><summary><span class="rb-row-h"><span class="sev sev-${f.severity}">${h(SEV[f.severity] ?? f.severity)}</span><h4>${h(x.title)}</h4></span><span class="rb-row-w">${h(f.where)}</span></summary><div class="rb-eo"><div class="rb-exp"><small>${c.l('Expected', 'Хүлээгдэж буй ажиллагаа')}</small><p>${h(x.expected)}</p></div><div class="rb-obs"><small>${c.l('Observed', 'Бодитоор илэрсэн ажиллагаа')}</small><p>${h(x.observed)}</p></div></div>${f.severityReason ? `<p class="rb-fine">${h(c.l(f.severityReason.en, f.severityReason.mn))}</p>` : ''}<p class="rb-respond"><a href="${base}/report#${encodeURIComponent(f.id)}">${c.l('Evidence and details', 'Нотолгоо, дэлгэрэнгүй')} →</a></p></details>`; }).join('')}</div>${issues.length > 8 ? `<p class="rb-fine"><a href="${base}/report#issues">${c.l(`${issues.length - 8} more in the full report.`, `Бусад ${issues.length - 8} нь бүтэн тайланд.`)}</a></p>` : ''}` : `<p class="rb-clear">${c.l('No issues were found by the selected checks.', 'Сонгосон шалгалтаар асуудал илрээгүй.')}</p>`}
</section>
<section class="rb-section"><h2>${c.l('Coverage', 'Хамрах хүрээ')}</h2><ul class="rb-cov">${r.coverage.map((x) => `<li class="rb-cov-${x.state === 'action_required' ? 'bad' : x.state === 'verified' ? 'ok' : x.state === 'partial' || x.state === 'limited' || x.state === 'pending' ? 'warn' : 'muted'}"><span class="rb-cov-a">${h(mn && x.key ? AREA[x.key] ?? x.area : x.area)}</span><span class="rb-cov-s">${h(c.l(...(COV[x.state] ?? [x.label, x.label])))}</span><small>${h(mn && x.noteMn ? x.noteMn : x.note)}</small></li>`).join('')}</ul></section>
</div>`;
}

interface JobRow { id: string; state: string; created_at: string; finished_at: string | null; stop_reason: string | null; report_json: string | null; evidence_json: string | null; evidence_purged_at: string | null }
export const jobOf = (c: Ctx, p: ProjectRow, id: string): JobRow => {
  const j = c.db.prepare('SELECT id, state, created_at, finished_at, stop_reason, report_json, evidence_json, evidence_purged_at FROM jobs WHERE id = ? AND project_id = ?').get(id, p.id) as JobRow | undefined;
  if (!j) throw new HttpError(404, 'There is no such inspection.');
  return j;
};

/** Approve the website-check plan (immutable revision + digest) and queue a job bound to the grant version. */
/** Inside the job transaction, before anything is used: the decision now must be the one the buyer confirmed, including
 *  the balance they were shown (run 4 P1: another start may have used a credit meanwhile). */
function staleTerms(d: ReturnType<typeof decideCharge>, e: { kind: string; entitlementId: string | null; left?: number | null }) {
  if (d.charge.kind !== e.kind || d.charge.entitlementId !== e.entitlementId || (e.left !== undefined && (d.entitlement?.left ?? null) !== e.left)) throw new HttpError(409, 'The plan, its cost or your balance changed since you reviewed it. Nothing was charged. Review the updated plan and start again.');
}
/** The plan an inspection would run, from the project's current records (run 4 P0): the single source for the inspection
 *  preview (what the buyer is told, and charged) and for the start itself. `obligations: false` keeps it read-only for the
 *  preview (the promise register is compiled at the start); promises never change what is charged. With `noCharge` the
 *  paid parts (requirement checks, signed-in roles, API, source) stay out: the free website preview. */
export function composePlan(db: Db, p: { id: string; org_id: string; origin: string }, extra: Requirement[], si0: NonNullable<Parameters<typeof startJob>[6]>, o: { noCharge: boolean; revision: number; obligations?: boolean }) {
  const si = o.noCharge ? { access: [] as RoleAccess[], requirements: [] as Requirement[] } : si0;
  const base = websiteCheckPlan(p.id, o.revision);
  // business API expectations are tied to the buyer's own requirements (phase 1.6); an API-only requirement is judged by them
  const exps = si.api?.expectations ?? [];
  const reqs = [...base.requirements, ...si.requirements, ...extra].map((q) => { const ids = exps.filter((e) => e.requirementId === q.id).map((e) => e.id); return ids.length ? { ...q, apiExpectations: ids } : q; });
  const ai = approvedCases(db, p.id, new Set(reqs.map((q) => q.id)));
  // buyer-approved guided template checks join the AI-approved ones (template checks are not AI: no AI provenance)
  const cases = [...ai.cases, ...templateCases(db, p.id, new Set(reqs.map((q) => q.id))).filter((t) => !ai.cases.some((x) => x.id === t.id))].filter(() => !o.noCharge);
  // the buyer-reviewed promises of each browser requirement (latest version): a pass needs every required one shown
  const obligations = o.obligations === false ? [] : planObligations(db, p, reqs);
  const plan: InspectionPlan = { ...base, requirements: reqs, ...(obligations.length ? { obligations } : {}), ...(cases.length ? { cases, syntheticValues: SAFE_SYNTHETIC } : {}), ...(si.access.length ? { access: si.access } : {}), ...(si.api ? { api: si.api } : {}), ...(si.source ? { source: si.source } : {}) };
  return { plan, cases, ai };
}
export function startJob(db: Db, p: { id: string; org_id: string; origin: string }, grant: ScopeGrant, userId: string, retestOf: string | null, extra: Requirement[] = [], si: { access: RoleAccess[]; requirements: Requirement[]; api?: { base: string; origin?: string; checks: ApiCheck[]; expectations?: ApiExpectation[] }; source?: SourcePlan } = { access: [], requirements: [] }, opts: { mode?: 'approved' | 'agent'; repeatOf?: string; noCharge?: boolean; ack?: string; useInspection?: boolean; expect?: { kind: string; entitlementId: string | null; left?: number | null } } = {}): string {
  // no credit is used: paid checks (signed-in roles, API, source) stay out, only the free public checks run
  if (opts.noCharge) si = { access: [], requirements: [] };
  return tx(db, () => {
    // one inspection of a project at a time: a double click or a second tab never starts (and charges) a second run
    if (db.prepare(`SELECT 1 FROM jobs WHERE project_id = ? AND parent_job_id IS NULL AND state IN ('queued','running')`).get(p.id)) throw new HttpError(409, 'An inspection of this project is already running. Wait for it to finish.');
    if (opts.repeatOf) return repeatJob(db, p, grant, userId, opts.repeatOf, !!opts.useInspection, opts.expect);
    const running = (db.prepare(`SELECT COUNT(*) n FROM jobs WHERE org_id = ? AND state IN ('queued','running')`).get(p.org_id) as { n: number }).n;
    const cap = currentPlan(db, p.org_id, Date.now(), p.id).product.limits.concurrentJobs;
    if (running >= cap) throw new HttpError(429, cap === 1 ? 'An inspection is already running in this workspace (your plan runs one at a time). Wait for it to finish.' : 'Two inspections are already running in this workspace. Wait for one to finish.');
    const today = (db.prepare(`SELECT COUNT(*) n FROM jobs WHERE org_id = ? AND created_at > ?`).get(p.org_id, new Date(Date.now() - 864e5).toISOString()) as { n: number }).n;
    if (today >= 20) throw new HttpError(429, 'This workspace started 20 inspections in the last 24 hours, the early-access limit. Try again tomorrow.');
    const last = db.prepare('SELECT id, plan_json, revision FROM plans WHERE project_id = ? ORDER BY revision DESC LIMIT 1').get(p.id) as { id: string; plan_json: string; revision: number } | undefined;
    const { plan, cases, ai } = composePlan(db, p, extra, si, { noCharge: !!opts.noCharge, revision: (last?.revision ?? 0) + 1 });
    let planId = last?.id;
    if (!last || digest({ ...JSON.parse(last.plan_json), revision: 0 }) !== digest({ ...plan, revision: 0 })) {
      planId = newId();
      db.prepare('INSERT INTO plans (id, org_id, project_id, revision, plan_json, digest, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(planId, p.org_id, p.id, plan.revision, JSON.stringify(plan), digest(plan), userId, now());
      // provenance: these checks came from an approved AI proposal (the server knows it here; ids are never trusted)
      // only the AI-approved checks carry AI provenance: guided template checks are the buyer's own, so their failures are
      // confirmed failures, not AI observations waiting for review (truth audit: they were recorded as AI and never confirmed)
      recordProvenance(db, planId, cases.filter((x) => ai.cases.some((a) => a.id === x.id)), ai.proposalId);
    }
    const id = newId();
    // a paid credit is used only when at least one buyer requirement has a check that can run (phase 1.5 §4): otherwise
    // the run is the free website preview, never a paid inspection that delivers only generic checks
    if (opts.expect && !opts.noCharge) staleTerms(decideCharge(db, p.org_id, p.origin, plan, retestOf, p.id, { useInspection: !!opts.useInspection }), opts.expect);
    const charge = opts.noCharge ? { productId: 'website_check' as const, entitlementId: null, kind: 'free' as const } : chargeFor(db, p.org_id, p.origin, plan, retestOf, p.id, { useInspection: !!opts.useInspection });
    // the buyer confirmed a preview (run 4 P0): if the charge decided now differs from what they were shown, nothing is
    // charged (the transaction rolls back) and they review the new terms
    if (opts.expect && (opts.expect.kind !== charge.kind || opts.expect.entitlementId !== charge.entitlementId)) throw new HttpError(409, 'The cost of this inspection changed since you reviewed it. Nothing was charged. Review the updated plan and start again.');
    // a retest points at the inspection it belongs to (the start of its chain), which is what it is compared and counted with
    const of = retestOf ? chainRoot(db, retestOf)?.id ?? retestOf : null;
    db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, retest_of, state, created_by, created_at, entitlement_id, product_id, mode, charge_kind) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, '${opts.mode === 'agent' ? 'agent' : 'approved'}', ?)`).run(id, p.org_id, p.id, planId!, grant.id, grant.version, of, userId, now(), charge.entitlementId, charge.productId, charge.entitlementId ? charge.kind : null);
    if (opts.ack) db.prepare('UPDATE jobs SET coverage_ack = ? WHERE id = ?').run(opts.ack, id);
    event(db, id, 'state', retestOf ? 'retest queued with the same approved checks' : opts.noCharge ? 'queued (free website preview: requirement checks held back, no credit used)' : 'queued');
    return id;
  });
}

/** Repeat an earlier inspection exactly: its own plan row (the frozen checks, requirement versions, assertions, expected
 *  values and test facts), with the project's current permission, which must still cover the plan. No AI runs: an
 *  AI-assisted inspection is repeated as its executed checks. Charged like a retest of the original. */
function repeatJob(db: Db, p: { id: string; org_id: string; origin: string }, grant: ScopeGrant, userId: string, of: string, useInspection = false, expect?: { kind: string; entitlementId: string | null; left?: number | null }): string {
  const src = db.prepare('SELECT id, plan_id, retest_of, repeat_of FROM jobs WHERE id = ? AND project_id = ?').get(of, p.id) as { id: string; plan_id: string; retest_of: string | null; repeat_of: string | null } | undefined;
  if (!src) throw new HttpError(404, 'There is no such inspection.');
  const plan = JSON.parse((db.prepare('SELECT plan_json FROM plans WHERE id = ?').get(src.plan_id) as { plan_json: string }).plan_json) as InspectionPlan;
  try { validatePlan(plan, grant); } catch (e) { throw new HttpError(409, `The current permission no longer covers these checks (${(e as Error).message.slice(0, 120)}). Use "Check again with latest requirements".`); }
  const root = chainRoot(db, src.id)?.id ?? src.id;
  if (expect) staleTerms(decideCharge(db, p.org_id, p.origin, plan, src.id, p.id, { useInspection }), expect);
  const charge = chargeFor(db, p.org_id, p.origin, plan, src.id, p.id, { useInspection });
  if (expect && (expect.kind !== charge.kind || expect.entitlementId !== charge.entitlementId)) throw new HttpError(409, 'The cost of this retest changed since you reviewed it. Nothing was charged. Review it again.');
  const id = newId();
  db.prepare(`INSERT INTO jobs (id, org_id, project_id, plan_id, grant_id, grant_version, retest_of, repeat_of, state, created_by, created_at, entitlement_id, product_id, mode, charge_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, 'approved', ?)`)
    .run(id, p.org_id, p.id, src.plan_id, grant.id, grant.version, root, src.id, userId, now(), charge.entitlementId, charge.productId, charge.entitlementId ? charge.kind : null);
  event(db, id, 'state', `repeat of ${src.id} queued: the same frozen checks (plan ${src.plan_id.slice(0, 6)}), no AI`);
  return id;
}

const REPORT_V = createHash('sha256').update(REPORT_CSS).digest('hex').slice(0, 10);
const reportLang = (c: Ctx): Lang => { const q = c.url.searchParams.get('lang'); return q === 'mn' || q === 'en' ? q : c.lang; };
/** The signed-in part of the next plan: only with the buyer's signed-in permission and an eligible target. */
export const signedInFor = (db: Db, cfg: Config, p: { id: string; origin: string; org_id: string }, grant: ScopeGrant, retestOf: string | null = null): { access: RoleAccess[]; requirements: Requirement[]; api?: { base: string; origin?: string; checks: ApiCheck[]; expectations?: ApiExpectation[] }; source?: SourcePlan; held: boolean } => {
  const c = { db, cfg };
  const a = grant.actionClass !== 'passive' && authEligible(c.db, c.cfg, p.origin) ? accessPlan(c.db, p.id) : { access: [] as RoleAccess[], requirements: [] as Requirement[] };
  // read-only API checks approved by the buyer (the ones that need the key only with an active key on an eligible target)
  const b = apiPlanFor(c.db, c.cfg, p);
  // the plan catalog caps roles and API checks (the synthetic demo is always free)
  const prod = runProduct(c.db, p.org_id, p.id, retestOf);   // an included retest keeps its purchased limits
  const lim = targetApproval(c.db, p.origin)?.kind === 'synthetic' ? null : prod.limits;
  const access = lim ? a.access.slice(0, lim.testRoles) : a.access;
  const roles = new Set(access.map((x) => x.role));
  const api = b.api && (!lim || lim.apiChecks) ? { ...b.api, checks: lim ? b.api.checks.slice(0, lim.apiChecks) : b.api.checks } : undefined;
  const reqs = [...a.requirements.filter((r) => !r.accessCheck || roles.has(r.accessCheck.role)), ...b.requirements.map((r) => (r.method === 'api' ? { ...r, apiChecks: (r.apiChecks ?? []).filter((id) => api?.checks.some((x) => x.id === id)) } : r))];
  // source review is part of the Contract Inspection (always allowed on synthetic targets)
  const s = sourcePlanFor(c.db, p.id); const srcOk = !!s.source && (!lim || prod.features.source);
  const srcLim = prod.limits;
  return { access, requirements: [...reqs, ...(srcOk ? s.requirements : [])], ...(api ? { api } : {}), ...(srcOk ? { source: { ...s.source!, ...(lim ? { limits: { files: srcLim.sourceFiles, mb: srcLim.repositoryMb } } : {}) } } : {}), held: access.length < a.access.length || (b.api?.checks.length ?? 0) > (api?.checks.length ?? 0) || (!!s.source && !srcOk) };
};
export const demoOffer = (c: Ctx) => (c.cfg.vault ? `<div class="demo-offer"><p><strong>${c.l('Not ready to use your own software?', 'Өөрийн програмаар эхлэхэд бэлэн биш үү?')}</strong> ${c.l('Try a full inspection, including signed-in checks, on a fictional clinic app with known problems.', 'Мэдэгдэж буй алдаатай зохиомол эмнэлгийн апп дээр нэвтэрсэн хэсгийн шалгалт бүхий бүрэн шалгалтыг туршаад үзээрэй.')}</p>${post('/demo', c.token, button(c.l('Try the demo app', 'Демо апп турших'), 'btn ghost'))}</div>` : '');
function gate(c: Ctx, origin: string) {
  if (!targetAllowed(c.db, c.cfg, origin)) throw new HttpError(403, 'This website is waiting for approval. You will get an email when it is approved.');
  if (executionPaused(c.db)) throw new HttpError(503, 'Inspections are paused for maintenance. Try again later.');
}
export function audit(c: Ctx, orgId: string | null, action: string, target: string) { c.db.prepare('INSERT INTO audit (org_id, user_id, action, target, at) VALUES (?, ?, ?, ?, ?)').run(orgId, c.user?.id ?? null, action, target.slice(0, 300), now()); }
async function sendVerify(c: Ctx, userId: string, email: string) {
  const t = issueEmailToken(c.db, userId, email, 'verify');
  await deliver(c.db, c.cfg.mailer, c.lang === 'mn'
    ? branded({ kind: 'verify', to: email, subject: 'Tengvori имэйлээ баталгаажуулна уу', preheader: 'Бүртгэлээ дуусгахын тулд имэйлээ баталгаажуулна уу.', heading: 'Имэйлээ баталгаажуулна уу.', paragraphs: ['Бүртгэлээ дуусгахын тулд имэйлээ баталгаажуулна уу.'], cta: { label: 'Имэйл баталгаажуулах', url: `${c.cfg.baseUrl}/verify#${t}` }, note: 'Холбоос нэг удаа, 24 цагийн турш ажиллана. Хэрэв та Tengvori бүртгэл үүсгээгүй бол энэ мессежийг үл тоомсорлоно уу.', footer: 'Account notification' })
    : branded({ kind: 'verify', to: email, subject: 'Verify your Tengvori email', preheader: 'Confirm your email to finish setting up your account.', heading: 'Verify your email.', paragraphs: ['Confirm your email to finish setting up your account.'], cta: { label: 'Verify email address', url: `${c.cfg.baseUrl}/verify#${t}` }, note: 'The link works once, for 24 hours. If you did not create a Tengvori account, ignore this message.', footer: 'Account notification' }));
}
export { hashPassword };

/** The stored report with its appended corrections (the stored report itself is never changed). */
export function withCorrections(db: Db, jobId: string, r: ReportModel): ReportModel {
  const rows = db.prepare('SELECT kind, reason, reason_mn, at, superseded_by FROM report_corrections WHERE job_id = ? ORDER BY at').all(jobId) as { kind: 'withdrawn' | 'corrected'; reason: string; reason_mn: string | null; at: string; superseded_by: string | null }[];
  return applyReview(db, jobId, rows.length ? { ...r, corrections: rows.map((x) => ({ kind: x.kind, reason: x.reason, at: x.at, ...(x.reason_mn ? { reasonMn: x.reason_mn } : {}), ...(x.superseded_by ? { supersededBy: x.superseded_by } : {}) })) } : r);
}

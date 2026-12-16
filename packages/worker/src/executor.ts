// Browser executor (Playwright). Runs ONLY the closed step vocabulary from an approved plan; every request (navigation,
// redirect, sub-resource) passes the scope policy first. Records observations and evidence; decides nothing.
// Level B: signs in as each test role (credentials arrive per job and never leave this process), checks which pages each
// role can and cannot open, and runs the website checks on signed-in pages. Read-only grants block every request that
// could change data after sign-in; test-environment grants record such requests for the developer's clean-up. A second
// sign-in step or a CAPTCHA is reported for a person to handle; it is never bypassed. Secrets are masked in screenshots
// and removed from every recorded string.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { chromium, type APIResponse, type BrowserContext, type Locator as PwLocator, type Page, type Route } from 'playwright';
import { evaluate, selectPath, CONFIRMATION_WORDING, DESTRUCTIVE, DUPLICATE_WORDING, NOT_CONFIRMATION, PROOF_PATH, authorizeWrite, changesData, checkUrl, controlRequestProblem, grantedControl, proofProblem, requestMatches, stateChangingGet, type ControlGrant, digest, validateJson, validatePlan, type AccessObservation, type ApiCheck, type ApiObservation, type CaseObservation, type EvidenceObject, type InspectionPlan, type Locator, type Observations, type PageControl, type PageObservation, type RecordWatch, type RoleAccess, type ScopeGrant, type SignInObservation, type SourceObservation, type StepObservation, type TestCase } from '@tengvori/core';
import { reviewSource } from './source.js';
import { directFetch, proxyFetch, type FetchLike, type ProxyConfig } from './proxyfetch.js';
import { blockSignature } from './broker.js';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const NAV_TIMEOUT = 15_000, STEP_TIMEOUT = 8_000;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const DENIAL = /(access denied|not authori[sz]ed|forbidden|permission denied|you do not have (access|permission)|you don't have (access|permission)|хандах эрхгүй|эрх байхгүй|хандах боломжгүй)/i;
const SECOND_STEP = /(verification code|authenticator|two-factor|2-step|two-step|one-time code|6-digit code|security code|баталгаажуулах код|нэг удаагийн код)/i;
const CAPTCHA = 'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile';
const SIGN_OUT = /(log-?out|sign-?out|logoff|exit-session)/i;

export interface Credential { role: string; username: string; password: string }
export interface JobInput {
  jobId?: string; grant: ScopeGrant; plan: InspectionPlan; startUrl: string; evidenceDir: string;
  /** checked before every action; returning true stops the job (revocation, Stop button) */
  shouldStop?: () => boolean;
  /** test-account secrets for this job only (decrypted by the control plane, held in memory here) */
  credentials?: Credential[];
  /** API credential for this job only (a header name and value), sent only with checks marked 'with' */
  apiAuth?: { header: string; value: string };
  /** short-lived read-only repository token for this job's source review, and the API it is valid for */
  sourceAccess?: { apiBase: string; token: string };
  /** GitHub could not be reached when the job started (phase 2): reported as our side, not as missing access */
  sourceUnavailable?: string;
  /** the egress broker for this job (all browser and tool traffic goes through it); absent only in local tests */
  proxy?: ProxyConfig;
  /** value of the approved state-reset hook's header for this job only (never in the plan) */
  stateToken?: string;
  /** bounded capture (C24, run 3): asked before each screenshot is written, with its size; false = not kept (allowance full) */
  admitEvidence?: (bytes: number) => boolean;
}

/** Visible controls and headings with their accessible names (runs in the page). Tiny or hidden text is skipped. */
const CONTROLS = (): PageControl[] => {
  const vis = (e: Element) => { const r = (e as HTMLElement).getBoundingClientRect(); const st = getComputedStyle(e); return r.width > 2 && r.height > 2 && st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0' && parseFloat(st.fontSize || '16') >= 6; };
  const clean = (t: string | null | undefined) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const labelOf = (e: Element) => { const id = e.getAttribute('id'); const l = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null; const wrap = e.closest('label'); return clean(e.getAttribute('aria-label') || l?.textContent || (wrap ? [...wrap.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ') : '') || e.getAttribute('placeholder') || e.getAttribute('name')); };
  const out: PageControl[] = [];
  for (const e of document.querySelectorAll('a[href],button,input,select,textarea,h1,h2,h3,[role=alert],[role=status],[data-testid]')) {
    if (out.length >= 80) break; if (!vis(e)) continue;
    const tag = e.tagName.toLowerCase(), type = (e.getAttribute('type') || '').toLowerCase(), testId = e.getAttribute('data-testid') || undefined;
    let role = e.getAttribute('role') || '', name = '';
    if (tag === 'input' && type === 'hidden') continue;
    if (tag === 'a') { role ||= 'link'; name = clean(e.getAttribute('aria-label') || e.textContent); }
    else if (tag === 'button' || (tag === 'input' && (type === 'submit' || type === 'button'))) { role ||= 'button'; name = clean(e.getAttribute('aria-label') || e.textContent || (e as HTMLInputElement).value); }
    else if (tag === 'input' || tag === 'textarea') { // the implicit ARIA role (HTML-AAM): a number field is a spinbutton, not a textbox (2026-12-12 eval: every fill of a quantity timed out)
      role ||= type === 'checkbox' ? 'checkbox' : type === 'radio' ? 'radio' : type === 'number' ? 'spinbutton' : type === 'range' ? 'slider' : type === 'search' ? 'searchbox' : 'textbox'; name = labelOf(e); }
    else if (tag === 'select') { role ||= 'combobox'; name = labelOf(e); }
    else if (/^h[1-3]$/.test(tag)) { role ||= 'heading'; name = clean(e.textContent); }
    else { role ||= 'generic'; name = clean(e.textContent); }
    if (!name && !testId) continue;
    const form = e.closest('form')?.getAttribute('action') || undefined;
    out.push({ role, name, ...(['textbox', 'spinbutton', 'searchbox', 'slider', 'combobox', 'checkbox', 'radio'].includes(role) ? { label: name } : {}), ...(testId ? { testId } : {}), ...(form ? { form } : {}) });
  }
  return out;
};

/** Readable page text (at most 1500 characters) for planning; hidden, transparent and tiny text is skipped. */
const VISIBLE_TEXT = (): string => {
  const parts: string[] = []; let n = 0;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = w.nextNode(); node && n < 1500; node = w.nextNode()) {
    const el = node.parentElement; if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(el.tagName)) continue;
    const st = getComputedStyle(el); const r = el.getBoundingClientRect();
    if (st.visibility === 'hidden' || st.display === 'none' || st.opacity === '0' || parseFloat(st.fontSize || '16') < 6 || r.width < 2 || r.height < 2) continue;
    const t = (node.textContent ?? '').replace(/\s+/g, ' ').trim(); if (!t) continue;
    parts.push(t); n += t.length + 1;
  }
  return parts.join(' ').slice(0, 1500);
};

/** Message regions: where an application answers an action (status, alert, dialog, live region). */
const ANSWER_SEL = '[role=status],[role=alert],[role=alertdialog],[aria-live]:not([aria-live=off]),output,dialog[open],[role=dialog]';
/** Read-only watcher installed in a case that checks for a confirmation: records message-region text as it appears, so
 *  a message that vanishes before the check is still seen. It changes nothing on the page. */
const LIVE_WATCH = `(() => { if (window.__tvLive) return; window.__tvLive = []; const SEL = ${JSON.stringify(ANSWER_SEL)};
  const put = (r) => { const t = (r.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 200); if (t && window.__tvLive.length < 100 && !window.__tvLive.some((x) => x.text === t)) window.__tvLive.push({ via: r.getAttribute('role') || r.tagName.toLowerCase(), text: t }); };
  const rec = (n, deep) => { const el = n && (n.nodeType === 1 ? n : n.parentElement); if (!el || !el.closest) return; const r = el.closest(SEL); if (r) return put(r); if (deep && el.querySelectorAll) el.querySelectorAll(SEL).forEach(put); };
  new MutationObserver((ms) => { for (const m of ms) { rec(m.target, false); m.addedNodes.forEach((a) => rec(a, true)); } }).observe(document, { subtree: true, childList: true, characterData: true }); })()`;
/** What the page answers with now: visible message regions, text blocks outside rows, lists, tables and navigation, and
 *  the main heading (compared before and after an action). */
const ANSWERS = (sel: string): { regions: { via: string; text: string }[]; blocks: string[]; heading: string; url: string } => {
  const shown = (e: Element) => { const r = e.getBoundingClientRect(); const st = getComputedStyle(e); return r.width > 1 && r.height > 1 && st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0'; };
  const clean = (t: string | null | undefined) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const regions = [...document.querySelectorAll(sel)].filter(shown).map((e) => ({ via: e.getAttribute('role') ?? e.tagName.toLowerCase(), text: clean((e as HTMLElement).innerText) })).filter((x) => x.text);
  const blocks = new Set<string>();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = w.nextNode(); node && blocks.size < 300; node = w.nextNode()) {
    const el = node.parentElement; if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(el.tagName) || !(node.textContent ?? '').trim()) continue;
    if (el.closest('tr, li, [role=row], [role=listitem], table, ul, ol, nav, header, footer, button, a, select, option')) continue;
    const b = el.closest('p, h1, h2, h3, h4, h5, h6, div, section, article, main, form, blockquote, dd, dt, figcaption, label') ?? el;
    if (shown(b)) { const t = clean((b as HTMLElement).innerText); if (t) blocks.add(t); }
  }
  return { regions, blocks: [...blocks], heading: clean((document.querySelector('h1') as HTMLElement | null)?.innerText ?? document.title), url: location.href };
};
/** Text of every row, list item or card that mentions `row` (the same elements a textInRow check reads), in order,
 *  without the words of its buttons and fields: "Confirm Visit Alpha" on a button is not the row's state (run 3
 *  benchmark: the action's own label made the promised state "Confirmed" look present before the action). */
const ROW_TEXT = (row: string): string => [...document.querySelectorAll('tr, li, [role=row], [role=listitem], article, dd, p')]
  .map((e) => { const c = e.cloneNode(true) as HTMLElement; c.querySelectorAll('button, input, select, textarea, [role=button]').forEach((x) => x.remove()); return (c.textContent ?? '').replace(/\s+/g, ' ').trim(); })
  .filter((t) => t.includes(row)).slice(0, 20).join(' | ');
type Answer = { via: string; text: string };
/** A word's stem (first 4–5 letters) appears in the text: "taken" in "Taken", "booked" in "Booked by you". */
const stemIn = (text: string, word: string) => { const w = word.toLowerCase().normalize('NFKC'); const stem = w.slice(0, Math.min(w.length, /[а-яөүё]/.test(w) ? 4 : 5)); return stem.length >= 3 && text.toLowerCase().normalize('NFKC').includes(stem); };
/** Record-like tokens (times, numbers) a control or a message names: "Book 10:00" → ["10:00"]. */
const recordTokens = (s: string): string[] => [...(s.match(/\b\d{1,2}:\d{2}\b|\b\d+\b/g) ?? [])];
const confirmsAction = (t: string) => { const l = t.toLowerCase(); return CONFIRMATION_WORDING.some((w) => l.includes(w)) && !NOT_CONFIRMATION.some((w) => l.includes(w)); };
const refuses = (t: string) => { const l = t.toLowerCase(); return NOT_CONFIRMATION.some((w) => l.includes(w)); };
/** A refusal that says the record is taken or repeated (run 4 P0); a generic error page never is one. */
const refusesDuplicate = (t: string) => { const l = t.toLowerCase(); return DUPLICATE_WORDING.some((w) => l.includes(w)); };
/** Why a data-changing request did not go through (run 4 P0): only a business answer (400/409/422) can be a refusal;
 *  authentication, permission, rate limits, server and infrastructure errors and network failures never are. */
type Failure = 'business' | 'auth' | 'permission' | 'rate_limit' | 'app_error' | 'infrastructure' | 'network' | 'other';
const failureOf = (status: number | null): Failure => status === null ? 'network' : status === 401 ? 'auth' : status === 403 ? 'permission' : status === 429 ? 'rate_limit'
  : status === 502 || status === 503 || status === 504 ? 'infrastructure' : status >= 500 ? 'app_error' : status === 400 || status === 409 || status === 422 ? 'business' : 'other';
const FAILURE_TEXT: Record<Failure, string> = { business: 'a business answer', auth: 'an authentication failure', permission: 'a permission failure', rate_limit: 'rate limiting',
  app_error: 'an application error', infrastructure: 'an infrastructure failure', network: 'a network failure (no answer)', other: 'an unexpected answer' };
/** Records in a JSON answer (every object inside an array, depth ≤ 6, at most 5000) whose fields equal every identifying
 *  value (trimmed, case-insensitive); their ids when the id field is present. */
type RecordCount = { count: number; ids: string[] };
export function matchRecords(body: unknown, w: RecordWatch): RecordCount {
  const found: Record<string, unknown>[] = [];
  const walk = (x: unknown, d: number) => {
    if (d > 6 || found.length >= 5000 || !x || typeof x !== 'object') return;
    if (Array.isArray(x)) { for (const e of x) { if (e && typeof e === 'object' && !Array.isArray(e)) found.push(e as Record<string, unknown>); walk(e, d + 1); } }
    else for (const v of Object.values(x)) walk(v, d + 1);
  };
  walk(body, 0);
  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
  const hits = found.filter((r) => Object.entries(w.match).every(([k, v]) => k in r && norm(r[k]) === norm(v)));
  const idf = w.idField ?? 'id';
  return { count: hits.length, ids: hits.map((r) => r[idf]).filter((v) => v !== undefined && v !== null).map((v) => String(v).slice(0, 60)) };
}
/** A short "label: value" display ("Status: Booked", "Төлөв: Захиалсан"): the state of a record, not a message about an action. */
const statusLabel = (t: string) => /^[^\s:：]{1,24}(?:\s[^\s:：]{1,24}){0,2}\s*[:：]\s*\S{1,24}(?:\s\S{1,24}){0,2}$/u.test(t.trim());
/** Everything new the page said after one action (message regions seen now or while it ran, text outside rows and lists,
 *  the heading of a new page), about the acted record ("Booked 11:00" after pressing "Book 10:00" is about another one). */
function newTexts(pre: ReturnType<typeof ANSWERS>, post: ReturnType<typeof ANSWERS>, live: Answer[], acted = ''): Answer[] {
  const before = new Set([...pre.regions.map((r) => r.text), ...pre.blocks]);
  const out: Answer[] = [...post.regions, ...live].filter((r) => !before.has(r.text));
  for (const b of post.blocks) if (!before.has(b)) out.push({ via: 'new text on the page', text: b });
  if (post.url !== pre.url && post.heading !== pre.heading) out.push({ via: 'heading of the page reached', text: post.heading });
  // times are compared with times and other numbers with numbers: "Request #57" is not about another time than 09:00
  const mine = recordTokens(acted);
  const kinds = (ts: string[]) => [ts.filter((x) => x.includes(':')), ts.filter((x) => !x.includes(':'))];
  const aboutThis = (t: string) => { const theirs = kinds(recordTokens(t)), ours = kinds(mine); return theirs.every((th, k) => !ours[k]!.length || !th.length || th.some((x) => ours[k]!.includes(x))); };
  return out.filter((a, i) => out.findIndex((x) => x.text === a.text) === i && aboutThis(a.text));
}
/** The application's confirmation of one action (run 3, founder decision: stricter): something new after the action,
 *  about the acted record, in words that say the action went through, and not a status label. `other` is what appeared
 *  but is not a confirmation (a label, a neutral message): it makes the check undecided, never a pass. Refusals and
 *  errors are neither. */
function answersOf(pre: ReturnType<typeof ANSWERS>, post: ReturnType<typeof ANSWERS>, live: Answer[], acted = ''): Answer[] & { other: Answer[] } {
  const all = newTexts(pre, post, live, acted).filter((a) => !refuses(a.text));
  const yes = all.filter((a) => confirmsAction(a.text) && !statusLabel(a.text));
  // new text outside message regions is ordinary page content ("Opening hours: 9 to 5") unless it uses confirming words
  // (a plain "Status: Booked"); message regions and headings are always offered as answers
  const other = all.filter((a) => !yes.includes(a) && (a.via !== 'new text on the page' || confirmsAction(a.text)));
  return Object.assign(yes, { other });
}

/** Errors that come from the egress broker or the proxy path, not from the inspected site. */
const PROXY_REFUSED = /ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY_CONNECTION_FAILED|ERR_PROXY_AUTH|ERR_NO_SUPPORTED_PROXIES|407 \(Proxy Authentication Required\)/;

export async function runJob(input: JobInput): Promise<Observations> {
  const { grant, plan, evidenceDir } = input;
  validatePlan(plan, grant);
  const start = checkUrl(grant, input.startUrl, 'navigation');
  if (!start.allowed) throw new Error(`start URL refused: ${start.reason}`);
  mkdirSync(evidenceDir, { recursive: true });
  const jobId = input.jobId ?? randomUUID();
  const startedAt = new Date().toISOString();
  const deadline = Date.now() + grant.maxMinutes * 60_000;
  const evidence: EvidenceObject[] = [];
  const blockedByPage = new Map<Page, string[]>();
  /** pages on which a read-only grant stopped a data-changing request (their resulting script errors are ours) */
  const writesBlockedOn = new Set<Page>();
  const writesBlocked: { method: string; url: string; why?: string }[] = []; const sideEffects: { method: string; url: string; at: string }[] = [];
  /** a granted test-environment control being pressed: only its one approved request may change data meanwhile */
  let pressing: { g: ControlGrant; used: boolean; violation: string | null; call: { method: string; url: string } | null } | null = null;
  const pressCount = new Map<string, number>();
  /** approved data changes sent so far, per write grant (each grant has a per-inspection count) */
  const writeUse = new Map<string, number>(); const writesUsed: { grant: string; method: string; url: string; at: string }[] = [];
  /** external test environments: why the environment proof failed (null = verified or not required) */
  let envProblem: string | null = null; let envProof: Observations['environmentProof'];
  let requests = 0, steps = 0, stopReason = 'completed';
  /** path of the sign-in page while a sign-in is in progress, otherwise empty */
  let signingIn = '';
  const stop = (why: string) => { if (stopReason === 'completed') stopReason = why; };
  const live = () => {
    if (input.shouldStop?.()) stop('stopped by user');
    else if (grant.revoked || Date.parse(grant.expiresAt) <= Date.now()) stop('grant revoked or expired');
    else if (Date.now() > deadline) stop('time budget exhausted');
    return stopReason === 'completed';
  };
  const origin = new URL(input.startUrl).origin;

  // Chromium's own sandbox stays on (in production the worker runs under gVisor, where it works without host changes)
  // even loopback goes through the broker, except the built-in demo app that runs inside this sandbox
  const demoLoopback = process.env.TENGVORI_DEMO === '1' && !!grant.allowLoopback && grant.environment === 'local_fixture';
  // Playwright forces loopback through the proxy unless the bypass names a loopback host, so the demo names 127.0.0.1
  // explicitly (other loopback ports stay refused by the grant's route check); everything else keeps '<-loopback>'
  const browser = await chromium.launch({ headless: true, chromiumSandbox: process.env.TENGVORI_CHROMIUM_SANDBOX !== '0', ...(input.proxy ? { proxy: { server: input.proxy.server, username: input.proxy.username, password: input.proxy.password, bypass: demoLoopback ? '127.0.0.1' : '<-loopback>' } } : {}) });
  const netFetch: FetchLike = input.proxy ? proxyFetch(input.proxy) : directFetch;
  // an external test environment proves, on every run, that it is the environment the grant names: it publishes this
  // project's token at a well-known address. Until it does, no approved data change or control is used (read-only).
  if (grant.actionClass === 'synthetic_staging' && (grant.writes?.length || grant.controls?.length)) {
    if (grant.environment === 'staging') {
      const token = grant.environmentProof?.token;
      if (!token) envProblem = 'no proof token was issued for this environment';
      else {
        try { requests++; const r = await netFetch(new URL(PROOF_PATH, origin).href, { method: 'GET', timeoutMs: 15_000 }); envProblem = proofProblem(await r.text(), r.status, token); }
        catch { envProblem = proofProblem(null, null, token); }
      }
      envProof = envProblem ? { state: 'failed', detail: envProblem } : { state: 'verified', detail: `${PROOF_PATH} carries this project's token` };
    } else envProof = { state: 'not_required', detail: 'synthetic test application on the inspection machine' };
  }
  const browserName = `chromium ${browser.version()}`;
  const newContext = async (storageState?: Awaited<ReturnType<BrowserContext['storageState']>>): Promise<BrowserContext> => {
    const ctx = await browser.newContext({ ...(grant.environment === 'local_fixture' && grant.allowLoopback ? { ignoreHTTPSErrors: true } : {}), acceptDownloads: false, serviceWorkers: 'block', viewport: { width: 1366, height: 900 }, locale: 'en-US', ...(storageState ? { storageState } : {}) });
    await ctx.route('**/*', async (route) => {
      const req = route.request();
      const kind = req.isNavigationRequest() ? 'navigation' : 'asset';
      const d = checkUrl(grant, req.url(), kind);
      const pg = req.frame()?.page();
      if (!d.allowed || ++requests > grant.maxRequests) {
        if (requests > grant.maxRequests) stop('request budget exhausted');
        if (pressing && !SAFE_METHODS.has(req.method())) pressing.violation ??= `${req.method()} outside the authorised scope`;
        if (pg) { const l = blockedByPage.get(pg) ?? []; l.push(req.url().slice(0, 200)); blockedByPage.set(pg, l); }
        return route.abort('blockedbyclient');
      }
      // data-changing requests to any other origin (payment providers, mail or messaging services, trackers) never leave
      if (!SAFE_METHODS.has(req.method()) && d.kind !== 'target') {
        writesBlocked.push({ method: req.method(), url: req.url().slice(0, 200) });
        if (pg) writesBlockedOn.add(pg);
        if (pressing) pressing.violation ??= `${req.method()} to another website`;
        return route.abort('blockedbyclient');
      }
      const unsafe = !SAFE_METHODS.has(req.method()) && d.allowed && d.kind === 'target';
      /** refuse a request that would (or could) change data; inside a check, the check is unconfirmed (never a finding) */
      const refuse = (why: string) => {
        const what = `${req.method()} ${new URL(req.url()).pathname}`.slice(0, 120);
        writesBlocked.push({ method: req.method(), url: req.url().slice(0, 200), why: why.slice(0, 200) }); if (pg) writesBlockedOn.add(pg);
        if (current && grant.actionClass === 'synthetic_staging') { stateLog.unknownWrites.push(`${what}: ${why}`.slice(0, 240)); current.unknownWrite ??= `${what} (${why})`.slice(0, 240); }
        return route.abort('blockedbyclient');
      };
      // GET is not assumed harmless: an address that reads as an action (delete, cancel, sign out, …) is never opened
      if (!unsafe && d.allowed && d.kind === 'target' && req.method() === 'GET') { const g = stateChangingGet(req.url()); if (g) return refuse(g); }
      if (unsafe && pressing) {
        const nsProblem = requestMatches(pressing.g, req.method(), req.url()) ? controlRequestProblem(pressing.g, { method: req.method(), url: req.url(), body: req.postData(), contentType: req.headers()['content-type'] ?? '' }) : null;
        if (nsProblem) { pressing.violation ??= `${req.method()} ${new URL(req.url()).pathname}: ${nsProblem}`; return refuse(nsProblem); }
        if (!pressing.used && envProblem === null && requestMatches(pressing.g, req.method(), req.url())) {
          pressing.used = true; pressing.call = { method: req.method(), url: req.url().slice(0, 200) };
          sideEffects.push({ method: req.method(), url: req.url().slice(0, 200), at: new Date().toISOString() });
          return sendChange(route, pg);
        }
        // same label, different operation, or a second request: refused, and the check stops
        pressing.violation ??= `${req.method()} ${new URL(req.url()).pathname}`;
        writesBlocked.push({ method: req.method(), url: req.url().slice(0, 200) });
        if (pg) writesBlockedOn.add(pg);
        return route.abort('blockedbyclient');
      }
      // during sign-in only the sign-in page itself may send data (its form, or its script for single-page apps);
      // a page reached after sign-in that sends data is blocked like any other write
      let loginWrite = false;
      if (unsafe && signingIn) { try { loginWrite = new URL(req.frame().url()).pathname === signingIn; } catch { loginWrite = false; } }
      if (unsafe && !loginWrite) {
        // default deny (directive 2026-12-14 §3): only an approved write grant lets a data change through, only inside a
        // check (never while discovering or crawling), only in a test environment whose proof was verified this run
        if (grant.actionClass !== 'synthetic_staging') return refuse('read-only inspection');
        if (!current) return refuse('data changes are never sent while discovering pages');
        if (envProblem) return refuse(`the test environment is not proven: ${envProblem}`);
        const role = plan.cases.find((x) => x.id === current!.caseId)?.role;
        const dec = authorizeWrite(grant, { method: req.method(), url: req.url(), body: req.postData(), contentType: req.headers()['content-type'] ?? '' }, { ...(role ? { role } : {}) });
        if (!dec.ok) return refuse(dec.why);
        // legacy narrowing: approved write paths of the plan's state hook still have to match as well
        const wp = plan.state?.writablePaths;
        if (wp?.length && !wp.some((p) => new URL(req.url()).pathname.startsWith(p))) return refuse('outside the approved write paths');
        const used = (writeUse.get(dec.grant.id) ?? 0) + 1;
        if (used > dec.grant.maxCount) return refuse(`data change ${dec.grant.id} was already sent the approved ${dec.grant.maxCount} time(s)`);
        writeUse.set(dec.grant.id, used);
        const at = new Date().toISOString();
        writesUsed.push({ grant: dec.grant.id, method: req.method(), url: req.url().slice(0, 200), at });
        sideEffects.push({ method: req.method(), url: req.url().slice(0, 200), at });
        return sendChange(route, pg);
      }
      return route.continue();
    });
    // WebSocket is a channel whose messages cannot be authorised one by one: connections are refused and reported
    await ctx.routeWebSocket(/.*/, (ws) => { writesBlocked.push({ method: 'WEBSOCKET', url: ws.url().slice(0, 200), why: 'WebSocket connections are not supported; their messages could change data' }); void ws.close({ code: 1008, reason: 'refused by the inspection policy' }); });
    // backstop: sendChange never lets the browser follow a redirect of a data change, so a re-sent change seen here came
    // from a channel the route did not handle; it is reported and the check that caused it says nothing
    ctx.on('request', (r) => {
      if (!r.redirectedFrom() || SAFE_METHODS.has(r.method())) return;
      const role = current ? plan.cases.find((x) => x.id === current!.caseId)?.role : undefined;
      const dec = grant.actionClass === 'synthetic_staging' && current ? authorizeWrite(grant, { method: r.method(), url: r.url(), body: r.postData(), contentType: r.headers()['content-type'] ?? '' }, { ...(role ? { role } : {}) }) : { ok: false as const, why: 'no data change is approved here' };
      if (dec.ok) return;
      const what = `${r.method()} ${r.url().slice(0, 120)} after a redirect (${dec.why})`;
      writesBlocked.push({ method: r.method(), url: r.url().slice(0, 200), why: `redirected data change: ${dec.why}`.slice(0, 200) });
      stateLog.unknownWrites.push(what.slice(0, 240)); if (current) current.unknownWrite ??= what.slice(0, 240);
    });
    return ctx;
  };
  /** Send an approved data change without following redirects (route.fetch uses the browser's own proxy, so the egress
   *  policy still applies). A 307/308 would re-send the change to another address: never followed. Any other redirect is
   *  handed to the browser only when its target is in scope and does not read as an action, because GET is not assumed
   *  harmless. Both refusals happen before the browser could act on the redirect (directive 2026-12-14b §3). */
  const sendChange = async (route: Route, pg: Page | undefined): Promise<void> => {
    const req = route.request();
    let resp: APIResponse;
    try { resp = await route.fetch({ maxRedirects: 0 }); } catch { return route.abort('failed'); }
    const loc = resp.headers()['location'];
    if (resp.status() >= 300 && resp.status() < 400 && loc) {
      let to = ''; try { to = new URL(loc, req.url()).href; } catch { to = ''; }
      const why = !to ? 'the redirect address cannot be read'
        : resp.status() === 307 || resp.status() === 308 ? `HTTP ${resp.status()} would re-send the data change to ${new URL(to).pathname}; it was not followed`
        : !checkUrl(grant, to, 'navigation').allowed ? `the redirect leads outside the authorised scope (${to.slice(0, 120)})`
        : stateChangingGet(to);
      if (why) {
        const what = `${req.method()} ${to.slice(0, 120)} after a redirect (${why})`.slice(0, 240);
        writesBlocked.push({ method: req.method(), url: to.slice(0, 200), why: `redirected data change: ${why}`.slice(0, 200) }); if (pg) writesBlockedOn.add(pg);
        stateLog.unknownWrites.push(what); if (current) current.unknownWrite ??= what;
        return route.abort('blockedbyclient');
      }
    }
    return route.fulfill({ response: resp });
  };
  const shoot = async (page: Page, label: string, maskAllInputs = false): Promise<string> => {
    const id = `E${evidence.length + 1}`;
    const file = `${id}-${label.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.png`;
    const buf = await page.screenshot({ fullPage: false, mask: [page.locator(maskAllInputs ? 'input, textarea' : 'input[type=password]')], maskColor: '#17171B' });
    const item: EvidenceObject = { id, kind: 'screenshot', file, sha256: createHash('sha256').update(buf).digest('hex'), url: page.url(), at: new Date().toISOString() };
    if (input.admitEvidence && !input.admitEvidence(buf.length)) { evidence.push({ ...item, gap: 'omitted' }); return id; }
    // all or nothing (run 3): a crash or a full disk never leaves a partial image under the evidence name
    const tmp = join(evidenceDir, `.${file}.${process.pid}.part`);
    try { writeFileSync(tmp, buf); renameSync(tmp, join(evidenceDir, file)); }
    catch { try { rmSync(tmp, { force: true }); } catch { /* gone */ } evidence.push({ ...item, gap: 'write_failed' }); return id; }
    evidence.push(item);
    return id;
  };

  const pages: PageObservation[] = []; const notVisited: string[] = []; const outOfScope: { from: string; to: string }[] = [];
  const signIns: SignInObservation[] = []; const access: AccessObservation[] = []; const api: ApiObservation[] = []; let source: SourceObservation | undefined;
  /** Redirects are not routed by Playwright, so the landing URL is checked after every navigation. */
  const inScope = (u: string) => u === 'about:blank' || checkUrl(grant, u, 'navigation').allowed;
  const sameOrigin = (u: string) => { try { return grant.origins.includes(new URL(u).origin); } catch { return false; } };
  // a refusal marker counts only when it carries this job's signature (a site cannot fake our policy)
  const ourBlock = (u: string, marker: string | undefined) => { if (!marker || !input.proxy) return false; try { const host = new URL(u).host; return ['destination', 'address'].some((r) => marker === blockSignature(input.proxy!.password, host, r as 'destination' | 'address')); } catch { return false; } };
  const stepObs: StepObservation[] = []; const caseObs: CaseObservation[] = [];
  const roleState = new Map<string, Awaited<ReturnType<BrowserContext['storageState']>>>();
  // state management: an approved reset of a controlled test environment before a case whose starting state an earlier
  // action (in this job or an earlier one) may have changed; never a model's decision, never on production (policy)
  const resettable = !!plan.state && !!grant.stateReset;
  const stateLog = { resets: 0, failures: [] as string[], cleanupVerified: null as boolean | null, reauthentications: 0, unknownWrites: [] as string[] };
  /** the case attempt running now (a refused unknown write is attributed to it) */
  let current: CaseObservation | null = null;
  let dirty = true;   // unknown at the start of a job: discovery or an earlier exploration may have changed data
  async function resetState(why: string): Promise<string | null> {
    const sc = plan.state!;
    const url = new URL(sc.resetPath, origin).href; const d = checkUrl(grant, url, 'navigation');
    if (!d.allowed) { stateLog.failures.push(`${why}: ${d.reason}`); return d.reason; }
    if (requests + 2 > grant.maxRequests) { stop('request budget exhausted'); return stopReason; }
    try {
      requests++;
      const r = await netFetch(url, { method: 'POST', headers: sc.tokenHeader && input.stateToken ? { [sc.tokenHeader]: input.stateToken } : {}, timeoutMs: 15_000 });
      if (r.status < 200 || r.status >= 300) throw new Error(`the reset answered HTTP ${r.status}`);
      if (sc.verifyPath) {
        const v = new URL(sc.verifyPath, origin).href; if (!checkUrl(grant, v, 'navigation').allowed) throw new Error('state check outside the scope');
        requests++; const s = await netFetch(v, { method: 'GET', timeoutMs: 15_000 });
        if (s.status < 200 || s.status >= 300) throw new Error(`the state check answered HTTP ${s.status}`);
        // the content must be the approved seed, not merely a 2xx answer
        if (sc.verifyExpect?.length || sc.verifyDigest) {
          const body = await s.text();
          const missing = (sc.verifyExpect ?? []).filter((t) => !body.includes(t));
          if (missing.length) throw new Error(`the state check does not show the approved seed (missing "${missing[0]!.slice(0, 60)}"${missing.length > 1 ? ` and ${missing.length - 1} more` : ''})`);
          if (sc.verifyDigest && createHash('sha256').update(body).digest('hex') !== sc.verifyDigest) throw new Error('the state check does not match the approved seed digest');
        }
      }
      stateLog.resets++; dirty = false;
      // a reset that ends sessions: the test accounts sign in again (two tries each), never bypassed
      if (sc.resetEndsSessions) for (const a of (plan.access ?? []).filter((x) => roleState.has(x.role))) {
        let ok = false;
        for (let k = 0; k < 2 && !ok && live(); k++) { const ctx = await signIn(a, true); if (ctx) { roleState.set(a.role, await ctx.storageState()); await ctx.close(); ok = true; stateLog.reauthentications++; } }
        if (!ok) { roleState.delete(a.role); stateLog.failures.push(`${why}: the ${a.role} test account could not sign in again after the reset`); }
      }
      return null;
    } catch (e) { const m = `${why}: ${(e as Error).message.slice(0, 160)}`; stateLog.failures.push(m); return m; }
  }

  /** Digest of the approved state check's answer (null when it cannot be read): compared around a read-only check. */
  async function stateDigest(): Promise<string | null> {
    const v = plan.state?.verifyPath; if (!v || requests + 1 > grant.maxRequests) return null;
    const url = new URL(v, origin).href; if (!checkUrl(grant, url, 'navigation').allowed) return null;
    try { requests++; const r = await netFetch(url, { method: 'GET', timeoutMs: 15_000 }); return r.status >= 200 && r.status < 300 ? createHash('sha256').update(await r.text()).digest('hex') : null; } catch { return null; }
  }

  /** Bounded same-origin discovery with the Level A observations. Signed-in crawls never follow sign-out links,
   *  links whose address looks destructive, or the sign-in page itself. */
  async function discover(ctx: BrowserContext, startUrl: string, maxPages: number, role?: RoleAccess) {
    const page = await ctx.newPage();
    const queue = [new URL(startUrl).href.split('#')[0]!]; const seen = new Set(queue); let visited = 0;
    while (queue.length && live()) {
      if (pages.length >= grant.maxPages || visited >= maxPages) { notVisited.push(...queue); break; }
      const url = queue.shift()!;
      const consoleErrors: string[] = []; const failed: PageObservation['failedRequests'] = [];
      blockedByPage.set(page, []);
      const third = new Set<string>();
      let brokerRefusedSite = false;
      // passive mixed content (phase 1.6): an https page that asks for http: files, whether or not the browser blocked them
      const mixed: string[] = [];
      const onMixedReq = (r: { url(): string }) => { if (page.url().startsWith('https:') && r.url().startsWith('http:') && mixed.length < 20) mixed.push(r.url().slice(0, 200)); };
      const onMixedLog = (m: { text(): string }) => { const x = m.text().match(/Mixed Content:.*?requested an insecure \w+ '([^']+)'/); if (x && mixed.length < 20) mixed.push(x[1]!.slice(0, 200)); };
      page.on('request', onMixedReq); page.on('console', onMixedLog);
      const onConsole = (m: { type(): string; text(): string }) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT/.test(m.text()) && !PROXY_REFUSED.test(m.text())) consoleErrors.push(m.text().slice(0, 300)); };
      const onRequest = (r: { url(): string }) => { try { const o = new URL(r.url()).origin; if (o !== origin && /^https?:/.test(o)) third.add(o); } catch { /* data: */ } };
      const onPageError = (e: Error) => consoleErrors.push(String(e.message).slice(0, 300));
      const onFailed = (r: { url(): string; failure(): { errorText: string } | null }) => {
        const t = r.failure()?.errorText ?? '';
        // refused by the egress broker: off-site files are the network policy at work; the site itself means our failure
        if (PROXY_REFUSED.test(t)) { if (sameOrigin(r.url())) brokerRefusedSite = true; else blockedByPage.get(page)?.push(r.url().slice(0, 200)); return; }
        if (!/BLOCKED_BY_CLIENT|ERR_ABORTED/.test(t)) failed.push({ url: r.url().slice(0, 200), status: null, reason: t });
      };
      // the broker answers a refused plain-HTTP request itself (403 + x-tengvori-blocked); that response is our policy, not the site
      let brokerBlockedHttp = 0;
      const onResponse = (r: { url(): string; status(): number; headers(): Record<string, string>; request(): { isNavigationRequest(): boolean } }) => {
        if (r.status() === 407 || ourBlock(r.url(), r.headers()['x-tengvori-blocked'])) {
          if (sameOrigin(r.url())) brokerRefusedSite = true; else { blockedByPage.get(page)?.push(r.url().slice(0, 200)); if (r.status() !== 407) brokerBlockedHttp++; }
          return;
        }
        if (r.status() >= 400 && !r.request().isNavigationRequest()) failed.push({ url: r.url().slice(0, 200), status: r.status(), reason: 'http' });
      };
      const off = () => { page.off('console', onConsole); page.off('pageerror', onPageError); page.off('requestfailed', onFailed); page.off('response', onResponse); page.off('requestfinished', onRequest); };
      page.on('console', onConsole); page.on('pageerror', onPageError); page.on('requestfailed', onFailed); page.on('response', onResponse); page.on('requestfinished', onRequest);
      let status: number | null = null; let headers: Record<string, string> = {};
      try {
        const resp = await page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT });
        status = resp?.status() ?? null; headers = resp ? await resp.allHeaders() : {};
        await page.waitForTimeout(300);
      } catch (e) { const m = (e as Error).message.split('\n')[0]!; if (PROXY_REFUSED.test(m)) brokerRefusedSite = true; else consoleErrors.push(`navigation failed: ${m}`); }
      // our network path failed for the site itself: that is not evidence about the site; stop and report our error
      // any refused request to the site itself makes this page's observation unreliable (07:32 and 11:59 UTC incidents)
      if (brokerRefusedSite) { off(); stop('the inspection network refused the connection to the site (Tengvori error)'); break; }
      // Chromium logs each refused off-site file as a console error; those lines are our policy at work
      for (let i = consoleErrors.length - 1; i >= 0 && brokerBlockedHttp > 0; i--) if (/^Failed to load resource: the server responded with a status of 403/.test(consoleErrors[i]!)) { consoleErrors.splice(i, 1); brokerBlockedHttp--; }
      const finalUrl = page.url();
      if (!inScope(finalUrl)) {
        outOfScope.push({ from: url, to: finalUrl.slice(0, 200) });
        await page.goto('about:blank').catch(() => null);
        off(); continue;
      }
      visited++;
      const info = await page.evaluate(() => ({ title: document.title, lang: document.documentElement.lang, links: [...document.querySelectorAll('a[href]')].map((a) => (a as HTMLAnchorElement).href) })).catch(() => ({ title: '', lang: '', links: [] as string[] }));
      const controls = await page.evaluate(CONTROLS).catch(() => [] as PageControl[]);
      const visibleText = await page.evaluate(VISIBLE_TEXT).catch(() => '');
      const overflow: PageObservation['overflow'] = [];
      for (const vp of plan.websiteCheck.viewports) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const sw = await page.evaluate(() => document.documentElement.scrollWidth).catch(() => 0);
        if (sw > vp.width + 1) overflow.push({ viewport: vp.name, scrollWidth: sw, width: vp.width });
      }
      await page.setViewportSize({ width: 1366, height: 900 });
      let axe: PageObservation['axe'] = [];
      try {
        await page.evaluate(AXE);
        axe = await page.evaluate(async () => { const r = await (window as unknown as { axe: { run(o: unknown): Promise<{ violations: { id: string; impact: string; help: string; nodes: unknown[] }[] }> } }).axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] }, resultTypes: ['violations'] }); return r.violations.map((v) => ({ id: v.id, impact: v.impact ?? 'minor', help: v.help, nodes: v.nodes.length })); });
      } catch { /* page navigated or blocked script; recorded as no axe data */ }
      const ev = await shoot(page, `${role ? role.role + '-' : ''}${new URL(finalUrl).pathname || 'home'}`).catch(() => null);
      off();
      // a request we blocked surfaces in the page as a failed fetch: that is the inspection's doing, not a site error
      const ownErrors = writesBlockedOn.has(page) ? consoleErrors.filter((e) => !/(Failed to fetch|NetworkError when attempting to fetch|Load failed|ERR_BLOCKED_BY_CLIENT)/i.test(e)) : consoleErrors;
      writesBlockedOn.delete(page);
      page.off('request', onMixedReq); page.off('console', onMixedLog);
      pages.push({ ...(mixed.length ? { mixedContent: [...new Set(mixed)] } : {}), url: finalUrl, status, title: info.title, lang: info.lang, consoleErrors: ownErrors, failedRequests: failed, blockedRequests: [...new Set(blockedByPage.get(page) ?? [])], thirdPartyOrigins: [...third].sort(), controls, visibleText, overflow, axe, headers: pickHeaders(headers), links: [...new Set(info.links)].slice(0, 200), evidence: ev ? [ev] : [], ...(role ? { role: role.role } : {}) });
      for (const l of info.links) {
        let n: URL; try { n = new URL(l); } catch { continue; }
        n.hash = '';
        if (n.origin !== origin || n.href.length > 300 || seen.has(n.href) || /\.(pdf|zip|exe|dmg|apk|mp4|jpg|png|svg)$/i.test(n.pathname)) continue;
        if (role && (SIGN_OUT.test(n.pathname) || DESTRUCTIVE.test(decodeURIComponent(n.pathname + n.search)) || n.pathname === role.loginPath)) continue;
        if (!checkUrl(grant, n.href, 'navigation').allowed) continue;
        seen.add(n.href); queue.push(n.href);
      }
    }
    await page.close();
  }

  /** Sign in as one role. Returns the signed-in context, or null with the reason recorded. */
  async function signIn(a: RoleAccess, quiet = false): Promise<BrowserContext | null> {
    const cred = input.credentials?.find((c) => c.role === a.role);
    const record = (o: Omit<SignInObservation, 'role'>) => { if (!quiet) signIns.push({ role: a.role, ...o }); };
    if (!cred) { record({ outcome: 'error', detail: 'no test account was supplied for this role', landedOn: '' }); return null; }
    const ctx = await newContext(); const page = await ctx.newPage();
    signingIn = a.loginPath;
    try {
      const url = new URL(a.loginPath, origin).href;
      if (!inScope(url)) { record({ outcome: 'error', detail: 'the sign-in page is outside the authorised scope', landedOn: '' }); await ctx.close(); return null; }
      await page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT });
      if (!inScope(page.url())) { record({ outcome: 'error', detail: 'the sign-in page redirected outside the authorised scope', landedOn: '' }); await ctx.close(); return null; }
      if (await page.locator(CAPTCHA).count()) { record({ outcome: 'captcha', detail: 'a CAPTCHA is shown on the sign-in page', landedOn: page.url(), evidence: await shoot(page, `${a.role}-signin-captcha`, true) }); await ctx.close(); return null; }
      const pw = page.locator('input[type=password]:visible').first();
      if (!(await pw.count())) { record({ outcome: 'no_login_form', detail: 'no password field on the sign-in page', landedOn: page.url(), evidence: await shoot(page, `${a.role}-signin-form`, true) }); await ctx.close(); return null; }
      const user = page.locator('input[autocomplete=username]:visible, input[type=email]:visible, input[name*=user i]:visible, input[name*=email i]:visible, input[name*=login i]:visible, input[type=text]:visible, input:not([type]):visible').first();
      if (await user.count()) await user.fill(cred.username, { timeout: STEP_TIMEOUT });
      await pw.fill(cred.password, { timeout: STEP_TIMEOUT });
      const [after] = await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: NAV_TIMEOUT }).catch(() => null), pw.press('Enter')]);
      await page.waitForTimeout(500);
      if (!inScope(page.url())) { record({ outcome: 'error', detail: 'sign-in redirected outside the authorised scope', landedOn: '' }); await ctx.close(); return null; }
      const body = (await page.innerText('body').catch(() => '')).slice(0, 4000);
      const ev = await shoot(page, `${a.role}-after-signin`, true);
      if ((await page.locator('input[autocomplete=one-time-code]:visible').count()) || SECOND_STEP.test(body)) { record({ outcome: 'second_step_required', detail: 'sign-in asks for a second step', landedOn: page.url(), evidence: ev }); await ctx.close(); return null; }
      if (await page.locator(CAPTCHA).count()) { record({ outcome: 'captcha', detail: 'a CAPTCHA appeared after the password', landedOn: page.url(), evidence: ev }); await ctx.close(); return null; }
      // refused: the answer to the sign-in was 401/403, or the sign-in page says the details were wrong (held-out: a
      // refusal page without a password field was taken for a successful sign-in, and negative checks then passed signed out)
      const refused = (after && [401, 403].includes(after.status())) || (new URL(page.url()).pathname === a.loginPath && WRONG_LOGIN.test(body));
      if (refused) { record({ outcome: 'wrong_credentials', detail: 'the sign-in was refused', landedOn: page.url(), evidence: ev }); await ctx.close(); return null; }
      if ((await page.locator('input[type=password]:visible').count()) && new URL(page.url()).pathname === a.loginPath) { record({ outcome: 'wrong_credentials', detail: 'the sign-in page is still shown after submitting', landedOn: page.url(), evidence: ev }); await ctx.close(); return null; }
      record({ outcome: 'signed_in', detail: 'signed in', landedOn: page.url(), evidence: ev });
      await page.close();
      return ctx;
    } catch (e) {
      record({ outcome: 'error', detail: (e as Error).message.split('\n')[0]!.slice(0, 200), landedOn: page.url() });
      await ctx.close(); return null;
    } finally { signingIn = ''; }
  }

  async function checkAccess(ctx: BrowserContext, a: RoleAccess, path: string, expectation: 'allowed' | 'denied', attempt: number): Promise<boolean> {
    const page = await ctx.newPage();
    let status: number | null = null, signal: string | null = null, ev: string | undefined;
    try {
      const resp = await page.goto(new URL(path, origin).href, { waitUntil: 'load', timeout: NAV_TIMEOUT });
      status = resp?.status() ?? null;
      if (!inScope(page.url())) { status = null; signal = 'redirected outside the authorised scope'; }
      else { signal = (await page.innerText('body').catch(() => '')).slice(0, 3000).match(DENIAL)?.[0] ?? null; ev = await shoot(page, `${a.role}-${expectation}-${path}`); }
    } catch (e) { signal = null; status = null; void e; }
    const finalUrl = page.url();
    access.push({ role: a.role, path, expectation, attempt, status, finalUrl, denialSignal: signal, ...(ev ? { evidence: ev } : {}) });
    await page.close();
    const toLogin = (() => { try { return new URL(finalUrl).pathname === a.loginPath; } catch { return false; } })();
    const opened = status !== null && status < 400 && !toLogin && !signal;
    return expectation === 'allowed' ? opened : !opened;
  }

  try {
    // ── Level A: bounded passive discovery of same-origin pages ──
    if (plan.websiteCheck.enabled) {
      const ctx = await newContext();
      await discover(ctx, input.startUrl, plan.access?.some((a) => a.crawl) ? Math.ceil(grant.maxPages / 2) : grant.maxPages);
      await ctx.close();
    }

    // ── Level B: sign in per role; role access (re-checked once on an unexpected result); signed-in website checks ──
    for (const a of plan.access ?? []) {
      if (!live()) break;
      const ctx = await signIn(a);
      if (!ctx) continue;
      for (const [exp, list] of [['allowed', a.allowed], ['denied', a.denied]] as const) {
        for (const p of list) {
          if (!live()) break;
          if (!(await checkAccess(ctx, a, p, exp, 1)) && live()) await checkAccess(ctx, a, p, exp, 2);
        }
      }
      if (a.crawl && plan.websiteCheck.enabled && live()) {
        const landed = signIns.find((s) => s.role === a.role)?.landedOn || new URL(a.allowed[0] ?? '/', origin).href;
        await discover(ctx, landed, Math.max(1, Math.floor((grant.maxPages - pages.length) / Math.max(1, (plan.access ?? []).filter((x) => x.crawl).length))), a);
      }
      roleState.set(a.role, await ctx.storageState());
      await ctx.close();
    }

    // ── read-only API checks (GET only, documented expectations, re-run once on an unexpected answer) ──
    for (const c of plan.api?.checks ?? []) {
      if (!live()) break;
      const first = await apiCall(c, 1);
      // a technical failure, or a business value that differs from its expectation, must reproduce on a second request
      const bizMiss = (plan.api?.expectations ?? []).some((e) => e.checkId === c.id && first.values?.[e.id] && evaluate(e, first.values[e.id]!.values).ok === false);
      if ((first.status === null || !c.expectStatus.includes(first.status) || first.schemaErrors.length || bizMiss) && live()) await apiCall(c, 2);
    }

    // ── static source review of the pinned commits (read only; nothing from the repository is executed) ──
    if (plan.source?.repos.length && !input.sourceAccess && input.sourceUnavailable) source = { repos: plan.source.repos.map((r) => ({ repo: `${r.owner}/${r.name}`, sha: r.sha, files: 0, truncated: false, error: input.sourceUnavailable!, manifests: [], lockfiles: [], testFiles: 0, readme: false, envFiles: [], ciFiles: [], secrets: [], scannedFiles: 0, scannedBytes: 0 })), deployed: { state: 'unverified' } };
    if (plan.source?.repos.length && input.sourceAccess && live()) {
      const okBase = input.sourceAccess.apiBase === 'https://api.github.com' || (grant.allowLoopback && /^http:\/\/127\.0\.0\.1:\d+$/.test(input.sourceAccess.apiBase));
      source = okBase ? await reviewSource({ ...input.sourceAccess, fetch: netFetch }, plan.source.repos, plan.source.deployedCommit, plan.source.limits) : { repos: plan.source.repos.map((r) => ({ repo: `${r.owner}/${r.name}`, sha: r.sha, files: 0, truncated: false, error: 'repository API not allowed', manifests: [], lockfiles: [], testFiles: 0, readme: false, envFiles: [], ciFiles: [], secrets: [], scannedFiles: 0, scannedBytes: 0 })), deployed: { state: 'unverified' } };
    }

    // ── Approved cases (synthetic staging): declarative steps, deterministic assertions, re-run on failure ──
    for (const c of plan.cases) {
      if (!live()) break;
      const first = await runCase(c, 1);
      if (first && first.completed && first.assertions.some((a) => a.observed === false) && live()) {
        // run 4 P0-B: a failed check is re-run to show it reproduces, but a case that changes data is repeated only after a
        // verified reset of an approved test environment (reset answered 2xx AND the state check shows the approved seed);
        // otherwise repeating it would book, order or cancel again. The first attempt's evidence stands on its own.
        const sc = plan.state;
        const verifiedReset = resettable && !!sc?.verifyPath && (!!sc.verifyExpect?.length || !!sc.verifyDigest);
        if (changesData(c) && !verifiedReset) first.reproduction = resettable
          ? 'not re-run: the case changes data and the approved reset has no seed check, so a second run could add records'
          : 'not re-run: the case changes data and the environment has no approved, verified reset, so a second run would add records';
        else await runCase(c, 2);
      }
    }
    // clean-up: leave the test environment in its seeded state and verify it — also after a cancellation or a budget
    // stop; only a revoked or expired permission forbids it (then it is reported as not verified)
    if (resettable && plan.cases.length) {
      if (grant.revoked || Date.parse(grant.expiresAt) <= Date.now()) { stateLog.cleanupVerified = false; stateLog.failures.push('final clean-up: not attempted, the permission was revoked or expired'); }
      else stateLog.cleanupVerified = (await resetState('final clean-up')) === null;
    }
  } finally {
    await browser.close();
  }

  async function apiCall(c: ApiCheck, attempt: number): Promise<ApiObservation> {
    const url = new URL((plan.api?.base ?? '') + c.path, plan.api?.origin ?? origin).href;   // a separate API host only when the grant names it
    const o: ApiObservation = { checkId: c.id, attempt, status: null, contentType: '', schemaErrors: [], ms: 0 };
    const d = checkUrl(grant, url, 'navigation');
    if (!d.allowed) { o.error = d.reason; api.push(o); return o; }
    if (++requests > grant.maxRequests) { stop('request budget exhausted'); o.error = stopReason; api.push(o); return o; }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (c.auth === 'with' && input.apiAuth) headers[input.apiAuth.header] = input.apiAuth.value;
    const t0 = Date.now();
    try {
      const r = await netFetch(url, { method: 'GET', headers, timeoutMs: 15_000 });
      o.status = r.status; o.contentType = (r.headers.get('content-type') ?? '').slice(0, 80);
      const len = Number(r.headers.get('content-length') ?? 0);
      if (len > 2 * 1024 * 1024) o.schemaErrors.push('response larger than 2 MB was not read');
      else {
        const text = (await r.text()).slice(0, 2 * 1024 * 1024);
        let body: unknown; let parsed = false;
        if (/json/i.test(o.contentType)) { try { body = JSON.parse(text); parsed = true; } catch { /* reported below */ } }
        if (c.schema && c.expectStatus.includes(r.status)) {
          if (!/json/i.test(o.contentType)) o.schemaErrors.push(`expected JSON, got ${o.contentType || 'no content type'}`);
          else if (!parsed) o.schemaErrors.push('the response is not valid JSON');
          else o.schemaErrors = validateJson(c.schema, body);
        }
        // only the values the approved expectations name are kept (never the whole response), at most 20 each
        const mine = (plan.api?.expectations ?? []).filter((e) => e.checkId === c.id);
        if (parsed && mine.length) o.values = Object.fromEntries(mine.map((e) => [e.id, { values: selectPath(body, e.path).slice(0, 20).map((x) => (typeof x === 'string' ? x.slice(0, 200) : x && typeof x === 'object' ? (JSON.stringify(x).length <= 400 ? x : '[a value larger than 400 characters]'): x)) }]));
      }
    } catch (e) { o.error = (e as Error).name === 'TimeoutError' ? 'no answer within 15 seconds' : (e as Error).message.slice(0, 160); }
    o.ms = Date.now() - t0;
    api.push(o); return o;
  }

  async function runCase(c: TestCase, attempt: number): Promise<CaseObservation | null> {
    if (c.role && !roleState.has(c.role)) { const o: CaseObservation = { caseId: c.id, attempt, completed: false, error: `blocked: the ${c.role} test account could not sign in`, assertions: [], consoleErrors: [], finalUrl: '', finalStatus: null }; caseObs.push(o); return o; }
    let isolated = false;
    if (resettable && (plan.state!.mode === 'before_every_case' || dirty)) {
      const err = await resetState(`before ${c.id} attempt ${attempt}`);
      if (err) { const o: CaseObservation = { caseId: c.id, attempt, completed: false, error: `the starting state could not be restored (${err})`, assertions: [], consoleErrors: [], finalUrl: '', finalStatus: null, startState: { met: false, detail: 'the approved reset did not succeed' } }; caseObs.push(o); return o; }
      isolated = true;
    } else if (resettable) isolated = true;   // nothing has changed since the last verified reset
    if (changesData(c)) dirty = true;
    // GET is not assumed harmless: around a check that should change nothing, the approved state check must read the same
    const watchState = resettable && !!plan.state?.verifyPath && !changesData(c);
    const stateBefore = watchState ? await stateDigest() : null; const effectsBefore = sideEffects.length;
    const ctx = await newContext(c.role ? roleState.get(c.role) : undefined);
    // wording-free checks: the application's answer to each action, and the acted record's row before the first action
    const wantsAnswer = c.assertions.some((a) => a.kind === 'confirmationShown' || a.kind === 'duplicateRefused' || a.kind === 'duplicateWarningShown'), wantsRows = c.assertions.some((a) => a.kind === 'rowChanged');
    if (wantsAnswer) await ctx.addInitScript(LIVE_WATCH);
    const page = await ctx.newPage();
    const accepted: { method: string; path: string; status: number }[] = []; const rejected: typeof accepted = [];
    page.on('response', (r) => { const q = r.request(); if (!SAFE_METHODS.has(q.method()) && sameOrigin(q.url())) (r.status() < 400 ? accepted : rejected).push({ method: q.method(), path: new URL(q.url()).pathname, status: r.status() }); });
    const rowBefore = new Map<string, string>();
    const acts: { step: number; button: boolean; label: string; pre: ReturnType<typeof ANSWERS>; post: ReturnType<typeof ANSWERS>; live: Answer[]; from: number; refusedFrom: number; failedFrom: number; rec?: RecordCount | null }[] = [];
    // data-changing requests that got no answer at all (network interruption): never a refusal (run 4 P0)
    const failedWrites: { method: string; path: string; error: string }[] = [];
    page.on('requestfailed', (q) => { if (!SAFE_METHODS.has(q.method()) && sameOrigin(q.url())) failedWrites.push({ method: q.method(), path: new URL(q.url()).pathname, error: (q.failure()?.errorText ?? 'failed').slice(0, 80) }); });
    const failedIn = (k: number) => failedWrites.slice(acts[k]!.failedFrom, acts[k + 1]?.failedFrom ?? failedWrites.length);
    // the approved read-only record view (run 4 P0): counted before each press and after the case, in this session
    const recWatch = c.assertions.find((a): a is Extract<typeof a, { kind: 'duplicateRefused' }> => a.kind === 'duplicateRefused' && !!a.records)?.records;
    const readRecords = async (): Promise<RecordCount | null> => {
      if (!recWatch) return null;
      const url = new URL(recWatch.path, origin).href;
      if (!checkUrl(grant, url, 'navigation').allowed || requests + 1 > grant.maxRequests) return null;
      try {
        requests++; const r = await ctx.request.get(url, { headers: { accept: 'application/json' }, timeout: 15_000, maxRedirects: 0 });
        if (r.status() < 200 || r.status() >= 300) return null;
        return matchRecords(JSON.parse((await r.text()).slice(0, 4 * 1024 * 1024)), recWatch);
      } catch { return null; }
    };
    const readLive = () => page.evaluate(() => (window as unknown as { __tvLive?: Answer[] }).__tvLive ?? []).catch(() => [] as Answer[]);
    const acceptedIn = (k: number) => accepted.slice(acts[k]!.from, acts[k + 1]?.from ?? accepted.length);
    const rejectedIn = (k: number) => rejected.slice(acts[k]!.refusedFrom, acts[k + 1]?.refusedFrom ?? rejected.length);
    const errs: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT/.test(m.text())) errs.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 300)));
    let lastStatus: number | null = null;
    page.on('response', (r) => { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) lastStatus = r.status(); });
    const obs: CaseObservation = { caseId: c.id, attempt, completed: false, assertions: [], consoleErrors: errs, finalUrl: '', finalStatus: null, ...(isolated ? { isolated: true } : {}) };
    current = obs;
    const check = async (a: TestCase['assertions'][number]): Promise<{ observed: boolean | null; detail: string; basis?: 'records' }> => {
      let observed: boolean | null = null; let detail = ''; let basis: 'records' | undefined;
      try {
        switch (a.kind) {
          case 'visible': observed = await loc(page, a.target).first().isVisible(); detail = observed ? 'shown' : 'not shown'; break;
          case 'notVisible': observed = !(await loc(page, a.target).first().isVisible()); detail = observed ? 'not shown' : 'shown'; break;
          case 'textPresent': observed = (await page.getByText(a.text, { exact: false }).count()) > 0; detail = observed ? `"${a.text}" present` : `"${a.text}" not found on ${new URL(page.url()).pathname}`; break;
          case 'textAbsent': observed = (await page.getByText(a.text, { exact: false }).count()) === 0; detail = observed ? `"${a.text}" absent` : `"${a.text}" was shown on ${new URL(page.url()).pathname}`; break;
          case 'textInRow': {
            // the smallest row-like element that names the record: a table row, list item or card
            const rows = page.locator('tr, li, [role=row], [role=listitem], article, dd, p').filter({ hasText: a.row });
            const n = Math.min(await rows.count(), 20); let hit = false;
            for (let k = 0; k < n && !hit; k++) hit = (await rows.nth(k).innerText()).toLowerCase().includes(a.text.toLowerCase());
            observed = hit; detail = !n ? `no row mentions "${a.row}"` : hit ? `the row for "${a.row}" says "${a.text}"` : `the row for "${a.row}" does not say "${a.text}"`; break;
          }
          case 'urlPath': { const p = new URL(page.url()).pathname; observed = p === a.equals; detail = `on ${p}`; break; }
          case 'httpOk': observed = lastStatus !== null && lastStatus < 400; detail = `HTTP ${lastStatus}`; break;
          case 'noConsoleErrors': observed = errs.length === 0; detail = errs.length ? errs[0]! : 'no errors'; break;
          case 'confirmationShown': {
            // the action is the last one the application accepted a data change for (else the last button pressed)
            let k = acts.length - 1; while (k >= 0 && !acceptedIn(k).length) k--;
            if (k < 0) { k = acts.length - 1; while (k >= 0 && !acts[k]!.button) k--; }
            if (k < 0) { observed = null; detail = 'the case took no action the application could answer'; break; }
            const act = acts[k]!; const ok = acceptedIn(k), no = rejectedIn(k);
            const later = k === acts.length - 1 && page.url() === act.post.url ? await readLive() : [];
            const answers = answersOf(act.pre, act.post, [...act.live, ...later], act.label);
            // what the application says while refusing the action (a validation message) is never its confirmation
            if (!ok.length && no.length) { observed = null; detail = `the application refused the action (${no[0]!.method} ${no[0]!.path} answered HTTP ${no[0]!.status}), so there was nothing to confirm`; }
            else if (answers.length) { observed = true; detail = `the application answered: "${answers[0]!.text}" (${answers[0]!.via})`; }
            else if (ok.length && answers.other.length) { observed = null; detail = `the action was accepted (${ok[0]!.method} ${ok[0]!.path} answered HTTP ${ok[0]!.status}) and the page then showed "${answers.other[0]!.text}" (${answers.other[0]!.via}), which is a status label or does not say the action went through: not taken as a confirmation; a person should decide`; }
            else if (ok.length) { observed = false; detail = `the action was accepted (${ok[0]!.method} ${ok[0]!.path} answered HTTP ${ok[0]!.status}) but no confirmation appeared: no new status message, alert, dialog or confirming text`; }
            else { observed = null; detail = 'no data change was accepted, so it cannot be told whether the action went through; a missing confirmation shows nothing'; }
            break;
          }
          case 'duplicateRefused': {
            // run 4 P0: evidence, not an error code. The repeated action is the last button pressed, the first one before it.
            const pressed = acts.map((x, i) => (x.button ? i : -1)).filter((i) => i >= 0);
            if (pressed.length < 2) { observed = null; detail = 'the case did not repeat the action'; break; }
            const f = pressed.at(-2)!, k = pressed.at(-1)!; const act = acts[k]!; const ok = acceptedIn(k), no = rejectedIn(k), lost = failedIn(k);
            const later = k === acts.length - 1 && page.url() === act.post.url ? await readLive() : [];
            const said = newTexts(act.pre, act.post, [...act.live, ...later], act.label);
            const dupText = said.find((x) => refusesDuplicate(x.text)); const confirmed = answersOf(act.pre, act.post, [...act.live, ...later], act.label);
            // how the repeated request ended: answered (2xx/3xx), refused (4xx/5xx, classified) or no answer at all
            const why = no.length ? failureOf(no[0]!.status) : lost.length && !ok.length ? 'network' as Failure : null;
            const answer = no.length ? `${no[0]!.method} ${no[0]!.path} answered HTTP ${no[0]!.status} (${FAILURE_TEXT[why!]})` : lost.length && !ok.length ? `${lost[0]!.method} ${lost[0]!.path} got no answer (${lost[0]!.error})` : ok.length ? `${ok[0]!.method} ${ok[0]!.path} answered HTTP ${ok[0]!.status}` : 'no data change was sent';
            const unrelated = why !== null && why !== 'business';
            // the business records, when an approved read-only view exists: before the first press, before the repeat, and
            // after it (read again for a write that lands late)
            const r0 = acts[f]!.rec ?? null, r1 = act.rec ?? null;
            let r2: RecordCount | null = null;
            if (recWatch && r0 && r1) {
              r2 = await readRecords();
              for (const wait of [1000, 2500]) { if (!r2 || r2.count > r1.count) break; await page.waitForTimeout(wait); const again = await readRecords(); if (again) r2 = again.count > r2.count ? again : r2; }
            }
            const counts = r0 && r1 && r2 ? `matching records ${r0.count} before the first action, ${r1.count} after it, ${r2.count} after the repeat` : '';
            if (r0 && r1 && r2) {
              basis = 'records';
              const firstNew = r1.ids.filter((x) => !r0.ids.includes(x)), secondNew = r2.ids.filter((x) => !r1.ids.includes(x));
              if (r1.count <= r0.count) { observed = null; detail = `the first action created no matching record (${counts}), so there was nothing to duplicate: the check has no valid starting point`; break; }
              if (r2.count > r1.count) { observed = false; detail = `a second matching record exists after the repeated action (${counts}${firstNew.length && secondNew.length ? `; record ${firstNew[0]} then ${secondNew[0]}` : ''}) although ${answer}`; break; }
              if (unrelated) { observed = null; detail = `no second record (${counts}), but the repeated action failed for an unrelated reason: ${answer}; that does not show the duplicate rule`; break; }
              if (no.length) { observed = true; detail = `the repeated action was refused (${answer})${dupText ? `: "${dupText.text}"` : ''} and no second record exists (${counts})`; break; }
              if (ok.length) { observed = true; detail = `the repeated action was accepted without creating a second record (${counts}): handled as the same booking${dupText ? `, "${dupText.text}"` : ''}`; break; }
              observed = null; detail = `${answer}; ${counts}`; break;
            }
            // without a readable record list nothing shows that a second record was prevented (run 4 P0-A): a warning on the
            // page, an error code or a refusal message is never proof. Only a repeat that was accepted and confirmed again fails.
            const fOk = acceptedIn(f), fNo = rejectedIn(f);
            if (!fOk.length) { observed = null; detail = fNo.length ? `the first action did not go through (${fNo[0]!.method} ${fNo[0]!.path} answered HTTP ${fNo[0]!.status}), so the repeat cannot show duplicate prevention` : 'the first action sent no accepted data change, so the repeat cannot show duplicate prevention'; break; }
            const how = recWatch ? 'the approved record list could not be read, so' : 'no record list was approved for this check, so';
            if (unrelated) { observed = null; detail = `the repeated action failed for an unrelated reason: ${answer}; ${how} whether a second record was created is unknown`; break; }
            if (ok.length && confirmed.length && !dupText) {
              // the same reference confirmed again may be idempotent handling of the same booking: not a defect on its own
              const firstSaid = answersOf(acts[f]!.pre, acts[f]!.post, acts[f]!.live, acts[f]!.label).map((x) => x.text).join(' ');
              const refs = recordTokens(confirmed[0]!.text).filter((x) => !x.includes(':'));
              if (refs.length && refs.every((x) => recordTokens(firstSaid).includes(x))) { observed = null; detail = `the repeated action was accepted (${answer}) and the same reference was confirmed again ("${confirmed[0]!.text}"): this may be the same booking handled once (idempotent); ${how} it is not decided`; break; }
              observed = false; detail = `the repeated action was accepted (${answer}) and confirmed again: "${confirmed[0]!.text}"`; break;
            }
            observed = null;
            detail = dupText ? `the application showed a duplicate warning ("${dupText.text}", ${dupText.via}; ${answer}), but a warning does not show that no second record was created; ${how} duplicate prevention is not verified`
              : `${answer}; ${how} whether a second record was created is unknown`;
            break;
          }
          case 'duplicateWarningShown': {
            // run 4 P0-A: only the warning itself — a new message after the repeat that says the record is already taken
            const pressed = acts.map((x, i) => (x.button ? i : -1)).filter((i) => i >= 0);
            if (pressed.length < 2) { observed = null; detail = 'the case did not repeat the action'; break; }
            const f = pressed.at(-2)!, k = pressed.at(-1)!; const act = acts[k]!;
            if (!acceptedIn(f).length) { observed = null; detail = 'the first action did not go through, so there was nothing to warn about'; break; }
            const later = k === acts.length - 1 && page.url() === act.post.url ? await readLive() : [];
            const said = newTexts(act.pre, act.post, [...act.live, ...later], act.label);
            const dupText = said.find((x) => refusesDuplicate(x.text)); const confirmed = answersOf(act.pre, act.post, [...act.live, ...later], act.label);
            if (dupText) { observed = true; detail = `after the repeat the application warned: "${dupText.text}" (${dupText.via}); this is the warning only, not proof that a second record was prevented`; break; }
            if (confirmed.length) { observed = false; detail = `after the repeat the application confirmed again ("${confirmed[0]!.text}") instead of warning`; break; }
            observed = null; detail = 'no new message after the repeat says it is already taken; a person should look at the evidence';
            break;
          }
          case 'rowChanged': {
            const before = rowBefore.get(a.row); const now = await page.evaluate(ROW_TEXT, a.row).catch(() => '');
            if (before === undefined) { observed = null; detail = 'the case took no action before this check'; }
            else if (!before) { observed = null; detail = `no row mentioned "${a.row}" before the action`; }
            else if (!now) { observed = null; detail = `no row mentions "${a.row}" after the action`; }
            else if (now !== before) {
              // the promised state, in the requirement's own words, must appear in the row now and not before (phase 1 §3A)
              const hit = (a.toState ?? []).find((w) => stemIn(now, w) && !stemIn(before, w));
              if (!a.toState?.length || hit) { observed = true; detail = `the row for "${a.row}" changed from "${before.slice(0, 120)}" to "${now.slice(0, 120)}"${hit ? ` and now shows "${hit}"` : ''}`; }
              else { observed = null; detail = `the row for "${a.row}" changed from "${before.slice(0, 120)}" to "${now.slice(0, 120)}", but not to a state the requirement names (${a.toState.join(', ')})`; }
            }
            else if (accepted.length) { observed = false; detail = `a data change was accepted (${accepted[0]!.method} ${accepted[0]!.path} answered HTTP ${accepted[0]!.status}) but the row for "${a.row}" still reads "${now.slice(0, 120)}"`; }
            else { observed = null; detail = `the row for "${a.row}" is unchanged, but no data change was accepted`; }
            break;
          }
        }
      } catch (e) { observed = null; detail = (e as Error).message.split('\n')[0]!.slice(0, 200); }
      return { observed, detail, ...(basis ? { basis } : {}) };
    };
    try {
      // verify the starting state before acting: a miss is a state problem, not a finding about the software
      if (c.preconditions) {
        const url = new URL(c.preconditions.path, origin).href; const d = checkUrl(grant, url, 'navigation');
        if (!d.allowed) { obs.error = d.reason; return push(); }
        if (++steps > grant.maxSteps) { stop('step budget exhausted'); obs.error = stopReason; return push(); }
        await page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT }).catch(() => null);
        const miss: string[] = [];
        for (const a of c.preconditions.assertions) { const r = await check(a); if (r.observed !== true) miss.push(r.detail); }
        obs.startState = miss.length ? { met: false, detail: miss.join('; ').slice(0, 300) } : { met: true, detail: 'every precondition held' };
        if (miss.length) { obs.error = 'starting state not met'; return push(); }
      }
      for (let rep = 0; rep < (c.repeat?.times ?? 1); rep++) {
        for (const [i, s] of c.steps.entries()) {
          if (!live()) { obs.error = stopReason; return push(); }
          if (++steps > grant.maxSteps) { stop('step budget exhausted'); obs.error = stopReason; return push(); }
          const at = new Date().toISOString();
          if (wantsRows && (s.op === 'click' || s.op === 'fill' || s.op === 'select'))
            for (const a of c.assertions) if (a.kind === 'rowChanged' && !rowBefore.has(a.row)) rowBefore.set(a.row, await page.evaluate(ROW_TEXT, a.row).catch(() => ''));
          const pre = wantsAnswer && s.op === 'click' ? await page.evaluate(ANSWERS, ANSWER_SEL).catch(() => null) : null; const from = accepted.length, refusedFrom = rejected.length, failedFrom = failedWrites.length, blockedFrom = writesBlocked.length;
          const rec = recWatch && s.op === 'click' ? await readRecords() : undefined;
          if (pre) await page.evaluate(() => { (window as unknown as { __tvLive?: unknown[] }).__tvLive = []; }).catch(() => null);
          try {
            switch (s.op) {
              case 'navigate': {
                const url = new URL(s.path, origin).href;
                const d = checkUrl(grant, url, 'navigation'); if (!d.allowed) throw new Error(d.reason);
                await page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT }); break;
              }
              case 'click': {
                // a granted control: on its approved page, within its approved count, and only its one request goes through
                const g = grantedControl(grant, c, i);
                if (g) {
                  if (new URL(page.url()).pathname !== g.route) throw new Error(`control ${g.id} is approved only on ${g.route}`);
                  const n = (pressCount.get(g.id) ?? 0) + 1;
                  if (n > g.maxCount) throw new Error(`control ${g.id} was already pressed the approved ${g.maxCount} time(s)`);
                  pressCount.set(g.id, n); pressing = { g, used: false, violation: null, call: null };
                }
                try {
                  await Promise.all([page.waitForLoadState('load').catch(() => null), (await sameLink(page, s.target)).click({ timeout: STEP_TIMEOUT })]); await page.waitForLoadState('load');
                  if (g) await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => null);
                } finally {
                  const p = pressing; pressing = null;
                  if (p?.call) (obs.controlsUsed ??= []).push({ control: p.g.id, ...p.call });
                  if (p?.violation) { obs.controlViolation = p.violation; throw new Error(`control ${p.g.id}: a request outside its approval was refused (${p.violation})`); }
                }
                break;
              }
              case 'fill': { const base = plan.syntheticValues[s.value.synthetic]!; await loc(page, s.target).fill((plan.uniqueValues ?? []).includes(s.value.synthetic) ? `${base} ${c.id}` : base, { timeout: STEP_TIMEOUT }); break; }
              case 'select': await loc(page, s.target).selectOption(s.option, { timeout: STEP_TIMEOUT }); break;
              case 'waitFor': await (await sameLink(page, s.target)).waitFor({ state: 'visible', timeout: Math.min(s.timeoutMs ?? STEP_TIMEOUT, 20_000) }); break;
              // what each captured page said (bounded), kept with every result for the evidence review
              case 'capture': if ((obs.captures ??= []).length < 4) obs.captures.push({ label: s.label.slice(0, 80), text: (await page.evaluate(VISIBLE_TEXT).catch(() => '')).slice(0, 1500),
                // exploration also records where it landed and which controls appeared (for the next plan)
                ...(c.explore ? { path: new URL(page.url()).pathname, controls: (await page.evaluate(CONTROLS).catch(() => [] as PageControl[])).slice(0, 50).map((x) => ({ role: x.role, name: x.name, ...(x.testId ? { testId: x.testId } : {}) })) } : {}) }); break;
            }
            // a form submission we refused ends on the browser's own error page, which commits at an unpredictable moment
            // (sooner or later under load): wait for it, then return to the page the action was taken on, so the outcome
            // is "nothing was accepted" every time instead of depending on timing. A site's own failure is unaffected.
            if (s.op === 'click' && writesBlocked.length > blockedFrom) {
              await page.waitForURL(/^chrome-error:/, { timeout: 1500 }).catch(() => null);
              if (page.url().startsWith('chrome-error:')) await page.goBack({ waitUntil: 'load', timeout: NAV_TIMEOUT }).catch(() => null);
            }
            if (!inScope(page.url())) throw new Error(`redirected outside the authorised scope (${page.url().slice(0, 120)})`);
            if (pre && s.op === 'click') {
              // an answer may arrive after the page loaded (a request the click started): wait briefly for the network
              await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => null);
              const post = await page.evaluate(ANSWERS, ANSWER_SEL).catch(() => null);
              if (post) acts.push({ step: i, button: 'role' in s.target && s.target.role === 'button', label: 'role' in s.target ? s.target.name : 'label' in s.target ? s.target.label : 'text' in s.target ? s.target.text : '', pre, post, live: await readLive(), from, refusedFrom, failedFrom, ...(rec !== undefined ? { rec } : {}) });
            }
            stepObs.push({ caseId: c.id, attempt, stepIndex: i, op: s.op, ok: true, detail: s.op === 'fill' ? `filled synthetic value ${s.value.synthetic}` : s.op, url: page.url(), at });
          } catch (e) {
            const msg = (e as Error).message.split('\n')[0]!.slice(0, 240);
            stepObs.push({ caseId: c.id, attempt, stepIndex: i, op: s.op, ok: false, detail: msg, url: page.url(), at, evidence: await shoot(page, `${c.id}-step${i + 1}-error`).catch(() => undefined) });
            obs.error = msg; return push();
          }
        }
      }
      obs.completed = true;
      const ev = await shoot(page, `${c.id}-final`).catch(() => undefined);
      for (const [i, a] of c.assertions.entries()) {
        const { observed, detail, basis } = await check(a);
        obs.assertions.push({ index: i, observed, detail, ...(ev ? { evidence: ev } : {}), ...(basis ? { basis } : {}) });
      }
      // what the final page said, for every result: a pass, a failure and an assumption-based outcome all need it for
      // review (bounded; redacted with everything else before it leaves the worker)
      obs.pageText = (await page.evaluate(VISIBLE_TEXT).catch(() => '')).slice(0, 3000);
    } finally {
      obs.finalUrl = page.url(); obs.finalStatus = lastStatus;
      await ctx.close();
      if (stateBefore && sideEffects.length === effectsBefore) {
        const after = await stateDigest();
        if (after && after !== stateBefore) {
          obs.stateChanged = 'the approved state check read different data afterwards';
          stateLog.unknownWrites.push(`${c.id}: the approved state check reads different data after a check that sent no approved change`); dirty = true;
        }
      }
    }
    return push();
    function push() { current = null; caseObs.push(obs); return obs; }
  }

  const result: Observations = { jobId, grantId: grant.id, grantVersion: grant.version, planDigest: digest(plan), startedAt, finishedAt: new Date().toISOString(), browser: browserName, stopReason,
    pages, notVisited, ...(outOfScope.length ? { outOfScope } : {}), steps: stepObs, cases: caseObs, evidence, requestCount: requests,
    ...(signIns.length ? { signIns } : {}), ...(access.length ? { access } : {}), ...(api.length ? { api } : {}), ...(source ? { source } : {}), ...(writesBlocked.length ? { writesBlocked } : {}), ...(sideEffects.length ? { sideEffects } : {}), ...(resettable || stateLog.unknownWrites.length ? { state: stateLog } : {}),
    ...(envProof ? { environmentProof: envProof } : {}), ...(writesUsed.length ? { writesUsed } : {}) };
  return redact(result, [...(input.credentials ?? []), ...(input.apiAuth ? [{ role: 'api', username: '', password: input.apiAuth.value }] : []), ...(input.sourceAccess ? [{ role: 'source', username: '', password: input.sourceAccess.token }] : []), ...(input.proxy ? [{ role: 'proxy', username: '', password: input.proxy.password }] : [])]);
}

/** Remove every test-account secret (and user name) from all recorded strings before anything leaves the worker. */
export function redact<T>(value: T, creds: Credential[]): T {
  const secrets = creds.flatMap((c) => [[c.password, '[password removed]'], [c.username, '[test account]']] as const).filter(([s]) => s && s.length >= 4).sort((a, b) => b[0].length - a[0].length);
  if (!secrets.length) return value;
  let s = JSON.stringify(value);
  for (const [secret, label] of secrets) {
    for (const form of new Set([secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret)])) s = s.split(form).join(label);
  }
  return JSON.parse(s) as T;
}

const WRONG_LOGIN = /(wrong|incorrect|invalid|unknown)\b.{0,40}\b(password|credentials|e-?mail|user ?name|login)|(password|credentials).{0,20}\b(wrong|incorrect|invalid|not match)|нууц үг буруу|буруу байна/i;
/** Roles whose visible message is usually their content, not their accessible name (an alert rarely has a name). */
const CONTENT_ROLES = new Set(['alert', 'status', 'dialog', 'listitem', 'cell', 'row', 'region', 'main', 'navigation', 'form']);
function loc(page: Page, l: Locator): PwLocator {
  if ('role' in l) {
    const role = l.role as Parameters<Page['getByRole']>[0];
    const byName = page.getByRole(role, { name: l.name, exact: true });
    // same role, the text inside it: identity is kept (role + text), only the naming convention differs
    return CONTENT_ROLES.has(l.role) ? byName.or(page.getByRole(role).filter({ hasText: l.name })) : byName;
  }
  if ('label' in l) return page.getByLabel(l.label, { exact: true });
  if ('testId' in l) return page.getByTestId(l.testId);
  return page.getByText(l.text, { exact: false });
}
const KEEP = ['strict-transport-security', 'content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'set-cookie', 'server', 'content-type'];
function pickHeaders(h: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of KEEP) if (h[k] !== undefined) out[k] = k === 'set-cookie' ? h[k]!.split('\n').map((c) => c.split('=')[0] + '=…; ' + c.split(';').slice(1).join(';')).join('\n') : h[k]!.slice(0, 300);
  return out;
}

/** A link named the same in several places (menu and page body) that leads to the same address is one destination:
 *  act on the first. Anything else that matches twice stays ambiguous and fails, rather than guessing which to press. */
async function sameLink(page: Page, l: Locator): Promise<PwLocator> {
  const L = loc(page, l);
  if (!('role' in l) || l.role !== 'link') return L;
  const hrefs = await L.evaluateAll((els) => els.map((e) => e.getAttribute('href'))).catch(() => [] as (string | null)[]);
  return hrefs.length > 1 && hrefs[0] !== null && hrefs.every((x) => x === hrefs[0]) ? L.first() : L;
}

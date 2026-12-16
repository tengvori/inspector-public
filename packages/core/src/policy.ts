// Scope and plan policy, enforced outside any model (§7, §9). Every navigation, redirect and sub-request is checked
// against the grant; unknown actions are rejected before a job starts.
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { dependencyCycle } from './state.js';
import { controlUse, grantedControl } from './controls.js';
import type { InspectionPlan, Locator, ScopeGrant, Step, Assertion, TestCase } from './types.js';

export class PolicyError extends Error {}

/** Canonical origin (lower-case scheme and host, explicit default port removed) or null for anything not http(s). */
export function originOf(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  return u.origin.toLowerCase();
}

/** Private, loopback, link-local, metadata and other reserved ranges (IPv4 and IPv6). */
export function isRestrictedAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === '::1' || s === '::') return true;
    if (s.startsWith('::ffff:')) return isRestrictedAddress(s.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
  }
  return true;
}
const LOCAL_NAMES = /^(localhost|.*\.localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i;

export type UrlDecision = { allowed: true; kind: 'target' | 'asset' } | { allowed: false; reason: string };

/** Decide one URL. `kind` = navigation (documents, forms) or asset (scripts, styles, images, fonts). */
export function checkUrl(grant: ScopeGrant, raw: string, kind: 'navigation' | 'asset', now = Date.now()): UrlDecision {
  if (grant.revoked) return { allowed: false, reason: 'grant revoked' };
  if (Date.parse(grant.expiresAt) <= now) return { allowed: false, reason: 'grant expired' };
  if (/^(data|blob):/i.test(raw) && kind === 'asset') return { allowed: true, kind: 'asset' };
  const o = originOf(raw);
  if (!o) return { allowed: false, reason: 'only http(s) URLs without credentials are allowed' };
  const host = new URL(o).hostname.replace(/^\[|\]$/g, '');
  const local = LOCAL_NAMES.test(host) || (isIP(host) !== 0 && isRestrictedAddress(host));
  if (local && !grant.allowLoopback) return { allowed: false, reason: 'private or loopback address' };
  if (local && grant.allowLoopback && !(host === '127.0.0.1' || host === 'localhost' || host === '::1')) return { allowed: false, reason: 'only loopback fixtures are allowed locally' };
  if (grant.origins.includes(o)) return { allowed: true, kind: 'target' };
  if (kind === 'asset' && (grant.assetOrigins ?? []).includes(o)) return { allowed: true, kind: 'asset' };
  if (kind === 'asset' && grant.publicAssets && !local) return { allowed: true, kind: 'asset' };
  return { allowed: false, reason: `outside the authorised scope (${o})` };
}

/** Resolved-address check used at connection time (DNS rebinding guard) for cloud runs. */
export function checkResolved(grant: ScopeGrant, addresses: string[]): boolean {
  if (grant.allowLoopback) return addresses.every((a) => a === '127.0.0.1' || a === '::1');
  return addresses.length > 0 && addresses.every((a) => !isRestrictedAddress(a));
}

const ROLES = new Set(['button', 'link', 'heading', 'textbox', 'spinbutton', 'searchbox', 'slider', 'checkbox', 'radio', 'combobox', 'option', 'tab', 'menuitem', 'listitem', 'img', 'dialog', 'alert', 'status', 'navigation', 'main', 'form', 'cell', 'row']);
const MAX_TEXT = 200;
function checkLocator(l: Locator, where: string) {
  const ok = ('role' in l && ROLES.has(l.role) && typeof l.name === 'string' && l.name.length <= MAX_TEXT)
    || ('label' in l && typeof l.label === 'string' && l.label.length <= MAX_TEXT)
    || ('testId' in l && /^[A-Za-z0-9_.-]{1,80}$/.test(l.testId))
    || ('text' in l && typeof l.text === 'string' && l.text.length <= MAX_TEXT);
  if (!ok || Object.keys(l).length > 2) throw new PolicyError(`${where}: unsupported locator`);
}
/** Controls an ordinary inspection must never press: payments, deletion, messages to real people, invitations,
 *  permission or role changes and bulk actions (§5 of the founder directive). English and Mongolian wording. */
export const DESTRUCTIVE = /\b(delete|remove|erase|destroy|wipe|purge|pay|payment|purchase|buy now|checkout|place order|subscribe|send|invite|transfer|refund|withdraw|grant|revoke|permission|make admin|promote|demote|deactivate|suspend|ban|bulk|archive all|reset all|close account|cancel (my )?(account|subscription|plan))\b|устга|төлөх|төлбөр төлөх|илгээх|шилжүүлэх|урих|эрх олгох|эрх хасах|бүгдийг/i;
const locatorText = (l: Locator) => ('role' in l ? l.name : 'label' in l ? l.label : 'text' in l ? l.text : l.testId);
export const isDestructive = (l: Locator) => DESTRUCTIVE.test(locatorText(l));

function checkStep(s: Step, where: string, plan: InspectionPlan, grant: ScopeGrant, c?: TestCase, i = -1) {
  // a public (passive) grant only opens pages and looks: no pressing, choosing or typing on a live site
  if (grant.actionClass === 'passive' && (s.op === 'click' || s.op === 'select')) throw new PolicyError(`${where}: a public check only opens pages and looks; pressing or choosing needs test access`);
  switch (s.op) {
    case 'navigate': if (!/^\/[^\s]{0,300}$/.test(s.path)) throw new PolicyError(`${where}: navigate takes a same-origin path`); return;
    case 'click': case 'waitFor': checkLocator(s.target, where);
      // only an exact control grant of this test environment allows such a press (a label or a model's claim never does)
      if (s.op === 'click' && isDestructive(s.target) && !(c && grantedControl(grant, c, i))) throw new PolicyError(`${where}: pressing "${locatorText(s.target)}" could pay, delete, send or change permissions; ordinary inspections never do that`); return;
    case 'select': checkLocator(s.target, where); if (s.option.length > MAX_TEXT) throw new PolicyError(`${where}: option too long`); return;
    case 'fill':
      checkLocator(s.target, where);
      if (grant.actionClass === 'passive') throw new PolicyError(`${where}: filling forms needs a staging or authenticated grant`);
      if (!(s.value.synthetic in plan.syntheticValues)) throw new PolicyError(`${where}: unknown synthetic value ${s.value.synthetic}`);
      return;
    case 'capture': if (s.label.length > 80) throw new PolicyError(`${where}: label too long`); return;
    default: throw new PolicyError(`${where}: unknown action ${(s as { op: string }).op}`);
  }
}
function checkAssertion(a: Assertion, where: string) {
  switch (a.kind) {
    case 'visible': case 'notVisible': checkLocator(a.target, where); return;
    case 'textPresent': case 'textAbsent': if (!a.text || a.text.length > MAX_TEXT) throw new PolicyError(`${where}: bad text`); return;
    case 'textInRow': if (!a.text || !a.row || a.text.length > MAX_TEXT || a.row.length > MAX_TEXT) throw new PolicyError(`${where}: bad row check`); return;
    case 'urlPath': if (!/^\/\S{0,300}$/.test(a.equals)) throw new PolicyError(`${where}: bad path`); return;
    case 'httpOk': case 'noConsoleErrors': case 'confirmationShown': case 'duplicateWarningShown': return;
    case 'duplicateRefused': {
      const r = a.records; if (!r) return;
      // a read-only record view: a same-origin path, a few short identifying values, nothing else
      if (typeof r.path !== 'string' || !/^\/[^\s]{0,200}$/.test(r.path)) throw new PolicyError(`${where}: the record check must be a same-origin path`);
      const m = Object.entries(r.match ?? {});
      if (!m.length || m.length > 8 || m.some(([k, v]) => !/^[\w.-]{1,40}$/.test(k) || typeof v !== 'string' || !v || v.length > MAX_TEXT)) throw new PolicyError(`${where}: the record check needs 1 to 8 short identifying values`);
      if (r.idField !== undefined && !/^[\w.-]{1,40}$/.test(r.idField)) throw new PolicyError(`${where}: bad record id field`);
      return;
    }
    case 'rowChanged': if (!a.row || a.row.length > MAX_TEXT || (a.toState && (!Array.isArray(a.toState) || a.toState.length > 8 || a.toState.some((w) => typeof w !== 'string' || !w || w.length > 40)))) throw new PolicyError(`${where}: bad row check`); return;
    default: throw new PolicyError(`${where}: unknown assertion ${(a as { kind: string }).kind}`);
  }
}

/** Validate a plan against the closed schema and the grant. Throws PolicyError; never repairs a plan silently. */
export function validatePlan(plan: InspectionPlan, grant: ScopeGrant): void {
  if (plan.schema !== 'tengvori.plan/1') throw new PolicyError('unknown plan schema');
  if (plan.cases.length > 200 || plan.requirements.length > 500) throw new PolicyError('plan too large');
  for (const r of plan.requirements) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(r.id) || !r.statement || r.statement.length > 500) throw new PolicyError(`bad requirement ${r.id}`);
    if (r.method === 'website' && !['availability', 'errors', 'mobile', 'accessibility'].includes(r.check ?? '')) throw new PolicyError(`requirement ${r.id}: unknown website check`);
  }
  const reqIds = new Set(plan.requirements.map((r) => r.id));
  if (reqIds.size !== plan.requirements.length) throw new PolicyError('duplicate requirement id');
  // signed-in checks: only with an authenticated grant; same-origin paths; bounded
  const roles = new Set<string>();
  for (const a of plan.access ?? []) {
    if (grant.actionClass === 'passive') throw new PolicyError('signed-in checks need an authenticated or test-environment grant');
    if (!/^[\p{L}\p{N} ._-]{1,40}$/u.test(a.role) || roles.has(a.role)) throw new PolicyError(`bad or duplicate test role "${a.role}"`);
    roles.add(a.role);
    for (const p of [a.loginPath, ...a.allowed, ...a.denied]) if (!/^\/[^\s]{0,300}$/.test(p)) throw new PolicyError(`role ${a.role}: pages must be paths on the authorised site`);
    if (a.allowed.length > 20 || a.denied.length > 20) throw new PolicyError(`role ${a.role}: at most 20 pages of each kind`);
  }
  if (roles.size > 5) throw new PolicyError('at most 5 test roles');
  for (const r of plan.requirements) if (r.method === 'access' && (!r.accessCheck || !roles.has(r.accessCheck.role))) throw new PolicyError(`requirement ${r.id}: unknown test role`);
  // API checks: read-only GET requests to paths under the authorised origin, bounded, tied to known requirements
  if (plan.api) {
    if (!/^(\/[\w\-./]{0,100})?$/.test(plan.api.base) || plan.api.checks.length > 60) throw new PolicyError('bad API base path or too many API checks');
    const ids = new Set<string>();
    for (const c of plan.api.checks) {
      if (c.method !== 'GET' || !/^[\w-]{1,40}$/.test(c.id) || ids.has(c.id) || !/^\/[^\s]{0,300}$/.test(c.path) || !c.expectStatus.length || c.expectStatus.some((s) => !Number.isInteger(s) || s < 100 || s > 599) || (c.auth !== 'with' && c.auth !== 'without')) throw new PolicyError(`API check ${c.id}: only documented read-only requests are allowed`);
      if (!c.requirementIds.length || c.requirementIds.some((r) => !reqIds.has(r))) throw new PolicyError(`API check ${c.id}: unknown requirement`);
      ids.add(c.id);
    }
  }
  const caseIds = new Set<string>();
  let total = 0;
  for (const c of plan.cases) {
    if (caseIds.has(c.id)) throw new PolicyError(`duplicate case id ${c.id}`); caseIds.add(c.id);
    if (!c.requirementIds.length || c.requirementIds.some((r) => !reqIds.has(r))) throw new PolicyError(`case ${c.id}: unknown requirement`);
    if (c.steps.length > 60 || c.assertions.length > 30) throw new PolicyError(`case ${c.id}: too many steps`);
    if (c.role && grant.actionClass === 'passive') throw new PolicyError(`case ${c.id}: test identities need an authenticated grant`);
    if (c.role && !roles.has(c.role)) throw new PolicyError(`case ${c.id}: unknown test role ${c.role}`);
    if (grant.actionClass === 'read_only_authenticated' && c.steps.some((s) => s.op === 'fill' || s.op === 'select')) throw new PolicyError(`case ${c.id}: read-only inspections only open pages and look; filling forms needs a test environment`);
    const reps = c.repeat?.times ?? 1;
    if (reps < 1 || reps > 3) throw new PolicyError(`case ${c.id}: repeat 1..3`);
    c.steps.forEach((s, i) => checkStep(s, `case ${c.id} step ${i + 1}`, plan, grant, c, i));
    c.assertions.forEach((a, i) => checkAssertion(a, `case ${c.id} assertion ${i + 1}`));
    if (c.preconditions) {
      if (!/^\/[^\s]{0,300}$/.test(c.preconditions.path) || !Array.isArray(c.preconditions.assertions) || c.preconditions.assertions.length > 10) throw new PolicyError(`case ${c.id}: preconditions take a same-origin path and at most 10 checks`);
      c.preconditions.assertions.forEach((a, i) => checkAssertion(a, `case ${c.id} precondition ${i + 1}`));
    }
    if ((c.resources ?? []).length > 10 || (c.resources ?? []).some((r) => typeof r.name !== 'string' || !r.name.trim() || r.name.length > 80 || (r.access !== 'read' && r.access !== 'change'))) throw new PolicyError(`case ${c.id}: at most 10 resources, each a short name read or changed`);
    for (const o of c.covers ?? []) if (typeof o.obligation !== 'string' || !(plan.obligations ?? []).some((x) => x.id === o.obligation && c.requirementIds.includes(x.requirementId)) || !Array.isArray(o.assertions) || o.assertions.some((i) => !Number.isInteger(i) || i < 0 || i >= c.assertions.length)) throw new PolicyError(`case ${c.id}: covers an unknown obligation or assertion`);
    total += c.steps.length * reps;
  }
  for (const c of plan.cases) for (const d of c.dependsOn ?? []) if (!caseIds.has(d) || d === c.id) throw new PolicyError(`case ${c.id}: depends on unknown case ${d}`);
  // a granted control is pressed at most as often as approved, across the whole plan
  for (const [id, n] of controlUse(plan, grant)) { const g = grant.controls!.find((x) => x.id === id)!; if (n > g.maxCount) throw new PolicyError(`control ${id} ("${g.operation}") would be pressed ${n} times; ${g.maxCount} approved`); }
  const cycle = dependencyCycle(plan.cases); if (cycle) throw new PolicyError(`case dependencies form a cycle (${cycle.join(' → ')})`);
  // state reset: only an approved hook of a controlled test environment; a model can never add one and production data is never reset
  if (plan.state) {
    if (grant.environment === 'production' || grant.environment === 'public') throw new PolicyError('a state reset is never allowed on production or public targets');
    if (grant.actionClass !== 'synthetic_staging' || !grant.stateReset) throw new PolicyError('a state reset needs a test-environment grant that approves it');
    if (![plan.state.resetPath, plan.state.verifyPath ?? '/'].every((p) => /^\/[^\s]{0,200}$/.test(p))) throw new PolicyError('state reset hooks must be same-origin paths');
    if (plan.state.tokenHeader !== undefined && !/^[A-Za-z0-9-]{1,60}$/.test(plan.state.tokenHeader)) throw new PolicyError('bad reset header name');
    if ((plan.state.verifyExpect ?? []).length > 20 || (plan.state.verifyExpect ?? []).some((t) => typeof t !== 'string' || !t || t.length > 200)) throw new PolicyError('seed checks: at most 20 short texts');
    if (plan.state.verifyDigest !== undefined && !/^[a-f0-9]{64}$/.test(plan.state.verifyDigest)) throw new PolicyError('seed digest must be a SHA-256 hex value');
    if ((plan.state.writablePaths ?? []).length > 20 || (plan.state.writablePaths ?? []).some((p) => !/^\/[^\s]{0,200}$/.test(p))) throw new PolicyError('write paths must be same-origin path prefixes');
  }
  for (const k of plan.uniqueValues ?? []) if (!(k in plan.syntheticValues)) throw new PolicyError(`unique value ${k} is not a synthetic value`);
  if (plan.oracleDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(plan.oracleDate)) throw new PolicyError('bad oracle date');
  if (Object.keys(plan.fixtureFacts ?? {}).length > 200 || Object.entries(plan.fixtureFacts ?? {}).some(([k, v]) => k.length > 80 || String(v).length > 120)) throw new PolicyError('test-data facts: at most 200 short facts');
  for (const o of plan.obligations ?? []) if (!reqIds.has(o.requirementId) || !/^[A-Za-z0-9_-]{1,40}\.\d{1,3}$/.test(o.id)) throw new PolicyError(`obligation ${o.id}: unknown requirement or bad id`);
  if (total > grant.maxSteps) throw new PolicyError(`plan needs ${total} steps; the grant allows ${grant.maxSteps}`);
  for (const [k, v] of Object.entries(plan.syntheticValues)) if (!/^[a-z][a-zA-Z0-9_]{0,40}$/.test(k) || v.length > 200) throw new PolicyError(`bad synthetic value ${k}`);
}

/** Stable digest of a JSON value (sorted keys) — the approved plan is identified by it. */
export function digest(value: unknown): string {
  const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;
  return 'sha256:' + createHash('sha256').update(JSON.stringify(canon(value))).digest('hex');
}

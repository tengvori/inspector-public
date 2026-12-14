// Default-deny data changes (directive 2026-12-14 §3–4). An inspection never changes data unless an approved write grant
// covers the exact request: method, origin, path, the test role, the environment, and the resources it touches. A missing
// declaration grants nothing. A grant with no resource constraint is unusable, because an endpoint that matches by path
// alone could change an unrelated record. Where a constraint cannot be checked on the request (an unreadable body, an
// unnamed record id), the request is refused and the check reports it. GET is not assumed harmless: addresses that read as
// an action (delete, cancel, sign out, …) are refused, as are GraphQL mutations no grant names and WebSocket connections
// (an unsupported channel). External test environments must also publish this grant's token at a well-known address on
// every run: the developer's statement alone is not proof that the environment is a test environment.
import type { ScopeGrant, WriteGrant } from './types.js';

export const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;
export const PROOF_PATH = '/.well-known/tengvori-test-environment';
const MAX_USES = 50;

/** Why a write grant can never be used with this scope grant (null when it is usable). */
export function writeProblem(w: WriteGrant, grant: ScopeGrant, at = Date.now()): string | null {
  if (grant.actionClass !== 'synthetic_staging' || !(grant.environment === 'staging' || grant.environment === 'local_fixture')) return 'data changes are allowed only in an approved test environment';
  if (w.environment !== grant.environment) return 'the data change was approved for another environment';
  if (!grant.origins.includes(w.origin)) return 'the data change was approved for another website';
  if (!(WRITE_METHODS as readonly string[]).includes(w.method)) return 'only POST, PUT, PATCH and DELETE can be approved';
  if (!/^\/[^\s?#]{0,200}$/.test(w.path)) return 'the path must be a same-origin path';
  if (Date.parse(w.expiresAt) <= at) return 'the data-change approval expired';
  if (!w.approvedBy || !w.approvedAt) return 'the buyer has not approved the data change';
  if (!w.isolation?.confirmedAt) return 'the isolation of this environment has not been confirmed';
  if (!Number.isInteger(w.maxCount) || w.maxCount < 1 || w.maxCount > MAX_USES) return `a data change may be sent 1 to ${MAX_USES} times per inspection`;
  const fields = Object.entries(w.fields ?? {}).filter(([, v]) => Array.isArray(v) && v.length);
  if (!w.namespace?.trim() && !fields.length && !(w.pathValues?.length) && !(w.ownAccount && w.role)) return 'the data change names no resource constraint (namespace, allowed values, record ids or the test account\'s own data)';
  if (w.path.includes('*') && !w.pathValues?.length && !w.ownAccount) return 'a path with "*" needs the record ids it may change';
  if (grant.environment === 'staging' && !grant.environmentProof?.token) return 'the test environment has not been given a proof token';
  return null;
}

/** Request body as field → values (form, JSON at any depth by leaf key, multipart); null when it cannot be read. */
export function bodyFields(body: string | null, contentType: string): Record<string, string[]> | null {
  const out: Record<string, string[]> = {};
  const add = (k: string, v: unknown) => { (out[k] ??= []).push(String(v)); };
  if (!body) return out;
  const ct = contentType.toLowerCase();
  try {
    if (ct.includes('json') || /^\s*[{[]/.test(body)) {
      const walk = (v: unknown, k: string) => { if (Array.isArray(v)) v.forEach((x) => walk(x, k)); else if (v && typeof v === 'object') for (const [kk, vv] of Object.entries(v)) walk(vv, kk); else if (k) add(k, v); };
      walk(JSON.parse(body), ''); return out;
    }
    if (ct.includes('multipart/form-data')) {
      for (const m of body.matchAll(/name="([^"]{1,80})"(?:; filename="[^"]*")?\r?\n(?:[^\r\n]*\r?\n)*?\r?\n([\s\S]*?)\r?\n--/g)) add(m[1]!, m[2]!);
      return out;
    }
    if (ct.includes('x-www-form-urlencoded') || /^[\w.%-]+=/.test(body)) { for (const [k, v] of new URLSearchParams(body)) add(k, v); return out; }
  } catch { return null; }
  return null;
}

/** Field names that point at a record: such a field must be constrained by the grant, never sent unchecked. */
const RECORD_FIELD = /^(id|ids|uuid|key|slug)$|[_-](id|ids|uuid|key)$|[a-z](Id|Ids|Uuid|Key)$/;

const segments = (p: string) => p.split('/').filter(Boolean);
/** Path match: "*" is exactly one segment; returns the values of the "*" segments, or null. */
function matchPath(pattern: string, path: string): string[] | null {
  const a = segments(pattern), b = segments(path);
  if (a.length !== b.length) return null;
  const stars: string[] = [];
  for (let i = 0; i < a.length; i++) { if (a[i] === '*') stars.push(decodeURIComponent(b[i]!)); else if (a[i] !== b[i]) return null; }
  return stars;
}

/** GraphQL mutation names in a request (null when the request is not a GraphQL mutation). */
export function graphqlMutations(path: string, body: string | null, query: URLSearchParams): string[] | null {
  const texts: string[] = [];
  const q = query.get('query'); if (q) texts.push(q);
  if (body) { try { const j = JSON.parse(body) as unknown; for (const x of Array.isArray(j) ? j : [j]) if (x && typeof x === 'object' && typeof (x as { query?: unknown }).query === 'string') texts.push((x as { query: string }).query); } catch { if (/graphql/i.test(path)) texts.push(body); } }
  const muts = texts.filter((t) => /^\s*mutation\b/m.test(t));
  if (!muts.length) return null;
  return muts.map((t) => /mutation\s+([A-Za-z_]\w*)/.exec(t)?.[1] ?? '(unnamed)');
}

export interface WriteRequest { method: string; url: string; body: string | null; contentType: string }
export type WriteDecision = { ok: true; grant: WriteGrant } | { ok: false; why: string };

/**
 * May this data-changing request go through? Only when a usable write grant covers it and every resource constraint can
 * be checked on the request itself. `role` is the test account the current check runs as (none = not signed in).
 */
export function authorizeWrite(grant: ScopeGrant, req: WriteRequest, ctx: { role?: string; at?: number }): WriteDecision {
  let u: URL; try { u = new URL(req.url); } catch { return { ok: false, why: 'unreadable address' }; }
  const method = req.method.toUpperCase();
  const usable = (grant.writes ?? []).filter((w) => !writeProblem(w, grant, ctx.at));
  const candidates = usable.map((w) => ({ w, stars: w.method === method && w.origin === u.origin ? matchPath(w.path, u.pathname) : null }))
    .filter((x) => x.stars !== null && (x.w.role ?? null) === (ctx.role ?? null));
  if (!candidates.length) return { ok: false, why: `no approved data change covers ${method} ${u.pathname}${ctx.role ? ` as ${ctx.role}` : ''}` };
  const fields = bodyFields(req.body, req.contentType);
  const reasons: string[] = [];
  for (const { w, stars } of candidates) {
    const why = constraintProblem(w, stars!, fields, req, u);
    if (!why) return { ok: true, grant: w };
    reasons.push(why);
  }
  return { ok: false, why: reasons[0]! };
}

function constraintProblem(w: WriteGrant, stars: string[], fields: Record<string, string[]> | null, req: WriteRequest, u: URL): string | null {
  if (fields === null) return 'the request body could not be read, so its records cannot be checked';
  const all: Record<string, string[]> = { ...fields };
  for (const [k, v] of u.searchParams) (all[k] ??= []).push(v);
  if (stars.length) {
    const ok = w.pathValues?.length ? stars.every((s) => w.pathValues!.includes(s)) : !!w.ownAccount;
    if (!ok) return `the record ${stars.join('/')} in the address is not one of the approved test records`;
  }
  const allowed = w.fields ?? {};
  for (const [k, vals] of Object.entries(all)) {
    const list = allowed[k];
    if (list?.length) { const bad = vals.find((x) => !list.includes(x)); if (bad !== undefined) return `field "${k}" names "${bad.slice(0, 40)}", which is not an approved test value`; }
    else if (RECORD_FIELD.test(k)) return `field "${k}" names a record the approval does not constrain`;
  }
  if (w.namespace?.trim()) {
    const raw = `${decodeURIComponent(u.pathname + u.search)} ${req.body ?? ''}`;
    const text = (() => { try { return decodeURIComponent(raw.replace(/\+/g, ' ')); } catch { return raw; } })();
    if (!text.includes(w.namespace)) return `the request does not carry the approved test-data namespace "${w.namespace}"`;
  }
  const muts = graphqlMutations(u.pathname, req.body, u.searchParams);
  if (muts && muts.some((m) => !(w.graphqlOperations ?? []).includes(m))) return `GraphQL mutation ${muts.find((m) => !(w.graphqlOperations ?? []).includes(m))} is not approved`;
  return null;
}

/** Words that make a GET address an action rather than a page (a link can delete or sign out as well as a form can). */
const GET_ACTION = /^(delete|remove|destroy|erase|purge|cancel|unsubscribe|logout|log-out|signout|sign-out|logoff|revoke|archive|approve|reject|pay|purchase|refund|transfer|withdraw|deactivate|suspend|ban|reset|disable|enable|toggle|confirm-delete)([-_.]|$)/i;
/** Why a GET to the target looks state-changing (null when it reads as an ordinary page or file). */
export function stateChangingGet(url: string): string | null {
  let u: URL; try { u = new URL(url); } catch { return null; }
  const seg = segments(u.pathname).find((s) => GET_ACTION.test(s));
  if (seg) return `the address /${seg} reads as an action, not a page`;
  for (const [k, v] of u.searchParams) if (/^(action|do|op|cmd|method|_method)$/i.test(k) && (GET_ACTION.test(v) || /^(post|put|patch|delete)$/i.test(v))) return `the address asks for "${k}=${v.slice(0, 20)}"`;
  if (graphqlMutations(u.pathname, null, u.searchParams)) return 'a GraphQL mutation sent with GET';
  return null;
}

/** Does the published environment proof carry this grant's token? */
export function proofProblem(text: string | null, status: number | null, token: string): string | null {
  if (status === null) return `${PROOF_PATH} could not be fetched`;
  if (status < 200 || status >= 300) return `${PROOF_PATH} answered HTTP ${status}`;
  if (!(text ?? '').split(/\r?\n/).some((l) => l.trim() === `tengvori-test-environment=${token}`)) return `${PROOF_PATH} does not carry this project's token`;
  return null;
}

/** A granted control's one request must also stay inside its test data: it carries the approved namespace, or every record
 *  it names is one of the approved test values (`fields`). A request whose records cannot be checked is refused. */
export function controlRequestProblem(g: { namespace: string; fields?: Record<string, string[]>; ownAccount?: boolean; role?: string }, req: WriteRequest): string | null {
  let u: URL; try { u = new URL(req.url); } catch { return 'unreadable address'; }
  const fields = bodyFields(req.body, req.contentType);
  if (fields === null) return 'the request body could not be read, so its records cannot be checked';
  const all: Record<string, string[]> = { ...fields };
  for (const [k, v] of u.searchParams) (all[k] ??= []).push(v);
  let constrained = false;
  for (const [k, vals] of Object.entries(all)) {
    const list = g.fields?.[k];
    if (list?.length) { if (vals.some((x) => !list.includes(x))) return `field "${k}" names a value that is not approved test data`; constrained = true; }
    else if (RECORD_FIELD.test(k)) return `field "${k}" names a record the approval does not constrain`;
  }
  const raw = `${u.pathname}${u.search} ${req.body ?? ''}`;
  const text = (() => { try { return decodeURIComponent(raw.replace(/\+/g, ' ')); } catch { return raw; } })();
  // the signed-in test account's own data: no record field was named (any record field was refused above)
  if (!constrained && g.ownAccount && g.role) return null;
  if (!constrained && !(g.namespace && text.includes(g.namespace))) return `the request carries neither the approved test-data namespace "${g.namespace}" nor an approved test record`;
  return null;
}

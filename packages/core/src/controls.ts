// Synthetic test-environment control grants (directive 2026-12-13 §3). A control that pays, orders, cancels or otherwise
// changes data beyond ordinary test records ("Place order (test mode)") stays refused unless the grant names exactly
// that control: environment, origin, role, route, locator, the one request it may produce, expected side effects, the
// data namespace, how many presses, an expiry, the buyer's approval and the developer's confirmation that the
// environment's integrations are sandboxed. A button label or a model's claim is never an authorisation; a model cannot
// create or widen a grant (grants come only from the server-side, versioned scope grant). External communications are
// never granted. At run time the executor lets through only the named request while the control is pressed.
import type { CaseObservation, ControlGrant, InspectionPlan, Locator, ScopeGrant, TestCase } from './types.js';

export const CONTROL_KINDS = ['order', 'payment', 'cancel', 'other'] as const;
const sameLocator = (a: Locator, b: Locator) => {
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
};
const pathOnly = (p: string) => p.split(/[?#]/)[0]!;

/** Why a control grant can never be used with this scope grant (null when it is usable). */
export function controlProblem(g: ControlGrant, grant: ScopeGrant, at = Date.now()): string | null {
  if (grant.actionClass !== 'synthetic_staging' || !(grant.environment === 'staging' || grant.environment === 'local_fixture')) return 'controls are allowed only in an approved test environment';
  if (g.environment !== grant.environment) return 'the control was approved for another environment';
  if (!grant.origins.includes(g.origin)) return 'the control was approved for another website';
  if (!(CONTROL_KINDS as readonly string[]).includes(g.kind)) return 'this kind of operation is never granted';
  if (Date.parse(g.expiresAt) <= at) return 'the control approval expired';
  if (!g.approvedBy || !g.approvedAt) return 'the buyer has not approved the control';
  if (!g.isolation?.confirmedAt) return 'the developer has not confirmed that this environment is isolated';
  if (g.kind === 'payment' && !g.isolation.sandboxPayments) return 'payments need the developer\'s confirmation of a sandbox payment provider';
  if (g.ownAccount && !g.role) return 'a control limited to the test account\'s own data needs the test role it is pressed as';
  if (!Number.isInteger(g.maxCount) || g.maxCount < 1 || g.maxCount > 5) return 'a control may be pressed 1 to 5 times per inspection';
  if (!/^\/[^\s?#]{0,200}$/.test(g.route) || !/^\/[^\s?#]{0,200}$/.test(g.request.path) || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(g.request.method)) return 'the route and request must be same-origin paths with a data-changing method';
  return null;
}

/** The control grant that authorises pressing step `i` of case `c` (exact locator, same role, on the granted route). */
export function grantedControl(grant: ScopeGrant, c: TestCase, i: number, at = Date.now()): ControlGrant | null {
  const s = c.steps[i]; if (!s || s.op !== 'click') return null;
  const nav = c.steps.slice(0, i).filter((x) => x.op === 'navigate').at(-1);
  const route = nav && nav.op === 'navigate' ? pathOnly(nav.path) : null;
  return (grant.controls ?? []).find((g) => !controlProblem(g, grant, at) && (g.role ?? null) === (c.role ?? null) && route === g.route && sameLocator(g.control, s.target)) ?? null;
}

/** How often each granted control would be pressed by the plan (repeats included). */
export function controlUse(plan: InspectionPlan, grant: ScopeGrant, at = Date.now()): Map<string, number> {
  const use = new Map<string, number>();
  for (const c of plan.cases) c.steps.forEach((_, i) => { const g = grantedControl(grant, c, i, at); if (g) use.set(g.id, (use.get(g.id) ?? 0) + (c.repeat?.times ?? 1)); });
  return use;
}

/** Run time: may this data-changing request go through while `g` is being pressed (once)? */
export const requestMatches = (g: ControlGrant, method: string, url: string) => { try { return method.toUpperCase() === g.request.method && new URL(url).origin === g.origin && new URL(url).pathname === g.request.path; } catch { return false; } };

/** A press that made a request its approval does not cover: the check is stopped and says nothing about the software. */
export const controlDoubt = (a: CaseObservation | undefined) => (a?.controlViolation ? `a pressed control made a request its approval does not cover (${a.controlViolation}); the check was stopped, so this is not a finding about the software` : null);

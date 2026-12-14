// AI operations in the control plane: the usage ledger and budget reservations on the database, the platform switches
// (on/off, monthly platform budget, default workspace budget) and the founder's AI panel. Prompts are never stored.
import { randomBytes } from 'node:crypto';
import { AiGateway, AnthropicProvider, MODELS, PRICING_VERSION, routes, usd, type LlmProvider, type Purpose, type UsageRow, type UsageStore } from '@tengvori/ai';
import { type Db, now, setting, setSetting, tx } from './db.js';
import { aiAllowanceMicros, product } from '@tengvori/core';

export const AI_DEFAULTS = { platformMonthlyMicros: 20_000_000, workspaceMonthlyMicros: 2_000_000 };
const STALE_RESERVATION_MS = 15 * 60_000;
export const monthStart = (at = new Date()) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)).toISOString();

export const aiEnabled = (db: Db) => setting(db, 'ai_enabled') === '1';
/** Separately switched AI features (product completion phase 1). Each needs the platform switch AND its own flag; all are
 *  off unless the founder turns them on in Platform admin. Workspace consent and budgets still apply to every call. */
export const AI_FEATURES = ['extract', 'plan', 'adaptive', 'review', 'explain'] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
export const AI_FEATURE_TEXT: Record<AiFeature, string> = {
  extract: 'AI requirement extraction and clarification questions',
  plan: 'AI planning ("Review what we will check" proposals)',
  adaptive: 'Adaptive AI inspection (discovery, planning and bounded investigation inside the approved scope)',
  review: 'AI evidence review of failed AI-proposed checks',
  explain: 'AI plain-language explanations of findings',
};
export const aiFeature = (db: Db, f: AiFeature) => aiEnabled(db) && setting(db, `ai_feature_${f}`) === '1';
/** Founder switch per AI feature (Platform admin); unknown names are ignored. */
export function setAiFeatures(db: Db, by: string | null, on: Partial<Record<AiFeature, boolean>>) {
  for (const f of AI_FEATURES) if (f in on) setSetting(db, `ai_feature_${f}`, on[f] ? '1' : '0', by);
}
/** Set by billing.ts (kept as a hook so this module does not import billing): is the workspace in a payment grace period? */
let inGrace: (db: Db, orgId: string) => boolean = () => false;
export const setGraceCheck = (f: (db: Db, orgId: string) => boolean) => { inGrace = f; };
export const platformBudget = (db: Db) => Number(setting(db, 'ai_platform_budget_micros') ?? AI_DEFAULTS.platformMonthlyMicros);
export const defaultWorkspaceBudget = (db: Db) => Number(setting(db, 'ai_workspace_budget_micros') ?? AI_DEFAULTS.workspaceMonthlyMicros);
export const workspaceBudget = (db: Db, orgId: string) => (db.prepare('SELECT ai_budget_micros FROM org_settings WHERE org_id = ?').get(orgId) as { ai_budget_micros: number | null } | undefined)?.ai_budget_micros ?? defaultWorkspaceBudget(db);

/** The AI allowance a job's paid plan includes, and what was spent from it (this inspection; for a subscription, every
 *  job charged to it in its current period). Child phases of an AI-assisted inspection count toward their parent. */
export function paidAllowance(db: Db, jobId: string): { allowance: number; spent: number } | null {
  const j = db.prepare(`SELECT COALESCE(p.entitlement_id, j.entitlement_id) ent, COALESCE(p.id, j.id) root FROM jobs j LEFT JOIN jobs p ON p.id = j.parent_job_id WHERE j.id = ?`).get(jobId) as { ent: string | null; root: string } | undefined;
  if (!j?.ent) return null;
  const e = db.prepare('SELECT product_id, kind, period_start FROM entitlements WHERE id = ?').get(j.ent) as { product_id: string; kind: string; period_start: string | null } | undefined;
  if (!e) return null;
  const allowance = aiAllowanceMicros(product(e.product_id as Parameters<typeof product>[0]));
  const jobs = e.kind === 'subscription'
    ? (db.prepare('SELECT id FROM jobs WHERE entitlement_id = ? AND created_at >= ?').all(j.ent, e.period_start ?? monthStart()) as { id: string }[]).map((x) => x.id)
    : [j.root];
  const ph = jobs.map(() => '?').join(',') || "''";
  const used = (db.prepare(`SELECT COALESCE(SUM(actual_micros), 0) n FROM ai_usage WHERE job_id IN (${ph}) OR job_id IN (SELECT id FROM jobs WHERE parent_job_id IN (${ph}))`).get(...jobs, ...jobs) as { n: number }).n;
  const held = (db.prepare(`SELECT COALESCE(SUM(micros), 0) n FROM ai_reservations WHERE job_id IN (${ph})`).get(...jobs) as { n: number }).n;
  return { allowance, spent: Number(used) + Number(held) };
}

export class SqliteUsageStore implements UsageStore {
  constructor(private db: Db) {}
  private spent(orgId: string | null): number {
    const since = monthStart();
    const used = orgId === null ? this.db.prepare('SELECT COALESCE(SUM(actual_micros), 0) n FROM ai_usage WHERE at >= ?').get(since) : this.db.prepare('SELECT COALESCE(SUM(actual_micros), 0) n FROM ai_usage WHERE at >= ? AND org_id = ?').get(since, orgId);
    const held = orgId === null ? this.db.prepare('SELECT COALESCE(SUM(micros), 0) n FROM ai_reservations').get() : this.db.prepare('SELECT COALESCE(SUM(micros), 0) n FROM ai_reservations WHERE org_id = ?').get(orgId);
    return Number((used as { n: number }).n) + Number((held as { n: number }).n);
  }
  reserve(orgId: string, jobId: string | null, purpose: Purpose, micros: number) {
    return tx(this.db, () => {
      this.db.prepare('DELETE FROM ai_reservations WHERE created_at < ?').run(Date.now() - STALE_RESERVATION_MS);
      if (!aiEnabled(this.db)) return { ok: false as const, scope: 'disabled' as const };
      // workspace consent is checked before EVERY provider request (phase 2): whatever path asks (a page, a queued job, a
      // retry, an AI-assisted run already in progress), nothing leaves once consent is missing or withdrawn
      if (orgId && !(this.db.prepare('SELECT ai_consent_at FROM org_settings WHERE org_id = ?').get(orgId) as { ai_consent_at: string | null } | undefined)?.ai_consent_at) return { ok: false as const, scope: 'consent' as const };
      // grace period after a failed renewal: reports and data stay available, new AI spending waits for the payment
      if (orgId && inGrace(this.db, orgId)) return { ok: false as const, scope: 'grace' as const };
      if (this.spent(null) + micros > platformBudget(this.db)) return { ok: false as const, scope: 'platform' as const };
      // a job charged to a paid plan spends from that plan's own AI allowance (per inspection, or per period for a
      // subscription), not from the workspace's monthly budget for free use (phase 1 §5); the platform cap always applies
      const paid = jobId ? paidAllowance(this.db, jobId) : null;
      if (paid) { if (paid.spent + micros > paid.allowance) return { ok: false as const, scope: 'workspace' as const }; }
      else if (this.spent(orgId) + micros > workspaceBudget(this.db, orgId)) return { ok: false as const, scope: 'workspace' as const };
      const id = randomBytes(9).toString('base64url');
      this.db.prepare('INSERT INTO ai_reservations (id, org_id, job_id, purpose, micros, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, orgId, jobId, purpose, micros, Date.now());
      return { ok: true as const, id };
    });
  }
  release(id: string) { this.db.prepare('DELETE FROM ai_reservations WHERE id = ?').run(id); }
  record(r: UsageRow) {
    this.db.prepare(`INSERT INTO ai_usage (at, org_id, job_id, purpose, model, provider, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, retries, estimated_micros, actual_micros, latency_ms, ok, error_kind, request_id, pricing_version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(now(), r.orgId, r.jobId, r.purpose, r.model, r.provider, r.usage?.inputTokens ?? null, r.usage?.outputTokens ?? null, r.usage?.cacheReadTokens ?? null, r.usage?.cacheCreationTokens ?? null, r.retries, r.estimatedMicros, r.actualMicros, r.latencyMs, r.ok ? 1 : 0, r.errorKind, r.requestId, r.pricingVersion);
  }
}

export interface AiRuntime { gateway: AiGateway; routes: Record<Purpose, string>; provider: LlmProvider }
/** Build the AI runtime: a provider (Anthropic with a key, or an injected test double) behind the budgeted gateway. */
export function aiRuntime(db: Db, provider: LlmProvider | null, routeOverride?: string): AiRuntime | null {
  if (!provider) return null;
  return { gateway: new AiGateway(provider, new SqliteUsageStore(db)), routes: routes(routeOverride), provider };
}
export const anthropic = (key: string) => (key ? new AnthropicProvider(key) : null);

/** Founder panel data: this month's spend by purpose and model, failures, and the budgets. */
export function aiSummary(db: Db) {
  const since = monthStart();
  const rows = db.prepare(`SELECT purpose, model, COUNT(*) calls, SUM(ok) ok, COALESCE(SUM(input_tokens),0) inp, COALESCE(SUM(output_tokens),0) outp, SUM(actual_micros) cost, SUM(retries) retries, MAX(error_kind) last_error
    FROM ai_usage WHERE at >= ? GROUP BY purpose, model ORDER BY cost DESC`).all(since) as { purpose: string; model: string; calls: number; ok: number; inp: number; outp: number; cost: number; retries: number; last_error: string | null }[];
  const spent = rows.reduce((a, r) => a + Number(r.cost), 0);
  return { since, rows, spent, budget: platformBudget(db), workspaceDefault: defaultWorkspaceBudget(db), enabled: aiEnabled(db), pricingVersion: PRICING_VERSION, models: setting(db, 'ai_models_checked') };
}
export function aiPanel(db: Db, keyConfigured: boolean, h: (s: unknown) => string, post: (a: string, t: string, inner: string, cls?: string) => string, button: (l: string, c?: string) => string, token: string): string {
  const s = aiSummary(db);
  const models = s.models ? JSON.parse(s.models) as { at: string; ids: string[]; error?: string } : null;
  return `<section class="card"><h2>AI (Anthropic)</h2>
<p>${!keyConfigured ? '<span class="b b-warn">No API key</span> AI features fall back to rule-based extraction.' : s.enabled ? '<span class="b b-ok">On</span>' : '<span class="b b-bad">Off</span> No model request is sent.'} Spent this month: <strong>${usd(s.spent)}</strong> of ${usd(s.budget)} platform budget · default workspace budget ${usd(s.workspaceDefault)} · prices ${h(s.pricingVersion)}</p>
${post('/admin/ai', token, `<input type="hidden" name="enabled" value="${s.enabled ? '0' : '1'}"><label class="small">Platform budget (USD/month) <input name="platform" value="${(s.budget / 1e6).toFixed(2)}" inputmode="decimal" maxlength="8"></label> <label class="small">Workspace default (USD/month) <input name="workspace" value="${(s.workspaceDefault / 1e6).toFixed(2)}" inputmode="decimal" maxlength="8"></label> ${button(s.enabled ? 'Save and turn AI off' : 'Save and turn AI on', 'btn small')}`, 'inline aiform')}
${keyConfigured ? post('/admin/ai/models', token, button('Check model access', 'btn small ghost'), 'inline') : ''}
<h3>AI features</h3><p class="muted small">Each feature needs the platform switch above and its own switch. All are off by default; workspace consent and budgets still apply to every call.</p>
${post('/admin/ai/features', token, `${AI_FEATURES.map((f) => `<label class="check"><input type="checkbox" name="f_${f}" value="1"${setting(db, `ai_feature_${f}`) === '1' ? ' checked' : ''}> ${h(AI_FEATURE_TEXT[f])}</label>`).join('')}${button('Save AI features', 'btn small')}`)}
<h3>Workspace AI limits</h3><p class="muted small">A workspace's own monthly AI budget for free use (paid inspections spend their plan's included AI). Empty = the default.</p>
${post('/admin/ai/workspace', token, `<label class="small">Workspace id <input name="org" maxlength="20" pattern="[A-Za-z0-9_-]{4,20}"></label> <label class="small">USD / month <input name="usd" inputmode="decimal" maxlength="8"></label> ${button('Set limit', 'btn small ghost')}`, 'inline')}
${models ? `<p class="muted small">Model access checked ${h(models.at.slice(0, 16).replace('T', ' '))} UTC: ${models.error ? h(models.error) : Object.keys(MODELS).map((m) => `${h(MODELS[m]!.label)} ${models.ids.includes(m) ? 'available' : 'NOT available'}`).join(' · ')}</p>` : ''}
${s.rows.length ? `<table class="mini"><tr><th>Purpose</th><th>Model</th><th>Calls</th><th>Failed</th><th>Tokens in / out</th><th>Cost</th></tr>${s.rows.map((r) => `<tr><td>${h(r.purpose)}</td><td>${h(r.model)}</td><td>${r.calls}</td><td>${r.calls - Number(r.ok)}${r.last_error ? ` (${h(r.last_error)})` : ''}</td><td>${r.inp} / ${r.outp}</td><td>${usd(Number(r.cost))}</td></tr>`).join('')}</table>` : '<p class="muted small">No model requests this month.</p>'}</section>`;
}
export function saveAiSettings(db: Db, by: string, enabled: boolean, platformUsd: string, workspaceUsd: string) {
  const p = Math.round(Number(platformUsd) * 1e6), w = Math.round(Number(workspaceUsd) * 1e6);
  if (!Number.isFinite(p) || !Number.isFinite(w) || p < 0 || w < 0 || p > 1_000 * 1e6 || w > p) throw new Error('Budgets must be numbers; the workspace default cannot exceed the platform budget (max $1000).');
  setSetting(db, 'ai_platform_budget_micros', String(p), by); setSetting(db, 'ai_workspace_budget_micros', String(w), by); setSetting(db, 'ai_enabled', enabled ? '1' : '0', by);
}
export async function checkModels(db: Db, provider: LlmProvider | null, by: string) {
  let v: { at: string; ids: string[]; error?: string };
  try { v = { at: now(), ids: provider instanceof AnthropicProvider ? await provider.models() : [] }; } catch (e) { v = { at: now(), ids: [], error: (e as Error).message.slice(0, 160) }; }
  setSetting(db, 'ai_models_checked', JSON.stringify(v), by);
}

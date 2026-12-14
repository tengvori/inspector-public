// Model registry and pricing catalog (INSPECTOR_AI_INTEGRATION_REPORT.md). Prices are USD per million tokens as published
// on https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-12). Availability is confirmed at runtime
// from the organisation's /v1/models list, never assumed. Costs are integers in micro-dollars (1e-6 USD).
export const PRICING_VERSION = 'anthropic-2026-12-12';

export interface Price { input: number; output: number; cacheWrite5m: number; cacheWrite1h: number; cacheRead: number }
export interface ModelSpec { id: string; label: string; price: Price; longContext?: { aboveInputTokens: number; price: Price } }

export const MODELS: Record<string, ModelSpec> = {
  'claude-haiku-5-5': { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', price: { input: 0.10, output: 0.50, cacheWrite5m: 0.125, cacheWrite1h: 0.20, cacheRead: 0.01 },
    longContext: { aboveInputTokens: 100_000, price: { input: 0.50, output: 2.50, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05 } } },
  'claude-sonnet-5-5': { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', price: { input: 2, output: 10, cacheWrite5m: 2.50, cacheWrite1h: 4, cacheRead: 0.10 } },
};

/** Which model does which job. Cheap model for extraction and wording; the stronger one for planning. Overridable. */
export type Purpose = 'extract_requirements' | 'propose_cases' | 'explain_findings' | 'review_source' | 'review_failure' | 'clarify_requirements';
export const DEFAULT_ROUTES: Record<Purpose, string> = {
  extract_requirements: 'claude-haiku-5-5',
  explain_findings: 'claude-haiku-5-5',
  review_failure: 'claude-sonnet-5-5',
  clarify_requirements: 'claude-haiku-5-5',
  propose_cases: 'claude-sonnet-5-5',
  review_source: 'claude-sonnet-5-5',
};
export function routes(override?: string): Record<Purpose, string> {
  if (!override) return DEFAULT_ROUTES;
  const o = JSON.parse(override) as Partial<Record<Purpose, string>>;
  for (const m of Object.values(o)) if (!m || !MODELS[m]) throw new Error(`unknown model in AI routes: ${m}`);
  return { ...DEFAULT_ROUTES, ...o };
}

export interface Usage { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number }

/** Exact cost of one request from provider-reported usage (long-context tier decided per request). */
export function costMicros(model: string, u: Usage): number {
  const spec = MODELS[model]; if (!spec) throw new Error(`no price for ${model}`);
  const prompt = u.inputTokens + u.cacheReadTokens + u.cacheCreationTokens;
  const p = spec.longContext && prompt > spec.longContext.aboveInputTokens ? spec.longContext.price : spec.price;
  // cache creation is billed at the 5-minute write price unless the caller asked for 1-hour caching (we never do)
  return Math.ceil(u.inputTokens * p.input + u.outputTokens * p.output + u.cacheReadTokens * p.cacheRead + u.cacheCreationTokens * p.cacheWrite5m);
}
/** Worst case for a request before it is sent: every input token at the highest applicable tier, full max_tokens out. */
export function maxCostMicros(model: string, inputTokens: number, maxOutputTokens: number): number {
  const spec = MODELS[model]; if (!spec) throw new Error(`no price for ${model}`);
  const p = spec.longContext && inputTokens > spec.longContext.aboveInputTokens ? spec.longContext.price : spec.price;
  return Math.ceil(inputTokens * p.input + maxOutputTokens * p.output);
}
/** Conservative token estimate for budgeting (about 3 characters per token; real usage reconciles afterwards). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3) + 16;
export const usd = (micros: number) => `$${(micros / 1e6).toFixed(micros < 10_000 ? 4 : 2)}`;

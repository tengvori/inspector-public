// AI gateway: every model request goes through here. Before sending, the worst-case cost is reserved against the
// platform and workspace budgets in one atomic step (concurrent jobs cannot overrun them); afterwards the reservation is
// released and the provider-reported usage is recorded at catalog prices. Logs carry counts and costs, never content.
import { costMicros, maxCostMicros, estimateTokens, PRICING_VERSION, type Purpose, type Usage } from './registry.js';
import { ProviderError, type LlmProvider } from './provider.js';

export interface UsageRow {
  orgId: string; jobId: string | null; purpose: Purpose; model: string; provider: string;
  usage: Usage | null; retries: number; estimatedMicros: number; actualMicros: number; latencyMs: number;
  ok: boolean; errorKind: string | null; requestId: string | null; pricingVersion: string;
}
/** Persistence for reservations and usage (the control plane implements it on its database). */
export interface UsageStore {
  /** Atomically reserve `micros` if platform and workspace month-to-date spend + open reservations stay within limits. */
  reserve(orgId: string, jobId: string | null, purpose: Purpose, micros: number): { ok: true; id: string } | { ok: false; scope: 'platform' | 'workspace' | 'disabled' | 'grace' | 'consent' };
  release(id: string): void;
  record(row: UsageRow): void;
}

export class BudgetExceeded extends Error { constructor(public scope: 'platform' | 'workspace' | 'disabled' | 'grace' | 'consent') { super(scope === 'disabled' ? 'AI processing is switched off' : scope === 'consent' ? 'this workspace has not allowed AI processing' : scope === 'grace' ? 'AI processing is paused while a payment is overdue' : `the ${scope} AI budget for this month is used up`); } }

export interface CallInput { orgId: string; jobId: string | null; purpose: Purpose; model: string; system: string; user: string; maxTokens: number }

export class AiGateway {
  constructor(private provider: LlmProvider, private store: UsageStore, private maxRetries = 2, private sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {}
  get providerName() { return this.provider.name; }

  async call(c: CallInput): Promise<{ text: string; usage: Usage; costMicros: number; stopReason: string }> {
    const estimate = maxCostMicros(c.model, estimateTokens(c.system) + estimateTokens(c.user), c.maxTokens);
    let retries = 0;
    for (;;) {
      const res = this.store.reserve(c.orgId, c.jobId, c.purpose, estimate);
      if (!res.ok) throw new BudgetExceeded(res.scope);
      const t0 = Date.now();
      try {
        const r = await this.provider.complete({ model: c.model, system: c.system, user: c.user, maxTokens: c.maxTokens });
        const actual = costMicros(c.model, r.usage);
        this.store.record({ orgId: c.orgId, jobId: c.jobId, purpose: c.purpose, model: c.model, provider: this.provider.name, usage: r.usage, retries, estimatedMicros: estimate, actualMicros: actual, latencyMs: Date.now() - t0, ok: true, errorKind: null, requestId: r.requestId, pricingVersion: PRICING_VERSION });
        return { text: r.text, usage: r.usage, costMicros: actual, stopReason: r.stopReason };
      } catch (e) {
        const kind = e instanceof ProviderError ? e.kind : 'error';
        // a failed request is not billed by the provider; it is still logged so failures and retries are visible
        this.store.record({ orgId: c.orgId, jobId: c.jobId, purpose: c.purpose, model: c.model, provider: this.provider.name, usage: null, retries, estimatedMicros: estimate, actualMicros: 0, latencyMs: Date.now() - t0, ok: false, errorKind: kind, requestId: null, pricingVersion: PRICING_VERSION });
        if (e instanceof ProviderError && e.retryable && retries < this.maxRetries) { retries++; await this.sleep(1000 * 2 ** retries); continue; }
        throw e;
      } finally { this.store.release(res.id); }
    }
  }
}

/** In-memory store for tests and tools. */
export class MemoryUsageStore implements UsageStore {
  rows: UsageRow[] = []; open = new Map<string, { orgId: string; micros: number }>(); n = 0;
  constructor(public platformLimit: number, public workspaceLimit: number, public enabled = true) {}
  private spent(orgId?: string) { return this.rows.filter((r) => !orgId || r.orgId === orgId).reduce((a, r) => a + r.actualMicros, 0) + [...this.open.values()].filter((o) => !orgId || o.orgId === orgId).reduce((a, o) => a + o.micros, 0); }
  reserve(orgId: string, _job: string | null, _p: Purpose, micros: number) {
    if (!this.enabled) return { ok: false as const, scope: 'disabled' as const };
    if (this.spent() + micros > this.platformLimit) return { ok: false as const, scope: 'platform' as const };
    if (this.spent(orgId) + micros > this.workspaceLimit) return { ok: false as const, scope: 'workspace' as const };
    const id = `r${++this.n}`; this.open.set(id, { orgId, micros }); return { ok: true as const, id };
  }
  release(id: string) { this.open.delete(id); }
  record(row: UsageRow) { this.rows.push(row); }
}

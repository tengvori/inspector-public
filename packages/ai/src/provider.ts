// Provider adapters. The model gets text in and text out: no tools, no terminal, no files, no network. Anything it
// returns is parsed and validated by deterministic code before it can affect a plan or a report.
import type { Usage } from './registry.js';

export interface LlmRequest { model: string; system: string; user: string; maxTokens: number }
export interface LlmResponse { text: string; usage: Usage; stopReason: string; requestId: string | null }

export class ProviderError extends Error {
  constructor(public kind: 'auth' | 'credit' | 'rate_limit' | 'overloaded' | 'invalid_request' | 'server' | 'network' | 'timeout', message: string, public retryable: boolean) { super(message); }
}

export interface LlmProvider { readonly name: string; complete(req: LlmRequest): Promise<LlmResponse> }

/** Anthropic Messages API over fetch (no SDK). The key never appears in logs or errors. */
export class AnthropicProvider implements LlmProvider {
  readonly name = 'anthropic';
  constructor(private apiKey: string, private base = 'https://api.anthropic.com', private timeoutMs = 120_000) {}
  async complete(req: LlmRequest): Promise<LlmResponse> {
    let r: Response;
    try {
      r = await fetch(`${this.base}/v1/messages`, {
        method: 'POST', signal: AbortSignal.timeout(this.timeoutMs),
        headers: { 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: req.model, max_tokens: req.maxTokens, system: req.system, messages: [{ role: 'user', content: req.user }] }),
      });
    } catch (e) {
      const timeout = (e as Error).name === 'TimeoutError';
      throw new ProviderError(timeout ? 'timeout' : 'network', timeout ? 'the AI provider did not answer in time' : 'the AI provider could not be reached', true);
    }
    const requestId = r.headers.get('request-id');
    const body = await r.json().catch(() => null) as { type?: string; error?: { type?: string; message?: string }; content?: { type: string; text?: string }[]; usage?: Record<string, number>; stop_reason?: string } | null;
    if (!r.ok || !body || body.type === 'error') {
      const t = body?.error?.type ?? '', m = (body?.error?.message ?? `HTTP ${r.status}`).slice(0, 200);
      if (r.status === 401 || r.status === 403) throw new ProviderError('auth', 'the AI provider refused the credentials', false);
      if (/credit balance/i.test(m)) throw new ProviderError('credit', 'the AI provider account has no credit', false);
      if (r.status === 429) throw new ProviderError('rate_limit', 'the AI provider rate limit was reached', true);
      if (r.status === 529 || t === 'overloaded_error') throw new ProviderError('overloaded', 'the AI provider is overloaded', true);
      if (r.status >= 500) throw new ProviderError('server', `the AI provider failed (HTTP ${r.status})`, true);
      throw new ProviderError('invalid_request', m, false);
    }
    const u = body.usage ?? {};
    return {
      text: (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join(''),
      usage: { inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheCreationTokens: u.cache_creation_input_tokens ?? 0 },
      stopReason: body.stop_reason ?? '', requestId,
    };
  }
  /** Models this organisation can use (free endpoint; confirms availability without spending). */
  async models(): Promise<string[]> {
    const r = await fetch(`${this.base}/v1/models?limit=100`, { headers: { 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new ProviderError(r.status === 401 ? 'auth' : 'server', `model list failed (HTTP ${r.status})`, false);
    return ((await r.json()) as { data: { id: string }[] }).data.map((m) => m.id);
  }
}

/** Deterministic test double: a pure function of the request, with usage counted like the budget estimate. */
export class MockProvider implements LlmProvider {
  readonly name = 'mock';
  calls: LlmRequest[] = [];
  constructor(private answer: (req: LlmRequest, n: number) => string | ProviderError) {}
  async complete(req: LlmRequest): Promise<LlmResponse> {
    this.calls.push(req);
    const a = this.answer(req, this.calls.length);
    if (a instanceof ProviderError) throw a;
    return { text: a, usage: { inputTokens: Math.ceil((req.system.length + req.user.length) / 4), outputTokens: Math.ceil(a.length / 4), cacheReadTokens: 0, cacheCreationTokens: 0 }, stopReason: 'end_turn', requestId: `mock-${this.calls.length}` };
  }
}

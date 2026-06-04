// Provider seam. The gateway logic never calls `env.AI.run` directly — it talks to
// this interface. Production wires WorkersAiProvider; tests and the public-demo
// fallback wire MockProvider. This is the testability boundary that lets CI go
// green with zero Cloudflare access, and it's the "swap in Claude with one file"
// extension point (an AnthropicProvider would implement the same interface).

import type { ChatMessage, LlmCompletion, LlmProvider } from "./types";

/** Calls Cloudflare Workers AI, optionally routed through an AI Gateway. */
export class WorkersAiProvider implements LlmProvider {
  constructor(
    private ai: Ai,
    public readonly model: string,
    private gatewayId?: string,
    /** Hard cap on generated tokens — bounds cost/latency (OWASP LLM10). */
    private maxTokens = 512,
  ) {}

  maxRetries = 2;

  async complete(messages: ChatMessage[]): Promise<LlmCompletion> {
    const options = this.gatewayId ? { gateway: { id: this.gatewayId } } : undefined;
    // Retry transient upstream failures with exponential backoff before the caller
    // falls back. `as any` because the generated Ai types are model-specific unions.
    const res = (await withRetry(
      () => (this.ai as any).run(this.model, { messages, max_tokens: this.maxTokens }, options),
      this.maxRetries,
    )) as { response?: string; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    return {
      text: res.response ?? "",
      usage:
        res.usage?.prompt_tokens != null
          ? { tokensIn: res.usage.prompt_tokens, tokensOut: res.usage.completion_tokens }
          : undefined,
    };
  }
}

/**
 * Routes a request across an ordered chain of providers, failing over to the next
 * on error. This is the gateway's reliability + multi-model orchestration layer:
 * e.g. [primary model, cheaper secondary model, deterministic mock]. The completion
 * is stamped with the model that actually served, so cost/metering/logging stay
 * accurate and the dashboard shows failovers. Never throws if the last provider
 * (typically the mock) cannot fail.
 */
export class ModelRouter implements LlmProvider {
  readonly model: string;
  constructor(private providers: LlmProvider[]) {
    if (providers.length === 0) throw new Error("ModelRouter needs at least one provider");
    this.model = providers[0].model; // the "primary" model, for cache keys + comparison
  }

  async complete(messages: ChatMessage[]): Promise<LlmCompletion> {
    let lastErr: unknown;
    for (const p of this.providers) {
      try {
        const out = await p.complete(messages);
        return { ...out, model: p.model };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
  }
}

/** Retry a thunk up to `retries` extra times with exponential backoff (50ms, 100ms…). */
export async function withRetry<T>(fn: () => Promise<T>, retries: number): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(50 * 2 ** attempt);
    }
  }
  throw lastErr;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Deterministic provider for tests and the always-on demo fallback. Produces a
 * plausible answer so a recruiter's link never appears broken even if Workers AI
 * is rate-limited, the daily neuron cap is hit, or the binding is absent.
 */
export class MockProvider implements LlmProvider {
  constructor(public readonly model = "mock/echo") {}

  async complete(messages: ChatMessage[]): Promise<LlmCompletion> {
    const user = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const text = `「demo」 You asked: "${user.slice(0, 200)}". This response is served by the Aegis fallback provider (Workers AI was unavailable or the daily budget was reached), so the gateway pipeline — guardrails, budgeting, metering, evals — still runs end to end.`;
    return { text };
  }
}

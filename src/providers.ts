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
  ) {}

  async complete(messages: ChatMessage[]): Promise<LlmCompletion> {
    const options = this.gatewayId ? { gateway: { id: this.gatewayId } } : undefined;
    // `as any` because the generated Ai types are model-specific unions; we read
    // the documented text-generation fields defensively.
    const res = (await (this.ai as any).run(this.model, { messages }, options)) as {
      response?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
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

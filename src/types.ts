// Shared domain types for the Aegis LLM gateway.
// Kept dependency-free so they can be imported by the Worker, tests, and evals.

/** A chat message in the OpenAI/Workers-AI `messages` format. */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Token accounting for a single request. */
export interface Usage {
  tokensIn: number;
  tokensOut: number;
  /** True when counts came from a real tokenizer/usage object, false when estimated. */
  estimated: boolean;
}

/** A tenant / virtual API key. Seeded, not self-service. */
export interface Tenant {
  id: string;
  name: string;
  /** Hard spend cap in USD. Requests are rejected once spend would exceed this. */
  budgetUsd: number;
  /** Per-minute request cap (sliding window). */
  ratePerMin: number;
}

/** Result of running the guardrail layer over a piece of text. */
export interface GuardrailResult {
  /** True if the text is allowed to proceed. */
  allowed: boolean;
  /** Machine-readable reasons, e.g. "pii:email", "injection:ignore_previous". */
  flags: string[];
  /** Text with detected PII redacted (used for output sanitisation / logging). */
  redacted: string;
}

/** The provider abstraction. Production uses Workers AI; tests use a mock. */
export interface LlmProvider {
  readonly model: string;
  complete(messages: ChatMessage[]): Promise<LlmCompletion>;
}

export interface LlmCompletion {
  text: string;
  /** Present when the provider reports real token usage; absent otherwise. */
  usage?: { tokensIn?: number; tokensOut?: number };
  /** The model that actually served the response (set by the ModelRouter on failover). */
  model?: string;
}

/** A persisted record of one gateway request (mirrors the D1 `requests` table). */
export interface RequestRecord {
  id: string;
  ts: number;
  tenant: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
  status: number;
  guardrailFlags: string[];
  cacheHit: boolean;
  /** Online eval score in [0,1]; -1 when not applicable (blocked/error/rate-limited). */
  evalScore: number;
}

/** Outcome of a budget pre-flight check. */
export interface BudgetDecision {
  allowed: boolean;
  spentUsd: number;
  budgetUsd: number;
  remainingUsd: number;
  reason?: "budget_exhausted";
}

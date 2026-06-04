// Token estimation and cost metering.
//
// Workers AI MAY return a `usage` object, but it is not guaranteed (and is absent
// in streaming mode). So budgeting must never *depend* on it: we use real counts
// when present and fall back to a chars/4 estimate otherwise. Either way the
// accounting stays monotonic and the budget cap stays enforceable.

import type { Usage } from "./types";

/** Per-model price table, USD per 1,000,000 tokens. Versioned config, not magic numbers. */
export const PRICING: Record<string, { inputPerM: number; outputPerM: number }> = {
  "@cf/meta/llama-3.1-8b-instruct": { inputPerM: 0.15, outputPerM: 0.29 },
  "@cf/meta/llama-3.1-8b-instruct-fp8": { inputPerM: 0.15, outputPerM: 0.29 },
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": { inputPerM: 0.29, outputPerM: 2.25 },
};

/** Conservative fallback price for an unknown model, so cost is never silently 0. */
export const FALLBACK_PRICE = { inputPerM: 0.5, outputPerM: 1.5 };

/**
 * Rough token estimate. The ~4-chars-per-token heuristic is standard for English
 * and good enough to bound a budget; we mark these counts as `estimated: true`.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Reconcile token usage from a provider response. Prefer reported counts; fall
 * back to character-based estimation against the actual prompt/output text.
 */
export function reconcileUsage(
  reported: { tokensIn?: number; tokensOut?: number } | undefined,
  promptText: string,
  outputText: string,
): Usage {
  const hasReal = reported?.tokensIn != null && reported?.tokensOut != null;
  if (hasReal) {
    return { tokensIn: reported!.tokensIn!, tokensOut: reported!.tokensOut!, estimated: false };
  }
  return {
    tokensIn: estimateTokens(promptText),
    tokensOut: estimateTokens(outputText),
    estimated: true,
  };
}

/** Compute USD cost for a usage record under a given model's pricing. */
export function costUsd(model: string, usage: Usage): number {
  const price = PRICING[model] ?? FALLBACK_PRICE;
  const cost =
    (usage.tokensIn / 1_000_000) * price.inputPerM +
    (usage.tokensOut / 1_000_000) * price.outputPerM;
  // Round to 6 decimals (micro-dollars) to avoid float dust accumulating in the ledger.
  return Math.round(cost * 1e6) / 1e6;
}

/**
 * Pre-flight cost estimate used to reject obviously-over-budget requests before
 * spending an inference call. Assumes a configurable max output length.
 */
export function preflightCostUsd(model: string, promptText: string, maxOutputTokens = 512): number {
  const usage: Usage = {
    tokensIn: estimateTokens(promptText),
    tokensOut: maxOutputTokens,
    estimated: true,
  };
  return costUsd(model, usage);
}

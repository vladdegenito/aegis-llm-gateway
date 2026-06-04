// Budget decision logic (pure). The atomic enforcement lives in storage.ts, which
// uses a conditional D1 UPDATE so concurrent requests cannot race past the cap.
//
// Interview talking point: OpenAI's project "budgets" are soft alerts — requests
// keep flowing past them. Aegis enforces a HARD cap: once spend would exceed the
// limit, the request is rejected (HTTP 402). Anthropic workspaces work this way too.

import type { BudgetDecision } from "./types";

/**
 * Decide whether a request costing `incomingCostUsd` may proceed for a tenant that
 * has already spent `spentUsd` against a `budgetUsd` cap. Pure and unit-testable.
 */
export function decideBudget(
  spentUsd: number,
  incomingCostUsd: number,
  budgetUsd: number,
): BudgetDecision {
  const remainingUsd = round6(budgetUsd - spentUsd);
  const allowed = spentUsd + incomingCostUsd <= budgetUsd;
  return {
    allowed,
    spentUsd: round6(spentUsd),
    budgetUsd,
    remainingUsd: Math.max(0, remainingUsd),
    reason: allowed ? undefined : "budget_exhausted",
  };
}

/** Fraction of budget consumed, clamped to [0,1]. Drives the dashboard burn-down bar. */
export function budgetUtilisation(spentUsd: number, budgetUsd: number): number {
  if (budgetUsd <= 0) return 1;
  return Math.min(1, Math.max(0, spentUsd / budgetUsd));
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

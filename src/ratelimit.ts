// Per-tenant rate limiting via a fixed-window counter in KV.
//
// KV is eventually consistent, which is acceptable here: a rate limit is a coarse
// abuse control, not a financial ledger (that's the budget, which lives in D1).
// We state this split deliberately — right consistency model for each concern.

export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

export interface RateDecision {
  allowed: boolean;
  count: number;
  limit: number;
  /** Seconds until the current window resets. */
  resetIn: number;
}

/** Window key bucketed to the minute, so counters expire naturally. */
export function windowKey(tenant: string, nowMs: number): string {
  const minute = Math.floor(nowMs / 60_000);
  return `rl:${tenant}:${minute}`;
}

/**
 * Increment-and-check a tenant's per-minute counter. Returns the decision; the
 * caller rejects with HTTP 429 when `allowed` is false.
 */
export async function checkRate(
  kv: KvLike,
  tenant: string,
  limitPerMin: number,
  nowMs: number,
): Promise<RateDecision> {
  const key = windowKey(tenant, nowMs);
  const current = Number((await kv.get(key)) ?? 0);
  const count = current + 1;
  const resetIn = 60 - Math.floor((nowMs % 60_000) / 1000);
  // TTL slightly longer than the window to avoid premature eviction mid-minute.
  await kv.put(key, String(count), { expirationTtl: 120 });
  return { allowed: count <= limitPerMin, count, limit: limitPerMin, resetIn };
}

// Persistence layer. D1 (SQLite) is the source of truth for the spend ledger and
// the audit log; KV holds the rate-limit counters (see ratelimit.ts).
//
// The spend charge uses an ATOMIC conditional UPDATE:
//   UPDATE tenants SET spent = spent + :c WHERE id = :t AND spent + :c <= budget
// If zero rows change, the cap would be exceeded and we reject — no read-modify-write
// race under concurrency. Tradeoff (say this in interview): D1 is regional; a Durable
// Object would give globally-strong consistency. D1 is the right call for this scope.

import type { RequestRecord, Tenant } from "./types";

export class Store {
  constructor(private db: D1Database) {}

  async getTenant(id: string): Promise<Tenant | null> {
    const row = await this.db
      .prepare("SELECT id, name, budget_usd, rate_per_min FROM tenants WHERE id = ?")
      .bind(id)
      .first<{ id: string; name: string; budget_usd: number; rate_per_min: number }>();
    if (!row) return null;
    return { id: row.id, name: row.name, budgetUsd: row.budget_usd, ratePerMin: row.rate_per_min };
  }

  /** Resolve a tenant from its virtual API key (the gateway's auth principal). */
  async getTenantByApiKey(apiKey: string): Promise<Tenant | null> {
    const row = await this.db
      .prepare("SELECT id, name, budget_usd, rate_per_min FROM tenants WHERE api_key = ?")
      .bind(apiKey)
      .first<{ id: string; name: string; budget_usd: number; rate_per_min: number }>();
    if (!row) return null;
    return { id: row.id, name: row.name, budgetUsd: row.budget_usd, ratePerMin: row.rate_per_min };
  }

  async listTenants(): Promise<(Tenant & { spentUsd: number })[]> {
    const res = await this.db
      .prepare("SELECT id, name, budget_usd, rate_per_min, spent_usd FROM tenants ORDER BY name")
      .all<{ id: string; name: string; budget_usd: number; rate_per_min: number; spent_usd: number }>();
    return (res.results ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      budgetUsd: r.budget_usd,
      ratePerMin: r.rate_per_min,
      spentUsd: r.spent_usd,
    }));
  }

  /** Current running spend for a tenant (drives budget panels in responses). */
  async getTenantSpend(id: string): Promise<number> {
    const row = await this.db
      .prepare("SELECT spent_usd FROM tenants WHERE id = ?")
      .bind(id)
      .first<{ spent_usd: number }>();
    return row?.spent_usd ?? 0;
  }

  /** Atomically charge `costUsd` to a tenant iff it keeps spend within budget. */
  async tryCharge(id: string, costUsd: number): Promise<{ ok: boolean; spentUsd: number }> {
    const upd = await this.db
      .prepare(
        "UPDATE tenants SET spent_usd = spent_usd + ?1 WHERE id = ?2 AND spent_usd + ?1 <= budget_usd",
      )
      .bind(costUsd, id)
      .run();
    const ok = (upd.meta?.changes ?? 0) === 1;
    const row = await this.db
      .prepare("SELECT spent_usd FROM tenants WHERE id = ?")
      .bind(id)
      .first<{ spent_usd: number }>();
    return { ok, spentUsd: row?.spent_usd ?? 0 };
  }

  /** Reconcile a pre-charged estimate to the real cost after the call completes. */
  async reconcile(id: string, estimatedUsd: number, actualUsd: number): Promise<void> {
    await this.db
      .prepare("UPDATE tenants SET spent_usd = MAX(0, spent_usd - ?1 + ?2) WHERE id = ?3")
      .bind(estimatedUsd, actualUsd, id)
      .run();
  }

  /** Refund a pre-charge when the upstream call failed (no inference happened). */
  async refund(id: string, estimatedUsd: number): Promise<void> {
    await this.db
      .prepare("UPDATE tenants SET spent_usd = MAX(0, spent_usd - ?1) WHERE id = ?2")
      .bind(estimatedUsd, id)
      .run();
  }

  async logRequest(r: RequestRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO requests
         (id, ts, tenant, model, tokens_in, tokens_out, cost_usd, latency_ms, status, guardrail_flags, cache_hit, eval_score)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        r.id,
        r.ts,
        r.tenant,
        r.model,
        r.tokensIn,
        r.tokensOut,
        r.costUsd,
        r.latencyMs,
        r.status,
        JSON.stringify(r.guardrailFlags),
        r.cacheHit ? 1 : 0,
        r.evalScore,
      )
      .run();
  }

  async recentRequests(limit = 20): Promise<RequestRecord[]> {
    const res = await this.db
      .prepare(
        `SELECT id, ts, tenant, model, tokens_in, tokens_out, cost_usd, latency_ms, status, guardrail_flags, cache_hit, eval_score
         FROM requests ORDER BY ts DESC LIMIT ?`,
      )
      .bind(limit)
      .all<any>();
    return (res.results ?? []).map(rowToRecord);
  }

  /** Aggregate metrics over the last `windowMs` for the dashboard KPIs/charts. */
  async metrics(windowMs: number, nowMs: number): Promise<MetricsSnapshot> {
    const since = nowMs - windowMs;
    const agg = await this.db
      .prepare(
        `SELECT
           COUNT(*) AS requests,
           COALESCE(SUM(tokens_in + tokens_out),0) AS tokens,
           COALESCE(SUM(cost_usd),0) AS spend,
           COALESCE(SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END),0) AS errors,
           COALESCE(SUM(CASE WHEN guardrail_flags != '[]' THEN 1 ELSE 0 END),0) AS guardrail_hits,
           COALESCE(SUM(cache_hit),0) AS cache_hits,
           COALESCE(AVG(CASE WHEN eval_score >= 0 THEN eval_score END),0) AS avg_eval
         FROM requests WHERE ts >= ?`,
      )
      .bind(since)
      .first<any>();

    // p50/p95 latency over the window (small data set — sort in JS).
    const lat = await this.db
      .prepare("SELECT latency_ms FROM requests WHERE ts >= ? AND status < 400 ORDER BY latency_ms")
      .bind(since)
      .all<{ latency_ms: number }>();
    const latencies = (lat.results ?? []).map((r) => r.latency_ms);

    const tenants = await this.listTenants();
    return {
      requests: agg?.requests ?? 0,
      tokens: agg?.tokens ?? 0,
      spendUsd: round6(agg?.spend ?? 0),
      errors: agg?.errors ?? 0,
      guardrailHits: agg?.guardrail_hits ?? 0,
      cacheHits: agg?.cache_hits ?? 0,
      avgEval: Math.round((agg?.avg_eval ?? 0) * 1000) / 1000,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      tenants,
    };
  }
}

export interface MetricsSnapshot {
  requests: number;
  tokens: number;
  spendUsd: number;
  errors: number;
  guardrailHits: number;
  cacheHits: number;
  avgEval: number;
  p50: number;
  p95: number;
  tenants: (Tenant & { spentUsd: number })[];
}

function rowToRecord(r: any): RequestRecord {
  return {
    id: r.id,
    ts: r.ts,
    tenant: r.tenant,
    model: r.model,
    tokensIn: r.tokens_in,
    tokensOut: r.tokens_out,
    costUsd: r.cost_usd,
    latencyMs: r.latency_ms,
    status: r.status,
    guardrailFlags: safeParse(r.guardrail_flags),
    cacheHit: r.cache_hit === 1,
    evalScore: r.eval_score ?? -1,
  };
}

function safeParse(s: string): string[] {
  try {
    return JSON.parse(s);
  } catch {
    return [];
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

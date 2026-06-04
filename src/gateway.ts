// The gateway pipeline: one function that runs a request through every control in
// the right order. Dependency-injected (Store, KV, provider) so it can be tested
// without Cloudflare. Order matters and is defensible:
//   rate-limit → input guardrails → budget pre-charge → inference → reconcile →
//   output guardrails → eval → audit log.

import { decideBudget } from "./budget";
import { getCached, putCached } from "./cache";
import { costUsd, preflightCostUsd, reconcileUsage } from "./cost";
import { latencyScore } from "./eval";
import { inspect, redactSystemPromptLeak } from "./guardrails";
import { checkRate, type KvLike } from "./ratelimit";
import type { LlmProvider, Tenant } from "./types";
import type { Store } from "./storage";

export interface GatewayDeps {
  store: Store;
  kv: KvLike;
  provider: LlmProvider;
  /** Fallback used when the primary provider throws (keeps the demo link alive). */
  fallback?: LlmProvider;
  now: () => number;
  newId: () => string;
}

export interface ChatResult {
  status: "allowed" | "blocked" | "rate_limited" | "budget_exhausted" | "error";
  httpStatus: number;
  id: string;
  response: string | null;
  model: string;
  tokens: { prompt: number; completion: number; total: number };
  cost_usd: number;
  latency_ms: number;
  guardrails: { passed: boolean; checks: GuardrailCheck[]; blocked_reason: string | null };
  eval: { overall: number; safety: number; latency: number } | null;
  budget: { used_usd: number; cap_usd: number };
  fallback_used: boolean;
  cache_hit: boolean;
  /** Seconds until the rate-limit window resets (only meaningful on 429). */
  retry_after?: number;
}

interface GuardrailCheck {
  name: string;
  result: "pass" | "fail";
  detail?: string;
}

const SYSTEM_PROMPT =
  "You are Aegis, a helpful assistant served through a secure LLM gateway. Be concise.";
/** A distinctive fragment of the system prompt; if it appears in output, that's a leak. */
const SYSTEM_PROMPT_MARKER = "served through a secure LLM gateway";
const SLO_LATENCY_MS = 3000;
const MAX_OUTPUT_TOKENS = 512;

export async function handleChat(
  deps: GatewayDeps,
  tenant: Tenant,
  prompt: string,
): Promise<ChatResult> {
  const { store, kv, provider } = deps;
  const id = deps.newId();
  const startedAt = deps.now();
  const base = blankResult(id, provider.model, tenant);

  // 1. Rate limit (KV, per-minute window).
  const rate = await checkRate(kv, tenant.id, tenant.ratePerMin, startedAt);
  if (!rate.allowed) {
    return finalize(
      deps,
      tenant,
      { ...base, status: "rate_limited", httpStatus: 429, retry_after: rate.resetIn },
      startedAt,
      [],
    );
  }

  // 2. Input guardrails — block prompt injection / leaked secrets before inference.
  const inGuard = inspect(prompt, "input");
  if (!inGuard.allowed) {
    const checks = toChecks(inGuard.flags);
    return finalize(
      deps,
      tenant,
      {
        ...base,
        status: "blocked",
        httpStatus: 200,
        guardrails: { passed: false, checks, blocked_reason: inGuard.flags[0] ?? "blocked" },
      },
      startedAt,
      inGuard.flags,
    );
  }

  // 2b. Exact-match cache — a hit skips inference entirely (free, near-instant).
  const cached = await getCached(kv, provider.model, inGuard.redacted);
  if (cached !== null) {
    const latency = deps.now() - startedAt;
    await store.logRequest({
      id, ts: startedAt, tenant: tenant.id, model: provider.model,
      tokensIn: 0, tokensOut: 0, costUsd: 0, latencyMs: latency, status: 200,
      guardrailFlags: inGuard.flags, cacheHit: true, evalScore: 1,
    });
    return {
      ...base,
      status: "allowed",
      response: cached,
      latency_ms: latency,
      guardrails: { passed: true, checks: toChecks(inGuard.flags), blocked_reason: null },
      eval: { overall: 1, safety: 1, latency: 1 },
      budget: { used_usd: await store.getTenantSpend(tenant.id), cap_usd: tenant.budgetUsd },
      cache_hit: true,
    };
  }

  // 3. Budget pre-charge — atomic, concurrency-safe hard cap.
  const estCost = preflightCostUsd(provider.model, prompt, MAX_OUTPUT_TOKENS);
  const charge = await store.tryCharge(tenant.id, estCost);
  if (!charge.ok) {
    const decision = decideBudget(charge.spentUsd, estCost, tenant.budgetUsd);
    return finalize(
      deps,
      tenant,
      {
        ...base,
        status: "budget_exhausted",
        httpStatus: 402,
        budget: { used_usd: decision.spentUsd, cap_usd: tenant.budgetUsd },
      },
      startedAt,
      [],
    );
  }

  // 4. Inference. The provider is typically a ModelRouter (primary → secondary →
  // mock), so failover is handled inside it; the completion reports which model
  // actually served. deps.fallback is a last-resort safety if even that throws.
  let text = "";
  let reported: { tokensIn?: number; tokensOut?: number } | undefined;
  let servedModel = provider.model;
  let fallbackUsed = false;
  try {
    const out = await provider.complete([
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: inGuard.redacted },
    ]);
    text = out.text;
    reported = out.usage;
    servedModel = out.model ?? provider.model;
    fallbackUsed = servedModel !== provider.model;
  } catch {
    if (deps.fallback) {
      fallbackUsed = true;
      const out = await deps.fallback.complete([{ role: "user", content: inGuard.redacted }]);
      text = out.text;
      servedModel = out.model ?? deps.fallback.model;
    } else {
      await store.refund(tenant.id, estCost);
      return finalize(deps, tenant, { ...base, status: "error", httpStatus: 502 }, startedAt, []);
    }
  }

  // 5. Reconcile real cost into the ledger (priced by the model that served).
  const usage = reconcileUsage(reported, inGuard.redacted, text);
  const actualCost = costUsd(servedModel, usage);
  await store.reconcile(tenant.id, estCost, actualCost);

  // 6. Output guardrails — redact PII the model emitted, then check for
  // system-prompt leakage (OWASP LLM07).
  const outGuard = inspect(text, "output");
  const leak = redactSystemPromptLeak(outGuard.redacted, SYSTEM_PROMPT_MARKER);
  const outText = leak.redacted;
  const allFlags = [...inGuard.flags, ...outGuard.flags, ...(leak.leaked ? ["leak:system_prompt"] : [])];
  const checks = toChecks(allFlags);

  // Cache the redacted response for identical future prompts (real responses only,
  // not fallback output, and only when no guardrail fired).
  if (!fallbackUsed && allFlags.length === 0) {
    await putCached(kv, provider.model, inGuard.redacted, outText);
  }

  // 7. Lightweight online eval (no ground truth available for arbitrary prompts).
  const latency = deps.now() - startedAt;
  const safety = allFlags.some((f) => f.startsWith("secret:") || f.startsWith("leak:")) ? 0 : 1;
  const lat = latencyScore(latency, SLO_LATENCY_MS);
  const overall = Math.round(((safety + lat) / 2) * 1000) / 1000;

  const tenantAfter = await store.getTenantSpend(tenant.id);
  const result: ChatResult = {
    ...base,
    status: "allowed",
    httpStatus: 200,
    model: servedModel,
    response: outText,
    tokens: { prompt: usage.tokensIn, completion: usage.tokensOut, total: usage.tokensIn + usage.tokensOut },
    cost_usd: actualCost,
    latency_ms: latency,
    guardrails: { passed: true, checks, blocked_reason: null },
    eval: { overall, safety, latency: lat },
    budget: { used_usd: tenantAfter, cap_usd: tenant.budgetUsd },
    fallback_used: fallbackUsed,
    cache_hit: false,
  };

  // 8. Audit log.
  await store.logRequest({
    id,
    ts: startedAt,
    tenant: tenant.id,
    model: servedModel,
    tokensIn: usage.tokensIn,
    tokensOut: usage.tokensOut,
    costUsd: actualCost,
    latencyMs: latency,
    status: 200,
    guardrailFlags: allFlags,
    cacheHit: false,
    evalScore: overall,
  });

  return result;
}

function blankResult(id: string, model: string, tenant: Tenant): ChatResult {
  return {
    status: "allowed",
    httpStatus: 200,
    id,
    response: null,
    model,
    tokens: { prompt: 0, completion: 0, total: 0 },
    cost_usd: 0,
    latency_ms: 0,
    guardrails: { passed: true, checks: [], blocked_reason: null },
    eval: null,
    budget: { used_usd: 0, cap_usd: tenant.budgetUsd },
    fallback_used: false,
    cache_hit: false,
  };
}

/** Persist + stamp latency/budget for the non-success terminal paths. */
async function finalize(
  deps: GatewayDeps,
  tenant: Tenant,
  r: ChatResult,
  startedAt: number,
  flags: string[],
): Promise<ChatResult> {
  const latency = deps.now() - startedAt;
  const used = await deps.store.getTenantSpend(tenant.id);
  const out: ChatResult = {
    ...r,
    latency_ms: latency,
    budget: { used_usd: used, cap_usd: tenant.budgetUsd },
  };
  await deps.store.logRequest({
    id: r.id,
    ts: startedAt,
    tenant: tenant.id,
    model: r.model,
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    latencyMs: latency,
    status: r.httpStatus,
    guardrailFlags: flags,
    cacheHit: false,
    evalScore: -1,
  });
  return out;
}

function toChecks(flags: string[]): GuardrailCheck[] {
  const families = ["pii", "injection", "secret", "leak"];
  const label: Record<string, string> = {
    injection: "prompt_injection",
    leak: "system_prompt_leak",
  };
  return families.map((fam) => {
    const hit = flags.find((f) => f.startsWith(fam + ":"));
    return {
      name: label[fam] ?? fam,
      result: hit ? "fail" : "pass",
      detail: hit,
    };
  });
}

// Exact-match response cache in KV. Keyed by a SHA-256 of model + redacted prompt,
// so identical requests skip inference entirely — a real cost-monitoring win that
// makes the dashboard's cache_hit metric meaningful. We cache the POST-guardrail
// (redacted) text, so a cache hit can never replay un-redacted PII.

import type { KvLike } from "./ratelimit";

const PREFIX = "cache:";
const DEFAULT_TTL = 300; // seconds

/** Stable cache key: SHA-256 over the model and the redacted prompt. */
export async function cacheKey(model: string, redactedPrompt: string): Promise<string> {
  const data = new TextEncoder().encode(`${model}\n${redactedPrompt}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return PREFIX + hex;
}

export async function getCached(
  kv: KvLike,
  model: string,
  redactedPrompt: string,
): Promise<string | null> {
  return kv.get(await cacheKey(model, redactedPrompt));
}

export async function putCached(
  kv: KvLike,
  model: string,
  redactedPrompt: string,
  text: string,
  ttl = DEFAULT_TTL,
): Promise<void> {
  await kv.put(await cacheKey(model, redactedPrompt), text, { expirationTtl: ttl });
}

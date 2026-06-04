// Aegis Worker entrypoint. One artifact serves the dashboard UI and the gateway
// API, so the whole demo lives behind a single URL. Routing is explicit and small.

import dashboardHtml from "../public/index.html";
import { handleChat } from "./gateway";
import { ModelRouter, MockProvider, WorkersAiProvider } from "./providers";
import { Store } from "./storage";
import type { LlmProvider, Tenant } from "./types";

export interface Env {
  AI?: Ai;
  CACHE: KVNamespace;
  DB: D1Database;
  MODEL?: string;
  SECONDARY_MODEL?: string;
  GATEWAY_ID?: string;
  PUBLIC_TENANT_KEY?: string;
  ENVIRONMENT?: string;
}

const DEFAULT_MODEL = "@cf/meta/llama-3.1-8b-instruct";
const DEFAULT_SECONDARY = "@cf/meta/llama-3.1-8b-instruct-fp8";

const ROBOTS_TXT = `User-agent: *
Allow: /$
Allow: /architecture
Disallow: /api/
Disallow: /v1/
`;

// RFC 9116 security.txt — a machine-readable vulnerability-disclosure contact.
const SECURITY_TXT = `Contact: mailto:hirevlad1@gmail.com
Contact: tel:+1-512-336-9618
Expires: 2027-06-04T00:00:00.000Z
Preferred-Languages: en
Canonical: https://aegis.draft-test.com/.well-known/security.txt
Policy: https://github.com/vladdegenito/aegis-llm-gateway/blob/main/SECURITY.md
`;

/** Build the model-routing chain: primary → secondary → deterministic mock. */
function buildProvider(env: Env, model: string): LlmProvider {
  const secondary = env.SECONDARY_MODEL || DEFAULT_SECONDARY;
  if (!env.AI) return new MockProvider(model);
  const chain: LlmProvider[] = [new WorkersAiProvider(env.AI, model, env.GATEWAY_ID || undefined)];
  if (secondary && secondary !== model) {
    chain.push(new WorkersAiProvider(env.AI, secondary, env.GATEWAY_ID || undefined));
  }
  chain.push(new MockProvider(model));
  return new ModelRouter(chain);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      if (request.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        return html(dashboardHtml);
      }
      if (pathname === "/robots.txt") return text(ROBOTS_TXT);
      if (pathname === "/.well-known/security.txt" || pathname === "/security.txt") {
        return text(SECURITY_TXT);
      }
      if (pathname === "/api/health") return json(await health(env));
      if (pathname === "/api/metrics") return json(await metrics(env, url));
      if (pathname === "/api/logs") return json(await logs(env));
      if (pathname === "/api/chat" && request.method === "POST") return chat(env, request, "public");
      if (pathname === "/v1/chat" && request.method === "POST") return chat(env, request, "auth");
      if (pathname === "/v1/chat/completions" && request.method === "POST") return openaiChat(env, request);
      return json({ error: "not_found" }, 404);
    } catch (err) {
      // Fail-closed: if the budget ledger / audit store is unreachable we REJECT
      // rather than serve unmetered, unaudited traffic. Stated policy, not an accident.
      // The raw error is logged server-side, never leaked to the client (ASVS V7.1.1).
      console.error("aegis fail-closed:", String(err));
      return json({ error: "service_unavailable", fail_closed: true }, 503);
    }
  },
} satisfies ExportedHandler<Env>;

// --- route handlers -------------------------------------------------------

async function health(env: Env) {
  let dbOk = false;
  try {
    await env.DB.prepare("SELECT 1").first();
    dbOk = true;
  } catch {
    /* report below */
  }
  return {
    status: dbOk ? "ok" : "degraded",
    environment: env.ENVIRONMENT ?? "local",
    model: env.MODEL ?? DEFAULT_MODEL,
    ai_binding: Boolean(env.AI),
    time: new Date().toISOString(),
  };
}

async function metrics(env: Env, url: URL) {
  const store = new Store(env.DB);
  const windowMs = parseWindow(url.searchParams.get("window"));
  const snap = await store.metrics(windowMs, Date.now());
  const recent = await store.recentRequests(20);
  return { window_ms: windowMs, ...snap, recent };
}

async function logs(env: Env) {
  const store = new Store(env.DB);
  return { recent: await store.recentRequests(50) };
}

async function chat(env: Env, request: Request, mode: "public" | "auth"): Promise<Response> {
  const store = new Store(env.DB);
  const body = (await request.json().catch(() => ({}))) as { prompt?: string };
  const prompt = (body.prompt ?? "").trim();
  if (!prompt) return json({ error: "missing_prompt" }, 400);
  if (prompt.length > 4000) return json({ error: "prompt_too_long" }, 413);

  // Resolve the tenant (auth principal).
  let tenant: Tenant | null;
  if (mode === "auth") {
    const key = bearer(request);
    if (!key) return json({ error: "unauthorized", detail: "missing Bearer API key" }, 401);
    tenant = await store.getTenantByApiKey(key);
    if (!tenant) return json({ error: "unauthorized", detail: "unknown API key" }, 401);
  } else {
    tenant = env.PUBLIC_TENANT_KEY ? await store.getTenantByApiKey(env.PUBLIC_TENANT_KEY) : null;
    if (!tenant) tenant = { id: "public-demo", name: "Public Demo", budgetUsd: 1, ratePerMin: 10 };
  }

  const model = env.MODEL ?? DEFAULT_MODEL;
  const result = await handleChat(deps(env, buildProvider(env, model), model), tenant, prompt);

  const headers: Record<string, string> = { "x-request-id": result.id };
  if (result.retry_after != null) headers["retry-after"] = String(result.retry_after);
  headers["x-ratelimit-limit"] = String(tenant.ratePerMin);
  return json(result, result.httpStatus, headers);
}

/** OpenAI-compatible Chat Completions endpoint — proves drop-in compatibility. */
async function openaiChat(env: Env, request: Request): Promise<Response> {
  const store = new Store(env.DB);
  const key = bearer(request);
  if (!key) return json({ error: { message: "missing Bearer API key", type: "invalid_request_error" } }, 401);
  const tenant = await store.getTenantByApiKey(key);
  if (!tenant) return json({ error: { message: "unknown API key", type: "invalid_request_error" } }, 401);

  const body = (await request.json().catch(() => ({}))) as {
    model?: string;
    messages?: { role: string; content: string }[];
  };
  const userMsg = [...(body.messages ?? [])].reverse().find((m) => m.role === "user")?.content?.trim();
  if (!userMsg) return json({ error: { message: "no user message", type: "invalid_request_error" } }, 400);

  const model = body.model || env.MODEL || DEFAULT_MODEL;
  const r = await handleChat(deps(env, buildProvider(env, model), model), tenant, userMsg);

  if (r.status === "blocked")
    return json({ error: { message: `blocked by guardrail: ${r.guardrails.blocked_reason}`, type: "content_filter" } }, 200);
  if (r.status === "budget_exhausted")
    return json({ error: { message: "tenant budget exhausted (hard cap)", type: "insufficient_quota" } }, 402);
  if (r.status === "rate_limited")
    return json({ error: { message: "rate limit exceeded", type: "rate_limit_error" } }, 429, { "retry-after": String(r.retry_after ?? 60) });

  // OpenAI ChatCompletion response shape.
  return json(
    {
      id: "chatcmpl-" + r.id,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, message: { role: "assistant", content: r.response ?? "" }, finish_reason: "stop" }],
      usage: { prompt_tokens: r.tokens.prompt, completion_tokens: r.tokens.completion, total_tokens: r.tokens.total },
      // Aegis extensions (namespaced so OpenAI clients ignore them).
      aegis: { cost_usd: r.cost_usd, eval: r.eval, cache_hit: r.cache_hit, guardrails: r.guardrails },
    },
    200,
    { "x-request-id": r.id },
  );
}

/** Shared gateway dependency wiring. */
function deps(env: Env, primary: LlmProvider, model: string) {
  return {
    store: new Store(env.DB),
    kv: env.CACHE,
    provider: primary,
    fallback: new MockProvider(model),
    now: () => Date.now(),
    newId: () => "req_" + crypto.randomUUID().slice(0, 8),
  };
}

// --- helpers --------------------------------------------------------------

function bearer(request: Request): string | null {
  const h = request.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

function parseWindow(raw: string | null): number {
  const map: Record<string, number> = { "1h": 3_600_000, "24h": 86_400_000, "7d": 604_800_000 };
  return map[raw ?? "24h"] ?? 86_400_000;
}

// Security headers applied to every response. The dashboard is fully self-contained
// (no external origins), so the CSP is strict apart from inline style/script which
// the single-file page requires — a deliberate, documented tradeoff.
const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy": "geolocation=(), camera=(), microphone=(), payment=(), usb=()",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "content-security-policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...SECURITY_HEADERS,
      ...extra,
    },
  });
}

function html(body: string): Response {
  return new Response(body, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      ...SECURITY_HEADERS,
    },
  });
}

function text(body: string): Response {
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", ...SECURITY_HEADERS },
  });
}

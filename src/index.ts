// Aegis Worker entrypoint. One artifact serves the dashboard UI and the gateway
// API, so the whole demo lives behind a single URL. Routing is explicit and small.

import dashboardHtml from "../public/index.html";
import { handleChat } from "./gateway";
import { MockProvider, WorkersAiProvider } from "./providers";
import { Store } from "./storage";
import type { LlmProvider, Tenant } from "./types";

export interface Env {
  AI?: Ai;
  CACHE: KVNamespace;
  DB: D1Database;
  MODEL?: string;
  GATEWAY_ID?: string;
  PUBLIC_TENANT_KEY?: string;
  ENVIRONMENT?: string;
}

const DEFAULT_MODEL = "@cf/meta/llama-3.1-8b-instruct";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      if (request.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        return html(dashboardHtml);
      }
      if (pathname === "/api/health") return json(await health(env));
      if (pathname === "/api/metrics") return json(await metrics(env, url));
      if (pathname === "/api/logs") return json(await logs(env));
      if (pathname === "/api/chat" && request.method === "POST") return chat(env, request, "public");
      if (pathname === "/v1/chat" && request.method === "POST") return chat(env, request, "auth");
      return json({ error: "not_found" }, 404);
    } catch (err) {
      return json({ error: "internal_error", message: String(err) }, 500);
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
  const primary: LlmProvider = env.AI
    ? new WorkersAiProvider(env.AI, model, env.GATEWAY_ID)
    : new MockProvider(model);

  const result = await handleChat(
    {
      store,
      kv: env.CACHE,
      provider: primary,
      fallback: new MockProvider(model),
      now: () => Date.now(),
      newId: () => "req_" + crypto.randomUUID().slice(0, 8),
    },
    tenant,
    prompt,
  );

  return json(result, result.httpStatus);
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

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function html(body: string): Response {
  return new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

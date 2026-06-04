# Aegis — Secure LLM Gateway / AI Control Plane on Cloudflare

**Design spec** · 2026-06-04 · for Vladimir Kamenev · interview showcase (MTS / AI Platform · DevSecOps Engineer)

> Status: built autonomously overnight per your instruction ("do deep research, build a solution, deploy it — review in the morning"). This spec is the contract the build follows. **Open questions for you are at the bottom — please skim those first.**

---

## 1. Why this project (the interview thesis)

The recruiter pitch your team sent leans on a specific cluster of phrases: *token budgeting, cost monitoring, model evaluation, guardrails, observability, runtime reliability, infrastructure automation, IaC, DevSecOps, NIST 800-53, supply-chain security.*

Rather than *claim* those, **Aegis physically implements every one of them in one small, coherent system** that a reviewer can open from a single link:

- The **workload** — an LLM gateway Worker — proves the **AI-platform** half (budgeting, cost metering, guardrails, evals, observability).
- The **way it ships** — Terraform IaC + a security-scanned GitHub Actions pipeline — proves the **DevSecOps** half.

One repo, one URL. Both halves of the title.

## 2. Goals / non-goals

**Goals**
- A public link (`https://aegis.draft-test.com`) that is *self-explanatory*: a cold visitor understands what it is in 10 seconds and can interact with it.
- Provisioned **entirely by Terraform** (Worker script + bindings + KV + D1 + AI Gateway + DNS + rate-limit) — IaC is the headline, not an afterthought.
- A CI/CD pipeline that runs real security scanning (tfsec/Checkov, Semgrep, Trivy, SBOM) and a gated `terraform apply`.
- Defensible in a live conversation: every feature maps to a real engineering decision and (where relevant) a NIST 800-53 control.

**Non-goals (YAGNI)**
- Not a real multi-tenant SaaS. Tenants/virtual-keys are seeded, not self-service.
- No user auth/login UI. The dashboard is read-only public + one interactive "try it" box (rate-limited + budget-capped).
- No real money/billing. "Cost" is computed from Workers AI neuron/token estimates.
- No framework on the frontend (no React build) — a single polished static page served by the Worker.

## 3. Architecture

```
                 draft-test.com (Cloudflare zone)
                          │  DNS (Terraform)
                          ▼
            ┌───────────────────────────────┐
 visitor ──▶│  aegis.draft-test.com (Worker) │
            │  ───────────────────────────── │
            │  Router:                        │
            │   GET  /            dashboard   │   ← static HTML/CSS/JS (self-documenting)
            │   GET  /architecture  arch page │
            │   POST /v1/chat     gateway     │
            │   GET  /api/stats   metrics     │
            │   GET  /api/logs    recent reqs │
            │                                 │
            │  Pipeline per /v1/chat request: │
            │   1 rate-limit (WAF + per-key)  │
            │   2 resolve virtual key/tenant  │
            │   3 input guardrails (PII/inj)  │
            │   4 budget check (hard cap)     │
            │   5 env.AI.run() ──▶ AI Gateway │──▶ Workers AI (Llama 3.x)
            │   6 cost/token metering         │
            │   7 output guardrails           │
            │   8 persist audit log + spend   │
            └───────┬──────────────┬──────────┘
                    │              │
              KV (budgets,    D1 (audit log,
              counters,        request metrics,
              rate state)      eval results)
```

**Why these primitives**
- **Worker** — single edge entrypoint; same artifact serves UI + API (keeps the demo one URL).
- **KV** — fast, eventually-consistent counters: per-tenant spend, budget caps, rate windows. Hot path reads/writes.
- **D1 (SQLite)** — durable, queryable audit log + per-request metrics for the dashboard and evals. Shows I pick the right store per access pattern (a point a senior reviewer notices).
- **AI Gateway** — Cloudflare's managed proxy in front of Workers AI: gives caching, analytics, and a second enforcement point. Demonstrates I use the platform's native AI-ops layer, not just raw inference.
- **Workers AI (Llama 3.x instruct)** — inference runs *on Cloudflare*, no external key to leak behind a public URL, free-tier-friendly. Gateway code is provider-agnostic (a `providers/` seam) so I can say "swap in Claude with one file."

## 4. Core features (the AI-platform half)

| # | Feature | What it does | Where |
|---|---------|--------------|-------|
| 1 | **Virtual keys / tenants** | Seeded API keys, each mapped to a tenant with a budget + rate limit | KV + D1 seed |
| 2 | **Token budgeting (hard cap)** | Per-tenant USD/neuron budget; request rejected `402` when exhausted. Also what keeps the public link from being abused | KV counter, checked pre-flight |
| 3 | **Cost & token metering** | Estimate tokens in/out, convert to cost via a pricing table; persist per request | D1 |
| 4 | **Input guardrails** | PII detection (regex: email/phone/SSN/credit-card via Luhn), prompt-injection heuristics, blocklist | `guardrails.ts` |
| 5 | **Output guardrails** | PII redaction + max-length + refusal/leak heuristics on the model response | `guardrails.ts` |
| 6 | **Eval harness** | Offline scorer over a seeded test set: keyword-match, JSON-validity, latency, guardrail-correctness → score 0–1 | `evals/` |
| 7 | **Observability dashboard** | KPIs (requests, tokens, spend, budget burn-down, guardrail hits, p50/p95 latency, eval score), live log, interactive "try it" | `/` |
| 8 | **Rate limiting** | WAF rule (Terraform) + per-key sliding window (KV) → runtime reliability/abuse control | TF + Worker |

## 5. The control-plane half (DevSecOps)

- **Terraform** (`terraform/`) is the single source of truth: `cloudflare_workers_script` (with `ai` / `kv_namespace` / `d1` bindings), `cloudflare_workers_kv_namespace`, `cloudflare_d1_database`, AI Gateway, `cloudflare_dns_record` + custom domain, and a rate-limit ruleset. Worker JS bundle built by esbuild, shipped by Terraform.
- **GitHub Actions** (`.github/workflows/`): install → typecheck → unit tests → build → **tfsec + Checkov** (IaC) → **Semgrep** (SAST) → **Trivy** (SCA/config) → **Syft SBOM** → `terraform fmt -check`/`validate`/`plan` on PR → gated `terraform apply` on `main`. SARIF uploaded to GitHub code scanning. Least-privilege `permissions:` blocks, pinned action versions, scoped `CLOUDFLARE_API_TOKEN`.
- **NIST 800-53 mapping** (`docs/NIST-800-53-mapping.md`): features → controls across AC/AU/SC/SI/CM/RA families.
- **Supply chain**: pinned deps, generated SBOM, least-privilege CI token, secret hygiene (`.gitignore`, `.dev.vars`, no committed state).

## 6. Data model (D1)

- `requests(id, ts, tenant, model, tokens_in, tokens_out, cost_usd, latency_ms, status, guardrail_flags, cache_hit)`
- `tenants(id, name, budget_usd, rate_per_min)` (also mirrored to KV for hot reads)
- `evals(id, run_ts, case_id, score, detail)`

KV keys: `spend:{tenant}` (running USD), `budget:{tenant}` (cap), `rl:{tenant}:{window}` (rate counter).

## 7. Deployment

Target: `aegis.draft-test.com` on the `draft-test.com` Cloudflare zone. Flow: `bun run build` (esbuild → `dist/worker.js`) → `terraform apply` (publishes Worker + infra + DNS). CI does this on merge to `main`. **The authenticated `terraform apply` requires your Cloudflare API token — staged for the morning, one command away.** This machine is not logged into Cloudflare, so I did not run a real deploy; everything is verified to `terraform validate` / typecheck / unit-test / build green.

## 8. Open questions for you (morning review)

1. **Hostname** — I'm defaulting to `aegis.draft-test.com`. Want a different subdomain (or the apex)?
2. **GitHub** — push to a public repo so reviewers can read the IaC/CI? I staged everything but did **not** create/push a remote (that's a publish action I left for you). Want it public or private?
3. **Claude angle** — keep Workers AI as the live backend (safe/free) but I can add a Claude provider behind a flag to literally match your "Anthropic Claude SDK" resume line. Add it?
4. **Budget cap number** — what USD/neuron cap per tenant for the public demo? I defaulted to a small safe number.
5. **Branding** — name "Aegis" ok? Footer credits your name + role; confirm wording.

## 9. Out of scope / explicitly cut

Self-service signup, payment, model fine-tuning, multi-region failover, a real secrets manager (CI secrets suffice for the demo), and any framework-based SPA.

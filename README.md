# Aegis — Secure LLM Gateway & AI Control Plane on Cloudflare

> A production-shaped **LLM gateway** that fronts every model call with a **hard token budget**, cost metering, in/out **guardrails**, online **evals**, and full **observability** — running on **Cloudflare Workers**, provisioned end-to-end by **Terraform**, and shipped through a **security-scanned CI/CD pipeline** mapped to **NIST 800-53**.

**Live demo:** https://aegis-llm-gateway.burademirung.workers.dev (custom domain `https://aegis.draft-test.com` provisioning) · **Dashboard, API, and architecture all behind one URL.**

Aegis is one small system that demonstrates both halves of an AI-platform engineering role: the **workload** (an AI gateway) proves the AI-platform skills; the **way it ships** (IaC + DevSecOps) proves the infrastructure skills.

---

## Why it's built the way it is (the senior-engineer decisions)

- **Hard budget cap, not a soft alert.** OpenAI's project "budgets" are alerts — requests keep flowing past them. Aegis *rejects* a request (HTTP 402) once spend would exceed the cap. This is what makes a public demo link safe to share: the budget guardrail dogfoods itself.
- **Atomic spend ledger, race-free under concurrency.** Spend is charged with an atomic conditional `UPDATE … WHERE spent + cost <= budget` in **D1** — no read-modify-write race. Tradeoff stated honestly: D1 is regional; a **Durable Object** would give globally-strong consistency. D1 is the right call for this scope; the seam to swap it is isolated in `src/storage.ts`.
- **Right consistency model per concern.** The financial ledger lives in D1 (strong, transactional). The coarse rate-limit counter lives in **KV** (fast, eventually-consistent) — that's acceptable for abuse control and wrong for money.
- **Provider seam for testability + portability.** The pipeline talks to an `LlmProvider` interface, never `env.AI.run` directly. Production wires Workers AI; tests and the always-on demo fallback wire a deterministic mock. This is why **CI goes green with zero Cloudflare access**, and why "swap in Anthropic Claude" is a one-file change (`src/providers.ts`).
- **Guardrails both directions.** PII/secret/injection inspection runs on the **input** (block injections/secrets pre-inference) *and* the **output** (redact PII the model emits). Honest boundary: these are fast deterministic heuristics (incl. a Luhn check on card numbers); production would layer an ML classifier (Llama Guard) behind them.
- **Zero-dependency dashboard.** The UI is a single self-contained HTML page (inline SVG charts, no CDN, no framework) served by the Worker — on-message for a "secure gateway" and instant from the edge.

## The request pipeline

```
rate-limit (KV) → input guardrails → budget pre-charge (atomic D1)
  → inference (Workers AI via AI Gateway, mock fallback)
  → reconcile real cost → output guardrails → online eval → audit log (D1)
```

## Features

| Area | What it does |
|------|--------------|
| Virtual keys / tenants | Seeded API keys → tenant with budget + rate limit (`Authorization: Bearer …`) |
| Token budgeting | Per-tenant **hard** USD cap, atomic pre-charge + post-call reconciliation |
| Cost metering | Tokens from provider `usage` when present, else chars/4 estimate; versioned price table |
| Guardrails | PII redaction (email/phone/SSN/Luhn-checked cards/IP), secret blocking, prompt-injection heuristics |
| Evals | Deterministic offline suite as a **CI regression gate**; per-request online eval (safety + latency SLO) |
| Observability | KPIs (requests, tokens, spend, p95), budget burn-down, guardrail hits, eval score, live request log |
| Rate limiting | Per-tenant KV window + per-IP Cloudflare WAF ruleset (Terraform) |
| Multi-model routing | `ModelRouter` tries primary → secondary → mock, fails over on error, prices/logs the model that served |
| Caching | Exact-match KV response cache (skips inference; real cache-hit metric) |
| OpenAI compatibility | `POST /v1/chat/completions` returns a standard `chat.completion` (drop-in) |

## Stack

- **Runtime:** Cloudflare Workers · Workers AI (Llama 3) · AI Gateway · KV · D1 (SQLite)
- **IaC:** **Terraform** (`cloudflare/cloudflare` v5) — Worker script + bindings, KV, D1, AI Gateway, custom domain, WAF rate-limit. Live resources are **adopted into Terraform** via declarative `import {}` blocks (wrangler-bootstrapped → Terraform-managed); remote state on R2/S3. See **[docs/TERRAFORM.md](docs/TERRAFORM.md)**.
- **CI/CD:** **GitHub Actions** *and* **GitLab CI** (mirrored) — typecheck · `bun test` · esbuild · eval gate · Semgrep · Trivy (SCA+IaC+image) · Checkov · hadolint · Syft SBOM · SLSA provenance · gated `terraform apply`
- **Containers:** multi-stage **Dockerfile** (reproducible build/CI toolchain) · **Trivy** image scan · **hadolint** · cosign-signed SBOM · SHA-pinned actions
- **AI orchestration:** multi-model **ModelRouter** (primary → secondary → mock failover, reports the served model)
- **Language:** TypeScript (Bun toolchain), no runtime framework

## Repository layout

```
src/            Worker: gateway pipeline, guardrails, budget, cost, cache, storage, providers (ModelRouter), router
public/         Single-file observability dashboard (served by the Worker)
test/           Unit + pipeline tests (bun test) — 39 tests, run with zero Cloudflare access
evals/          Offline-capable eval harness + dataset (CI regression gate)
terraform/      Full infra as code: resources + import.tf (adopt live infra) + backend.tf (remote state)
migrations/     D1 schema + tenant seed
.github/        ci.yml (build/test/scan) · deploy.yml (gated apply) · docker.yml (hadolint + Trivy image)
.gitlab-ci.yml  Mirrored GitLab pipeline (SAST/Secret-Detection templates, managed TF state)
Dockerfile      Multi-stage reproducible build/CI toolchain image (non-root, pinned)
docs/           STANDARDS.md · NIST 800-53 mapping · TERRAFORM.md · MODEL-CARD.md · deploy runbook · spec
SECURITY.md     Vulnerability disclosure policy (also served at /.well-known/security.txt)
```

## Standards & best practices

Aegis is built against — and **honestly maps itself to** — the major frameworks, with `Implemented / Partial / Planned` status verified against the code. The live site has a **Standards** section and **Component Models**; the full mapping is **[docs/STANDARDS.md](docs/STANDARDS.md)**:

- **AI/LLM:** OWASP LLM Top 10 (2025), NIST AI RMF, MITRE ATLAS, ISO 42001 / EU AI Act ([model card](docs/MODEL-CARD.md))
- **Supply chain / SDLC:** SLSA v1.0 (Build L2 — signed provenance), NIST SSDF 800-218, OpenSSF Scorecard, CIS Docker, Sigstore
- **App / Web / API:** OWASP API Top 10, ASVS, Secure Headers (9), 12-Factor, WCAG 2.2 AA, RFC 9116 security.txt
- **Compliance:** NIST 800-53 Rev 5 (24 controls), SOC 2 / ISO 27001

## Run it locally

```bash
bun install
bun run typecheck      # worker (CF types) + tests/scripts (bun types)
bun test               # 30 unit/pipeline tests, no cloud needed
bun run build          # esbuild → dist/worker.js (dashboard inlined)
bun run evals          # offline eval gate (deterministic)
```

`bun run dev` (wrangler) runs the Worker locally; note Workers AI always executes remotely and needs `wrangler login`. Without an AI binding the gateway transparently uses the mock provider, so the dashboard and pipeline still work end to end.

## Deploy

See **[docs/DEPLOY.md](docs/DEPLOY.md)** for the full runbook. Short version (Terraform is the source of truth):

```bash
export CLOUDFLARE_API_TOKEN=...            # scoped token (perms in DEPLOY.md)
bun run build                              # produce dist/worker.js
cd terraform
terraform init && terraform apply \
  -var cloudflare_account_id=<account_id>
# then apply D1 schema + seed (see DEPLOY.md)
```

## Security & supply chain

Dependencies are locked (`bun install --frozen-lockfile`); the Terraform CLI and provider are pinned. CI runs SAST (Semgrep), SCA + secret scanning (Trivy), and IaC misconfiguration scanning (Trivy config + Checkov), uploading SARIF to GitHub code scanning. A CycloneDX **SBOM** is generated with Syft on every build. CI uses least-privilege, per-job `permissions:` and a narrowly **scoped Cloudflare API token**; production `terraform apply` is gated behind a protected GitHub Environment (separation of duties). See **[docs/NIST-800-53-mapping.md](docs/NIST-800-53-mapping.md)**.

## Explicitly out of scope (and why)

Self-service signup, SSO/SAML, semantic caching (needs embeddings), ML-based guardrails, multi-region failover, real billing. Naming the cut line is deliberate — this is a focused proof, not a product.

---

Built by **Vladimir Kamenev** — Senior DevOps & AI Platform Engineer. Design spec in [`docs/superpowers/specs/`](docs/superpowers/specs/).

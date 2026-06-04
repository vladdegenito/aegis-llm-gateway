# Standards & Best Practices — Aegis

A complete, honest mapping of the standards and frameworks Aegis is built against, with how each is implemented. Status is verified against the code, not aspirational.

**Legend:** ✅ **Implemented** (present in code today) · 🟡 **Partial** (real but incomplete, or enforced at a different layer) · ⚪ **Planned** (named cheap addition, not yet present).

Related: [NIST 800-53 mapping](NIST-800-53-mapping.md) · [Terraform/IaC](TERRAFORM.md) · [Model card / transparency](MODEL-CARD.md) · [SECURITY.md](../SECURITY.md)

---

## 1. AI / LLM security & governance

### OWASP Top 10 for LLM Applications (2025)
| ID | Risk | Status | How Aegis addresses it |
|----|------|:--:|------------------------|
| LLM01 | Prompt Injection | 🟡 | Input guardrail heuristics (override/jailbreak/role-marker patterns); strict system/user separation; fail-closed. Honest limit: catches direct, not novel/indirect injection. |
| LLM02 | Sensitive Info Disclosure | ✅ | Input+output PII redaction (Luhn-checked cards), secret blocking, both directions; audit log stores flag families, not raw payloads. |
| LLM03 | Supply Chain | ✅ | Pinned deps, SBOM (Syft), SCA (Trivy), Dependabot, eval gate on every change. |
| LLM04 | Data/Model Poisoning | ✅ (scoped out) | No training/fine-tuning/embedding ingestion — stateless proxy. Documented in the [model card](MODEL-CARD.md). |
| LLM05 | Improper Output Handling | ✅ | Output guardrails sanitize responses before return/cache; strict CSP prevents output executing in a browser. |
| LLM06 | Excessive Agency | ✅ (by design) | No tools, function-calling, or autonomous actions — text-in/text-out only. Agency bounded to zero. |
| LLM07 | System Prompt Leakage | ✅ | Output check redacts system-prompt markers (`redactSystemPromptLeak`); no secrets kept in the system prompt. |
| LLM08 | Vector/Embedding Weaknesses | ✅ (scoped out) | No RAG/vector store/embeddings. |
| LLM09 | Misinformation | 🟡 | Multi-model routing + eval harness measure quality; response carries the served `model` for provenance. No real-time fact-checking. |
| LLM10 | Unbounded Consumption | ✅ | Hard per-tenant token budget (atomic D1 ledger), per-tenant + per-IP rate limits, response cache, **`max_tokens` cap**, fail-closed. |

### NIST AI Risk Management Framework (AI RMF 1.0)
| Function | Status | Evidence |
|----------|:--:|----------|
| GOVERN | 🟡 | This standards doc + [model card](MODEL-CARD.md); secure-by-default (fail-closed) policy encoded in CI. |
| MAP | ✅ | System boundaries explicitly bounded & documented (stateless proxy, no training/tools/RAG). |
| MEASURE | ✅ | Offline+online eval harness with CI regression gate; structured per-request telemetry. |
| MANAGE | ✅ | Rate limits, budgets, fail-closed, model fallback are active risk treatments; audit log supports incident review. |

### MITRE ATLAS (adversarial ML)
| Technique | Status | Defense |
|-----------|:--:|---------|
| LLM Prompt Injection (AML.T0051) | 🟡 | Input guardrail heuristics, fail-closed (direct-injection). |
| Cost Harvesting (AML.T0034) | ✅ | Atomic token budgets + rate limiting. |
| Denial of AI Service (AML.T0029) | ✅ | Per-tenant + per-IP rate limiting + cache. |
| Inference API Access (AML.T0040) | ✅ | Virtual API keys gate all inference. |
| Exfiltration via Inference (AML.T0024) | 🟡 | Output PII/secret redaction; rate limits slow extraction. |

### ISO/IEC 42001 & EU AI Act (lightweight)
| Item | Status | Note |
|------|:--:|------|
| ISO 42001 §7.4 transparency | 🟡 | [Model card](MODEL-CARD.md) + this mapping. No certification claimed. |
| EU AI Act Art. 12 record-keeping | ✅ | Structured D1 audit logs. |
| EU AI Act Art. 13 transparency | 🟡 | Model-id in responses; "outputs may be inaccurate" disclosure. |

---

## 2. Software supply chain & secure SDLC

### SLSA v1.0 (Build track)
| Level | Status | How |
|-------|:--:|-----|
| Build L1 (scripted build + provenance) | ✅ | Scripted reproducible build (esbuild, frozen lockfile, pinned toolchain) + **`actions/attest-build-provenance`** emits provenance. |
| Build L2 (signed provenance, hosted builder) | ✅ | Keyless Sigstore provenance via GitHub OIDC on the bundle. Verify: `gh attestation verify dist/worker.js --owner vladdegenito`. |
| Build L3 (isolated/non-forgeable) | ⚪ | Path: SLSA reusable generator workflow. |

### NIST SSDF (SP 800-218)
| Practice | Status | Evidence |
|----------|:--:|----------|
| PO.3 toolchains | ✅ | Pinned, automated toolchain as code. |
| PW.4 manage 3rd-party components | ✅ | Frozen lockfile, pinned provider/CLI, Dependabot, Trivy SCA, SBOM. |
| PW.7 SAST | ✅ | Semgrep → SARIF. |
| PW.8 test executable code | ✅ | Trivy (SCA/image/secret), Trivy-config+Checkov, hadolint, unit + eval gate. |
| PW.9 secure defaults | ✅ | Checkov/Trivy-config baselines; least-privilege CI `permissions: {}`. |
| PS.2 release integrity | 🟡 | SLSA provenance attestation wired; cosign image/SBOM signing documented (planned). |
| RV.1 identify vulns | ✅ | Continuous scanning + Dependabot. |
| RV.2 remediate | 🟡 | Severity gating + Dependabot PRs; SLA in [SECURITY.md](../SECURITY.md). |

### OpenSSF Scorecard (predicted)
| Check | Status | Note |
|-------|:--:|------|
| Token-Permissions | ✅ | `permissions: {}` default, minimal per-job. |
| SAST | ✅ | Semgrep + CodeQL SARIF. |
| Dependency-Update-Tool | ✅ | Dependabot (npm/actions/terraform). |
| Dangerous-Workflow | ✅ | No untrusted input in `run:`; no `pull_request_target`. |
| Signed-Releases | 🟡 | SLSA provenance attested; full cosign release signing planned. |
| Pinned-Dependencies | 🟡 | Deps + TF pinned; `trivy-action` SHA-pinned; remaining actions tag-pinned + Dependabot digest updates (full SHA-pin tracked). |
| Security-Policy | ✅ | [SECURITY.md](../SECURITY.md). |
| License | ✅ | MIT. |
| Branch-Protection | ⚪ | Enable required reviews + status checks on `main`. |

### CIS Docker Benchmark (build image)
| Control | Status | How |
|---------|:--:|-----|
| 4.1 non-root user | ✅ | `USER bun`. |
| 4.2 minimal trusted base | ✅ | `oven/bun:1.2.18-slim`. |
| 4.3 no unnecessary packages | ✅ | Multi-stage; tooling stays in build stages. |
| 4.4 scan images | ✅ | Trivy image scan in `docker.yml`. |
| 4.6 HEALTHCHECK | ✅ | Present. |
| 4.9 COPY not ADD | ✅ | Only COPY. |
| 4.10 no secrets in image | ✅ | None; `.dockerignore`. |
| base by digest | ⚪ | Pin `FROM ...@sha256:` (comment notes it). |

### Sigstore / cosign · SOC 2 / ISO 27001
- **cosign** keyless signing of image + SBOM: documented, wiring planned (completes SSDF PS.2, NIST SI-7/SR-4/SR-11).
- **SOC 2 CC8.1** change management ✅ (IaC + gated, reviewed apply); **CC7.1** vuln mgmt ✅ (layered scanning); **ISO 27001 A.8.28/A.8.8/A.8.32** ✅.

---

## 3. Application / Web / API security

### OWASP API Security Top 10 (2023)
| ID | Item | Status | How |
|----|------|:--:|-----|
| API1 | BOLA | ✅ | Tenant resolved from the Bearer key, never a client-supplied id; no traversable object paths. |
| API2 | Broken Auth | ✅ | `/v1/*` requires Bearer; missing/unknown → 401; fail-closed. |
| API3 | BOPLA | ✅ | Explicitly shaped responses; field-by-field input reads (no mass-assignment). |
| API4 | Unrestricted Resource Consumption | ✅ | Input length cap, `max_tokens`, per-tenant + per-IP rate limits, hard budget. |
| API5 | BFLA | 🟡 | Flat function set, no privileged ops; `/api/logs` open in demo (gate in prod). |
| API6 | Sensitive Business Flows | ✅ | Inference flow is rate-limited + budget-gated; public tenant $1/10rpm. |
| API7 | SSRF | ✅ (by construction) | No outbound request to client-controlled URLs. |
| API8 | Security Misconfig | ✅ | Strict headers on every response, no-store, structured errors, IaC + scanning. |
| API9 | Improper Inventory Mgmt | ✅ | Centralized routes; `/v1` versioned surface; security.txt published. |
| API10 | Unsafe Consumption of APIs | ✅ | Upstream response treated as untrusted — output guardrails + failover. |

### OWASP ASVS (L1/L2 relevant)
V1 architecture ✅ · V4 access control (deny-by-default) ✅ · V7 error/logging (no stack traces, audit every event) ✅ · V8 data protection (`no-store`, redacted-only cache) ✅ · V13 API (auth, method restriction, defensive parse) ✅ L1 / 🟡 L2 (schema-depth validation planned) · V14 config (full header set) ✅.

### OWASP Secure Headers
| Header | Status | Value |
|--------|:--:|-------|
| Strict-Transport-Security | ✅ | `max-age=31536000; includeSubDomains` |
| Content-Security-Policy | ✅ | strict `default-src 'self'`, `base-uri 'none'`, `frame-ancestors 'none'` (`'unsafe-inline'` for the single-file dashboard — documented; nonce planned) |
| X-Content-Type-Options | ✅ | `nosniff` |
| X-Frame-Options | ✅ | `DENY` |
| Referrer-Policy | ✅ | `no-referrer` |
| Permissions-Policy | ✅ | `geolocation=(), camera=(), microphone=(), payment=(), usb=()` |
| Cross-Origin-Opener-Policy | ✅ | `same-origin` |
| Cross-Origin-Resource-Policy | ✅ | `same-origin` |
| Cache-Control | ✅ | `no-store` on all responses |

### The Twelve-Factor App
All 12 mapped — Config in env ✅, backing services as bindings ✅, stateless processes ✅ (state in KV/D1), build/release/run separation ✅, disposability ✅, logs as event stream (D1 + `wrangler tail`) ✅, dev/prod parity via the mock provider ✅. Port-binding/concurrency reinterpreted for the edge isolate model.

### WCAG 2.2 AA (dashboard)
Lang ✅, semantic landmarks + `<main>` + skip link ✅, `:focus-visible` ring ✅, chart `aria-label`s ✅, keyboard-operable controls (chips as `<button>`) ✅, `prefers-reduced-motion` ✅, `aria-live` on the response region ✅, AA contrast (lightened muted text) ✅.

### RFC 9116 & repo hygiene
- `/.well-known/security.txt` (RFC 9116, future-dated `Expires`) ✅ · `/robots.txt` ✅.
- Conventional Commits / SemVer 🟡 (convention followed; `/v1` is the public contract that defines MAJOR).

---

## 4. Honest roadmap (named, cheap)
SHA-pin all actions + base image digest · wire cosign image/SBOM signing · CSP nonce (drop `'unsafe-inline'`) · JSON-schema validation depth on `/v1` · gate `/api/logs` in prod · enable branch protection · OpenSSF Scorecard badge · budget-threshold (80%) alert. Each is a small, bounded change — see the per-section notes above.

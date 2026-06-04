# NIST 800-53 Control Mapping — Aegis LLM Gateway

This maps concrete Aegis features to NIST 800-53 Rev. 5 controls. It is a *demonstrative* mapping for a security-conscious, regulated-environment audience (the kind of control language used in Federal Reserve / Public Trust work) — not a formal ATO package.

| Control | Family | How Aegis satisfies it |
|---------|--------|------------------------|
| **AC-3** Access Enforcement | Access Control | Virtual API keys authenticate every `/v1/chat` request; each key maps to a tenant with its own entitlements (budget, rate). |
| **AC-4** Information Flow Enforcement | Access Control | The Worker is the only egress path to the model provider; clients never call the model directly. |
| **AC-6** Least Privilege | Access Control | Scoped Cloudflare API token (only the resources used); CI uses per-job `permissions:` defaulting to none. |
| **AU-2** Event Logging | Audit & Accountability | Every request is recorded (id, tenant, model, tokens, cost, latency, status, guardrail verdict) in the D1 `requests` table. |
| **AU-3** Content of Audit Records | Audit & Accountability | Audit rows carry timestamp, principal (tenant), outcome, cost, and guardrail flags — enough to reconstruct each event. |
| **AU-12** Audit Record Generation | Audit & Accountability | Audit generation is unconditional in the pipeline's `finalize`/success paths — blocked, rate-limited, and errored requests are logged too. |
| **SC-5** Denial-of-Service Protection | System & Comms Protection | Per-tenant token budgets + per-tenant KV rate limit + per-IP WAF ruleset bound resource/cost exhaustion. |
| **SC-7** Boundary Protection | System & Comms Protection | Cloudflare edge is the single trust boundary; the Worker mediates all model traffic. |
| **SC-8** Transmission Confidentiality | System & Comms Protection | TLS enforced edge-to-client; secrets injected as Worker/CI secrets, never in source. |
| **SI-3** Malicious Code Protection | System & Info Integrity | Guardrail layer inspects prompts for injection/jailbreak patterns and blocks them pre-inference. |
| **SI-4** System Monitoring | System & Info Integrity | The dashboard surfaces request volume, error rate, spend, and guardrail hits for anomaly/cost-spike detection. |
| **SI-10** Information Input Validation | System & Info Integrity | Inputs are length-checked and schema-checked; guardrails validate content in and out before it reaches the model or the user. |
| **CM-3** Configuration Change Control | Configuration Management | All infrastructure is Terraform; changes flow through PR review → `plan` → gated `apply`. |
| **CM-6** Configuration Settings | Configuration Management | Trivy config + Checkov enforce secure-baseline settings on every Terraform change in CI. |
| **RA-5** Vulnerability Monitoring | Risk Assessment | Continuous scanning each run: Semgrep (SAST), Trivy (SCA/secrets + container image), Trivy-config+Checkov (IaC), hadolint (Dockerfile) → SARIF to code scanning. |
| **SI-2** Flaw Remediation | System & Info Integrity | Dependabot updates (npm, GitHub Actions, Terraform); Trivy gates surface fixable CVEs. |
| **SI-7** Software/Information Integrity | System & Info Integrity | SLSA build-provenance attestation (keyless Sigstore/Rekor) on the bundle — `gh attestation verify`; cosign image/SBOM signing is the next step (planned). |
| **CM-2 / CM-7** Baseline / Least Functionality | Configuration Management | Multi-stage Dockerfile pinned by version, non-root user, minimal final image, no secrets baked in. |
| **SR-3** Supply Chain Controls | Supply Chain Risk Mgmt | Locked deps (`--frozen-lockfile`), pinned provider/CLI, the security-critical action (`trivy`) SHA-pinned to a documented-safe commit; Dependabot tracks the rest (full SHA-pin in progress). |
| **SR-4** Provenance | Supply Chain Risk Mgmt | CycloneDX SBOM (Syft) generated every build; signed and attestable. |
| **SR-11** Component Authenticity | Supply Chain Risk Mgmt | Base images/binaries pinned by digest/checksum; cosign-verifiable artifacts referenced by digest, not tag. |
| **SA-15** Development Process | System & Services Acq. | Hardened CI: typecheck, tests, eval gate, and layered security scans before any gated deploy. |

**Honest scope note:** this is a focused demo. A real authorization would add formal policies, evidence collection, continuous-monitoring cadence, and signed/verified artifacts (cosign keyless signing is wired as a roadmap step). The point here is to show the *control-mapping muscle* and that the system was built with these families in mind from the start.

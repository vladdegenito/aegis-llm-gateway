# Security Policy

Aegis is an interview showcase, but it is built to a production security posture.

## Reporting a vulnerability

- Email: hirevlad1@gmail.com · Tel: +1-512-336-9618
- Or open a private security advisory on the GitHub repository.
- Machine-readable contact: [`/.well-known/security.txt`](https://aegis.draft-test.com/.well-known/security.txt) (RFC 9116).

Please include reproduction steps and impact. We aim to acknowledge within 72 hours.

## Security design summary

- **Edge boundary** — all model traffic is mediated by the Worker; clients never reach the model directly (SC-7).
- **Auth** — virtual API keys per tenant; unauthenticated `/v1/*` is rejected.
- **Abuse / DoS / cost** — hard per-tenant token budgets (atomic D1 ledger), per-tenant + per-IP rate limits (OWASP LLM "Unbounded Consumption").
- **Guardrails** — input and output inspection (PII redaction, secret blocking, prompt-injection heuristics).
- **Fail-closed** — if the ledger/audit store is unreachable, requests are rejected, not served unmetered.
- **Transport** — TLS 1.3 at the edge; HSTS; strict CSP; nosniff; frame-deny; Permissions-Policy.
- **Supply chain** — pinned deps, SBOM, SAST/SCA/IaC/container scanning, SHA-pinned critical actions, gated deploys.

See [`docs/STANDARDS.md`](docs/STANDARDS.md) for the full standards mapping and [`docs/NIST-800-53-mapping.md`](docs/NIST-800-53-mapping.md).

## Scope / honesty

This is a demo. Guardrails are deterministic heuristics (an ML classifier such as Llama Guard would layer behind them in production). The public demo tenant is intentionally low-budget and rate-limited. No request data is retained beyond the in-region audit log used for the dashboard.

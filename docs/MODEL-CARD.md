# Model & Transparency Card — Aegis Gateway

A short transparency note for the AI behavior of Aegis, in the spirit of ISO/IEC 42001 §7.4 and EU AI Act Art. 13.

## What Aegis is
A **stateless LLM gateway / proxy**. It receives a prompt, runs it through guardrails/budgets/rate-limits, forwards it to a managed model, meters the result, and returns it. It is infrastructure, not a first-party model.

## Models routed
- **Primary:** `@cf/meta/llama-3.1-8b-instruct` (Cloudflare Workers AI)
- **Secondary (failover):** `@cf/meta/llama-3.1-8b-instruct-fp8`
- **Deterministic mock:** last-resort fallback so the demo never breaks; clearly labeled in responses (`fallback_used: true`).

The model that actually served each request is returned in the response (`model`) and shown in the dashboard log — provenance for every answer.

## What it does NOT do (scope boundaries)
- **No training, fine-tuning, or data collection on prompts** → OWASP LLM04 (data/model poisoning) is out of scope.
- **No tools, function-calling, plugins, or autonomous actions** → OWASP LLM06 (excessive agency) bounded to zero.
- **No RAG, vector store, or embeddings** → OWASP LLM08 (vector/embedding weaknesses) out of scope.
- **No data retention** beyond the in-region audit/metrics log (token counts, cost, status, guardrail flag families — never raw prompt content).

## Controls applied to every request
Input guardrails (PII redaction, secret blocking, prompt-injection heuristics) → hard token budget → rate limits → `max_tokens` cap → output guardrails (PII + system-prompt-leak redaction) → online eval → audit log.

## Known limitations (honest)
- Guardrails are **deterministic heuristics**, not an ML classifier. They catch known/direct attacks; a production deployment would layer an ML guard (e.g. Llama Guard) behind them.
- Model **outputs may be inaccurate**. Aegis measures quality with evals but does not fact-check.
- The public demo tenant is intentionally low-budget ($1) and rate-limited.

## Contact
Vladimir Kamenev · hirevlad1@gmail.com · see [SECURITY.md](../SECURITY.md) and `/.well-known/security.txt`.

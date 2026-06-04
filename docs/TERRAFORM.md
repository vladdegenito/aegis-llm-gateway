# Terraform — Infrastructure as Code for Aegis

Terraform is the **source of truth** for Aegis's Cloudflare infrastructure: the Worker (with its AI/KV/D1 bindings), the KV namespace, the D1 database, the AI Gateway, the custom domain, and the zone rate-limit ruleset are all declared as code in [`../terraform/`](../terraform/) and validated against the real provider schema in CI.

## Provisioning model: wrangler-bootstrapped, Terraform-managed

These resources were first created with **Wrangler** during initial development — Wrangler is the fastest path to a running Worker and is the tool the app already uses for local dev. Rather than leave that as undocumented click/CLI state, we **adopted it into Terraform** using Terraform 1.5+ declarative `import {}` blocks (see [`../terraform/import.tf`](../terraform/import.tf)).

This is the honest senior posture: we didn't pretend the infra was greenfield-Terraform, and we didn't rip out the working Wrangler workflow. We **imported reality, made it reproducible, and put a lock and a review gate around it.** From here Terraform is authoritative — changes go through `plan`/`apply` + review, and drift is detectable on every run. Wrangler still does what it's best at (building/deploying the Worker *code*); Terraform owns the infrastructure *topology*.

## Adopt the live resources (the proof: a clean plan)

```bash
export CLOUDFLARE_API_TOKEN=...                 # scoped token (perms below)
cd terraform
terraform init
terraform plan -generate-config-out=generated.tf   # optional: review/generate config
terraform apply                                  # performs the state import
terraform plan                                   # ✅ "No changes. Infrastructure matches configuration."
```

That final clean plan is the proof Terraform *manages* live infrastructure rather than describing an aspirational copy of it. The KV/D1/Worker import IDs are already wired in `import.tf`; the custom domain imports by an opaque `domain_id` you resolve from the Workers domains API (command is in `import.tf`).

## Scoped API token permissions

Create one custom token (least privilege). The provider reads `CLOUDFLARE_API_TOKEN` from the environment.

| Scope | Permission | For |
|-------|-----------|-----|
| Account | Workers Scripts → Edit | the Worker |
| Account | Workers KV Storage → Edit | KV namespace |
| Account | D1 → Edit | D1 database |
| Account | AI Gateway → Read + Edit | AI Gateway |
| Account | Workers Routes → Edit | custom domain attach |
| Zone (draft-test.com) | DNS → Edit | custom domain record |
| Zone (draft-test.com) | WAF → Edit | rate-limit ruleset |
| Zone (draft-test.com) | Zone → Read | zone lookup |

The single most-missed item: the **custom domain needs Zone DNS Edit** — attaching a Worker to `aegis.draft-test.com` owns a DNS record, which is a zone-level permission, not account-only. (This is exactly why the initial deploy used Wrangler: the bootstrap session's OAuth token had zone read-only.)

## Remote state

State lives in a shared, locking backend (not a laptop) — that's what makes Terraform authoritative. See [`../terraform/backend.tf`](../terraform/backend.tf): Cloudflare **R2** via the S3-compatible backend (keeps the stack Cloudflare-native; `use_lockfile = true` for native locking on TF ≥ 1.11), with an **AWS S3** alternative documented. In GitLab CI, the GitLab-managed Terraform HTTP backend is used instead (see `.gitlab-ci.yml`).

## AWS ↔ Cloudflare transferability

The IaC skill is provider-independent and transfers directly. Terraform's core model — declarative HCL, `plan`/`apply`, remote state with locking, modules, variables, drift detection — is identical whether the provider is `cloudflare` or `aws`. Here it manages Workers/KV/D1/AI-Gateway with state in R2; on AWS I'd swap to the `aws` provider with state in S3 + locking, and the *workflow* — fmt/validate in CI, `plan` as a reviewable artifact, gated `apply`, IaC scanning with Trivy-config+Checkov, least-privilege credentials injected as masked CI variables — stays exactly the same. Different resource catalog, same muscle.

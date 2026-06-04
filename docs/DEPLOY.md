# Deploy runbook — Aegis

Terraform is the source of truth. The Worker JS bundle is built by esbuild first, then Terraform ships it along with the KV/D1/AI-Gateway/DNS/WAF resources. Target: `aegis.draft-test.com` on the `draft-test.com` Cloudflare zone.

## 0. Prerequisites

- A Cloudflare account that owns the `draft-test.com` zone. Note the **Account ID** (`wrangler whoami` or the dashboard URL).
- Bun, Terraform ≥ 1.6 (`brew install hashicorp/tap/terraform`).

## 1. Create a scoped API token

Cloudflare dashboard → My Profile → API Tokens → Create Token → Custom. Grant **only**:

| Scope | Permission |
|-------|-----------|
| Account · Workers Scripts | Edit |
| Account · Workers KV Storage | Edit |
| Account · D1 | Edit |
| Account · AI Gateway | Edit |
| Account · Workers AI | Read |
| Zone · DNS | Edit |
| Account · Account Settings | Read |

Scope **Account Resources** to your account and **Zone Resources** to `draft-test.com`. Optionally add IP filtering + a TTL.

```bash
export CLOUDFLARE_API_TOKEN=<the-token>
export CF_ACCOUNT_ID=<your-account-id>
```

## 2. Build the Worker bundle

```bash
bun install
bun run build        # → dist/worker.js (dashboard inlined)
```

## 3. Provision with Terraform

```bash
cd terraform
terraform init
terraform plan  -var "cloudflare_account_id=$CF_ACCOUNT_ID"   # review
terraform apply -var "cloudflare_account_id=$CF_ACCOUNT_ID"
```

This creates: KV namespace, D1 database, AI Gateway, the Worker (with AI/KV/D1 bindings), the custom domain `aegis.draft-test.com`, and a per-IP rate-limit ruleset.

Capture outputs (also printed by `terraform output`):

```bash
terraform output d1_database_id
terraform output kv_namespace_id
terraform output gateway_url
```

## 4. Apply the D1 schema + seed

```bash
cd ..
bunx wrangler d1 execute aegis-db --remote --file migrations/0001_init.sql
bunx wrangler d1 execute aegis-db --remote --file migrations/0002_seed.sql
```

(`wrangler` reads `CLOUDFLARE_API_TOKEN` and needs `CLOUDFLARE_ACCOUNT_ID` set.)

## 5. Verify

```bash
curl https://aegis.draft-test.com/api/health
curl -X POST https://aegis.draft-test.com/api/chat \
  -H 'content-type: application/json' \
  -d '{"prompt":"Explain what an LLM gateway does in two sentences."}'
```

Open https://aegis.draft-test.com — the dashboard should show the request you just sent. Run `EVAL_TARGET=https://aegis.draft-test.com bun run evals` to score the live gateway (including model-quality cases).

## CI/CD (automated path)

Set repo secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. PRs run `ci.yml` (build, test, eval gate, security scans, `terraform plan`). Merges to `main` run `deploy.yml` (gated behind a `production` GitHub Environment) which builds, `terraform apply`s, and applies migrations.

## Teardown

```bash
cd terraform && terraform destroy -var "cloudflare_account_id=$CF_ACCOUNT_ID"
```

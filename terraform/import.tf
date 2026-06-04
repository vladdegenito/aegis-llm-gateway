# Adopt the live, wrangler-bootstrapped resources into Terraform state.
#
# Provisioning model: "wrangler-bootstrapped, Terraform-managed". The Worker, KV,
# D1, and custom domain were first created with Wrangler (fastest path to a running
# Worker). These declarative import blocks (Terraform 1.5+) bring that live
# infrastructure under Terraform as the ongoing source of truth. The proof is a
# clean `terraform plan` ("No changes — infrastructure matches configuration").
#
# Workflow:
#   export CLOUDFLARE_API_TOKEN=...           # scoped token, see docs/TERRAFORM.md
#   terraform plan -generate-config-out=generated.tf   # optional: review drift
#   terraform apply                            # performs the state import
#   terraform plan                             # must report: No changes
#
# IDs below are the real resources created during the initial deploy
# (account ced304dad442b3fa3120adaa0ce899a8).

import {
  to = cloudflare_workers_kv_namespace.cache
  id = "${var.cloudflare_account_id}/78a42cbc919d4374904f9781b8ecf838"
}

import {
  to = cloudflare_d1_database.main
  id = "${var.cloudflare_account_id}/9c27187b-662f-4490-9684-f0cb0dee0029"
}

import {
  to = cloudflare_workers_script.aegis
  id = "${var.cloudflare_account_id}/aegis-llm-gateway"
}

# The Workers custom domain imports by an opaque domain UUID (not the hostname).
# Resolve it first, then uncomment:
#   curl -s "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/domains" \
#     -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" | jq '.result[] | select(.hostname=="aegis.draft-test.com")'
# import {
#   to = cloudflare_workers_custom_domain.aegis
#   id = "${var.cloudflare_account_id}/<DOMAIN_ID>"
# }

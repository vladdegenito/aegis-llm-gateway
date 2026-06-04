# Storage primitives -------------------------------------------------------

resource "cloudflare_workers_kv_namespace" "cache" {
  account_id = var.cloudflare_account_id
  title      = "aegis-cache"
}

resource "cloudflare_d1_database" "main" {
  account_id = var.cloudflare_account_id
  name       = "aegis-db"
}

# AI Gateway in front of Workers AI: caching + analytics + a second enforcement
# point. Several fields are required by the schema even at defaults.
resource "cloudflare_ai_gateway" "main" {
  account_id                 = var.cloudflare_account_id
  id                         = var.gateway_id
  cache_invalidate_on_update = false
  cache_ttl                  = 0
  collect_logs               = true
  rate_limiting_interval     = 0
  rate_limiting_limit        = 0
  rate_limiting_technique    = "fixed"
}

# The Worker itself, shipped as IaC ----------------------------------------
# The JS bundle is built by esbuild (`bun run build`) before `terraform apply`.
# v5: `script_name` (not `name`), and a single typed `bindings` list.
resource "cloudflare_workers_script" "aegis" {
  account_id  = var.cloudflare_account_id
  script_name = var.worker_name
  content     = file("${path.module}/../dist/worker.js")
  main_module = "worker.js"

  compatibility_date  = "2025-05-01"
  compatibility_flags = ["nodejs_compat"]

  bindings = [
    {
      type = "ai"
      name = "AI"
    },
    {
      type         = "kv_namespace"
      name         = "CACHE"
      namespace_id = cloudflare_workers_kv_namespace.cache.id
    },
    {
      type = "d1"
      name = "DB"
      id   = cloudflare_d1_database.main.id
    },
    {
      type = "plain_text"
      name = "ENVIRONMENT"
      text = "production"
    },
    {
      type = "plain_text"
      name = "MODEL"
      text = var.model
    },
    {
      type = "plain_text"
      name = "SECONDARY_MODEL"
      text = var.secondary_model
    },
    {
      type = "plain_text"
      name = "GATEWAY_ID"
      text = var.gateway_id
    },
    {
      type = "plain_text"
      name = "PUBLIC_TENANT_KEY"
      text = var.public_tenant_key
    },
  ]
}

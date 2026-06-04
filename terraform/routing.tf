# Bind the Worker to a custom hostname. The custom-domain resource provisions the
# DNS record + edge cert automatically, so no separate cloudflare_dns_record is
# needed. (`environment` is deprecated in v5 and intentionally omitted.)
resource "cloudflare_workers_custom_domain" "aegis" {
  account_id = var.cloudflare_account_id
  zone_id    = data.cloudflare_zone.this.zone_id
  hostname   = var.hostname
  service    = cloudflare_workers_script.aegis.script_name
}

# Per-IP edge rate limit (defense-in-depth on top of the per-tenant KV limiter).
# v5: `rules` is a list of objects; `ratelimit` is an `= {}` object.
resource "cloudflare_ruleset" "ratelimit" {
  zone_id     = data.cloudflare_zone.this.zone_id
  name        = "aegis edge rate limit"
  description = "Per-IP rate limit for the Aegis LLM gateway"
  kind        = "zone"
  phase       = "http_ratelimit"

  rules = [
    {
      action      = "block"
      description = "${var.rate_limit_per_min} req/min per IP on the gateway host"
      expression  = "(http.host eq \"${var.hostname}\")"
      ratelimit = {
        characteristics     = ["ip.src", "cf.colo.id"]
        period              = 60
        requests_per_period = var.rate_limit_per_min
        mitigation_timeout  = 600
      }
    }
  ]
}

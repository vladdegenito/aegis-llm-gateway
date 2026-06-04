# Resolve the zone ID from its name. v5 uses a `filter` argument (not the v4
# `name = "..."`). The exported attribute is `zone_id` (v4 exposed `id`).
data "cloudflare_zone" "this" {
  filter = {
    name = var.zone_name
  }
}

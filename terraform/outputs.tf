output "gateway_url" {
  description = "Public URL of the deployed gateway."
  value       = "https://${var.hostname}"
}

output "worker_name" {
  value = cloudflare_workers_script.aegis.script_name
}

output "kv_namespace_id" {
  description = "Set this as CACHE id in wrangler.jsonc for local dev."
  value       = cloudflare_workers_kv_namespace.cache.id
}

output "d1_database_id" {
  description = "Set this as DB database_id in wrangler.jsonc; target for migrations."
  value       = cloudflare_d1_database.main.id
}

output "ai_gateway_id" {
  value = cloudflare_ai_gateway.main.id
}

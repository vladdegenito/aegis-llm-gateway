variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare account ID that owns the Worker, KV, D1, and AI Gateway."
}

variable "zone_name" {
  type        = string
  description = "The Cloudflare zone the gateway is published under."
  default     = "draft-test.com"
}

variable "hostname" {
  type        = string
  description = "Public hostname for the gateway."
  default     = "aegis.draft-test.com"
}

variable "worker_name" {
  type        = string
  description = "Worker script name."
  default     = "aegis-llm-gateway"
}

variable "model" {
  type        = string
  description = "Default (primary) Workers AI model the gateway routes to."
  default     = "@cf/meta/llama-3.1-8b-instruct"
}

variable "secondary_model" {
  type        = string
  description = "Fallback model the ModelRouter fails over to on primary error."
  default     = "@cf/meta/llama-3.1-8b-instruct-fp8"
}

variable "gateway_id" {
  type        = string
  description = "AI Gateway slug used in env.AI.run({ gateway: { id } })."
  default     = "aegis-gateway"
}

variable "public_tenant_key" {
  type        = string
  description = "Virtual API key for the rate-limited, low-cap public demo tenant."
  default     = "aegis_pub_demo_key"
}

variable "rate_limit_per_min" {
  type        = number
  description = "Per-IP edge rate limit (requests/min) enforced by the WAF ruleset."
  default     = 100
}

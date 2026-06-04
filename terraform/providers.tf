terraform {
  required_version = ">= 1.6"

  required_providers {
    cloudflare = {
      source = "cloudflare/cloudflare"
      # v5 is a ground-up rewrite (bindings became a typed list). Pin to current
      # 5.19.x; avoid 5.2.0 (known perpetual-diff bug on workers_script content).
      version = "~> 5.19"
    }
  }

  # Production state should live in a remote, locked, encrypted backend (R2/S3).
  # Left local here so `terraform validate` works without cloud credentials.
  # backend "s3" {}   # e.g. Cloudflare R2 via the S3-compatible API
}

# Auth: the provider reads CLOUDFLARE_API_TOKEN from the environment (set as a
# GitHub Actions secret in CI; `export` locally). No token is hardcoded.
provider "cloudflare" {}

# Remote state. State is what makes Terraform the source of truth rather than a
# folder of HCL — it must live in a shared, locking backend, not on a laptop.
#
# Primary choice: Cloudflare R2 via the S3-compatible backend (keeps the whole
# project Cloudflare-native). Left COMMENTED so `terraform init`/`validate` work
# locally with no R2 credentials; uncomment + set R2 creds to enable.
#
# terraform {
#   backend "s3" {
#     bucket = "aegis-tfstate"
#     key    = "cloudflare/terraform.tfstate"
#     region = "auto"
#
#     # R2 is S3-compatible but not AWS — skip every AWS-ism:
#     skip_credentials_validation = true
#     skip_region_validation      = true
#     skip_metadata_api_check     = true
#     skip_requesting_account_id  = true
#     skip_s3_checksum            = true
#     use_path_style              = true
#     use_lockfile                = true # native S3 locking (Terraform >= 1.11)
#
#     endpoints = {
#       s3 = "https://<ACCOUNT_ID>.r2.cloudflarestorage.com"
#     }
#     # Credentials via env (an R2 bucket-scoped token, separate from the infra token):
#     #   AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
#   }
# }
#
# AWS alternative (the candidate also runs AWS); battle-tested locking:
# terraform {
#   backend "s3" {
#     bucket       = "aegis-tfstate"
#     key          = "cloudflare/terraform.tfstate"
#     region       = "us-east-1"
#     encrypt      = true
#     use_lockfile = true # supersedes the dynamodb_table lock on TF >= 1.10
#   }
# }

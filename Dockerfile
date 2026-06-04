# syntax=docker/dockerfile:1.7
# =============================================================================
# Aegis build/CI toolchain image.
#
# Honest scope: a Cloudflare Worker does NOT run in a container in production —
# it runs on Cloudflare's edge runtime (workerd). This image is the *reproducible
# build & CI toolchain* (Bun + Terraform + Wrangler) that produces the Worker
# bundle and runs the IaC, so CI is hermetic and pinned. It is not a runtime.
#
# Hardening: base pinned by tag (pin by @sha256 digest in CI — see note), non-root
# user, multi-stage so build tooling never bloats the final image, frozen lockfile,
# checksum-verified Terraform download, telemetry disabled.
# =============================================================================

# Pin by digest in CI: `docker buildx imagetools inspect oven/bun:1.2.18-slim`
FROM oven/bun:1.2.18-slim AS base
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
ENV CI=true \
    WRANGLER_SEND_METRICS=false \
    CHECKPOINT_DISABLE=1
ARG TERRAFORM_VERSION=1.9.8
ARG TARGETARCH=amd64

# ---- deps: install dependencies in a cacheable layer (frozen lockfile) -------
FROM base AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

# ---- build: typecheck, test, and bundle the Worker --------------------------
FROM deps AS build
WORKDIR /app
COPY . .
RUN bun run typecheck && bun test && bun run build

# ---- tools: Terraform (checksum-verified) for the IaC jobs -------------------
FROM base AS tools
# SHELL is not inherited across FROM, so re-set pipefail for this stage's piped RUN.
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
WORKDIR /opt
RUN --mount=type=cache,target=/var/cache/apt \
    apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip \
 && rm -rf /var/lib/apt/lists/*
RUN set -euo pipefail; \
    b="https://releases.hashicorp.com/terraform/${TERRAFORM_VERSION}"; \
    curl -fsSL -o tf.zip  "${b}/terraform_${TERRAFORM_VERSION}_linux_${TARGETARCH}.zip"; \
    curl -fsSL -o tf.sums "${b}/terraform_${TERRAFORM_VERSION}_SHA256SUMS"; \
    grep "linux_${TARGETARCH}.zip" tf.sums | sha256sum -c -; \
    unzip tf.zip -d /usr/local/bin/

# ---- ci: the published image — Bun + Terraform + bundle, as non-root --------
FROM oven/bun:1.2.18-slim AS ci
WORKDIR /workspace
COPY --from=tools  /usr/local/bin/terraform /usr/local/bin/terraform
COPY --from=build --chown=bun:bun /app/dist /workspace/dist
ENV WRANGLER_SEND_METRICS=false CHECKPOINT_DISABLE=1
USER bun
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD bun --version && terraform version || exit 1
ENTRYPOINT ["/bin/bash"]

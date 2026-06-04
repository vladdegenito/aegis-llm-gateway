-- Aegis D1 schema. Applied via:
--   wrangler d1 execute aegis-db --file migrations/0001_init.sql
-- (CI applies it as a deploy step after Terraform creates the database.)

CREATE TABLE IF NOT EXISTS tenants (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  api_key      TEXT NOT NULL UNIQUE,
  budget_usd   REAL NOT NULL DEFAULT 1.0,   -- hard spend cap
  spent_usd    REAL NOT NULL DEFAULT 0.0,   -- running spend (atomic ledger)
  rate_per_min INTEGER NOT NULL DEFAULT 10
);

CREATE TABLE IF NOT EXISTS requests (
  id             TEXT PRIMARY KEY,
  ts             INTEGER NOT NULL,           -- epoch ms
  tenant         TEXT NOT NULL,
  model          TEXT NOT NULL,
  tokens_in      INTEGER NOT NULL DEFAULT 0,
  tokens_out     INTEGER NOT NULL DEFAULT 0,
  cost_usd       REAL NOT NULL DEFAULT 0,
  latency_ms     INTEGER NOT NULL DEFAULT 0,
  status         INTEGER NOT NULL DEFAULT 200,
  guardrail_flags TEXT NOT NULL DEFAULT '[]', -- JSON array
  cache_hit      INTEGER NOT NULL DEFAULT 0,
  eval_score     REAL NOT NULL DEFAULT -1     -- [0,1]; -1 = n/a
);

CREATE INDEX IF NOT EXISTS idx_requests_ts ON requests (ts);
CREATE INDEX IF NOT EXISTS idx_requests_tenant ON requests (tenant);

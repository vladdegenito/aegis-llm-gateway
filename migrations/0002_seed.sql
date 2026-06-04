-- Seed tenants / virtual keys. Budgets are deliberately small so the public demo
-- link cannot run up real cost — the budget guardrail dogfoods itself.
-- The public-demo key is intentionally public (it is a rate-limited, $1-capped demo
-- principal), so it is safe to ship in the Worker config.

INSERT OR REPLACE INTO tenants (id, name, api_key, budget_usd, spent_usd, rate_per_min) VALUES
  ('public-demo', 'Public Demo', 'aegis_pub_demo_key', 1.00, 0.0, 10),
  ('acme',        'Acme Corp',   'aegis_sk_acme_7f3a91', 25.00, 0.0, 60),
  ('globex',      'Globex Inc',  'aegis_sk_globex_2c8d44', 10.00, 0.0, 30);

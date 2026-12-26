-- EuroMCP legal v2.1: record acceptance of AGB 2.1 + AVV 1.1, B2B company details for paid plans.
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS company_name TEXT;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS vat_id TEXT;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS terms_version TEXT;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS dpa_version TEXT;
CREATE INDEX IF NOT EXISTS approvals_expires_idx ON approvals (expires_at);

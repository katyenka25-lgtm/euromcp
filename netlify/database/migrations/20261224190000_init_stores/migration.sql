-- EU AI Eszköztár: API keys, monthly usage, rate-limit counters, Stripe webhook idempotency, approvals.
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  plan TEXT NOT NULL,
  status TEXT NOT NULL,
  email TEXT,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS api_keys_email_idx ON api_keys (lower(email));
CREATE INDEX IF NOT EXISTS api_keys_customer_idx ON api_keys (stripe_customer_id);
CREATE INDEX IF NOT EXISTS api_keys_subscription_idx ON api_keys (stripe_subscription_id);

CREATE TABLE IF NOT EXISTS usage_counts (
  key_id TEXT NOT NULL,
  period TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key_id, period)
);

CREATE TABLE IF NOT EXISTS rate_counters (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stripe_events (
  event_id TEXT PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  owner_key_hash TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  details JSONB,
  locale TEXT NOT NULL,
  status TEXT NOT NULL,
  decision_note TEXT,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  callback_url TEXT,
  callback_status TEXT,
  approver_email TEXT,
  email_sent BOOLEAN
);
CREATE INDEX IF NOT EXISTS approvals_owner_idx ON approvals (owner_key_hash, created_at DESC);

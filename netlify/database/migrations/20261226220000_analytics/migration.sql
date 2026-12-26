-- EuroMCP first-party, cookie-free visitor counter (GDPR-friendly).
-- No IP addresses, no user agents, no cookies and no cross-day identifiers are stored.
-- day is the calendar day in Europe/Vienna.

-- Aggregated page views per day, path and external referrer host ('' = direct / internal).
CREATE TABLE IF NOT EXISTS page_views_daily (
  day DATE NOT NULL,
  path TEXT NOT NULL,
  referrer_host TEXT NOT NULL DEFAULT '',
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path, referrer_host)
);

-- One row per distinct daily visitor hash: SHA-256(day|salt|ip|user_agent) truncated to 32 hex chars.
-- The salt is server-side; the hash cannot be linked across days. Rows older than 90 days are pruned.
CREATE TABLE IF NOT EXISTS daily_visitors (
  day DATE NOT NULL,
  visitor_hash TEXT NOT NULL,
  PRIMARY KEY (day, visitor_hash)
);
CREATE INDEX IF NOT EXISTS daily_visitors_day_idx ON daily_visitors (day);

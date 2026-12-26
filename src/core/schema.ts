import type { SqlRunner } from "./pgClient.js";

/**
 * Idempotent upgrade of existing databases to the legal v2.1 schema (same statements as
 * migration 20261226190000_legal_v21). Safe to run on every cold start.
 */
export const LEGAL_SCHEMA_SQL = [
  "ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS company_name TEXT",
  "ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS vat_id TEXT",
  "ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ",
  "ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS terms_version TEXT",
  "ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS dpa_version TEXT",
  "CREATE INDEX IF NOT EXISTS approvals_expires_idx ON approvals (expires_at)",
];

let ensured: Promise<void> | undefined;

export function ensureLegalSchema(db: SqlRunner): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      for (const sql of LEGAL_SCHEMA_SQL) await db.query(sql);
    })().catch((e) => { ensured = undefined; throw e; });
  }
  return ensured;
}

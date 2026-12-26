import type { ApiKeyRecord, KeyStatus, KeyStore } from "./store.js";
import type { Plan } from "./plans.js";
import type { SqlRunner } from "../core/pgClient.js";

interface KeyRow {
  id: string;
  key_hash: string;
  prefix: string;
  plan: string;
  status: string;
  email: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  company_name?: string | null;
  vat_id?: string | null;
  terms_accepted_at?: Date | string | null;
  terms_version?: string | null;
  dpa_version?: string | null;
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

function toRecord(r: KeyRow): ApiKeyRecord {
  const rec: ApiKeyRecord = {
    id: r.id,
    keyHash: r.key_hash,
    prefix: r.prefix,
    plan: r.plan as Plan,
    status: r.status as KeyStatus,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
  if (r.email != null) rec.email = r.email;
  if (r.stripe_customer_id != null) rec.stripeCustomerId = r.stripe_customer_id;
  if (r.stripe_subscription_id != null) rec.stripeSubscriptionId = r.stripe_subscription_id;
  if (r.company_name != null) rec.companyName = r.company_name;
  if (r.vat_id != null) rec.vatId = r.vat_id;
  if (r.terms_accepted_at != null) rec.termsAcceptedAt = iso(r.terms_accepted_at);
  if (r.terms_version != null) rec.termsVersion = r.terms_version;
  if (r.dpa_version != null) rec.dpaVersion = r.dpa_version;
  return rec;
}

const COLS = "id, key_hash, prefix, plan, status, email, stripe_customer_id, stripe_subscription_id, created_at, updated_at, company_name, vat_id, terms_accepted_at, terms_version, dpa_version";

export const SQL = {
  upsertKey:
    "INSERT INTO api_keys (" + COLS + ") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) " +
    "ON CONFLICT (id) DO UPDATE SET key_hash = EXCLUDED.key_hash, prefix = EXCLUDED.prefix, plan = EXCLUDED.plan, " +
    "status = EXCLUDED.status, email = EXCLUDED.email, stripe_customer_id = EXCLUDED.stripe_customer_id, " +
    "stripe_subscription_id = EXCLUDED.stripe_subscription_id, updated_at = EXCLUDED.updated_at, " +
    "company_name = COALESCE(EXCLUDED.company_name, api_keys.company_name), vat_id = COALESCE(EXCLUDED.vat_id, api_keys.vat_id), " +
    "terms_accepted_at = COALESCE(EXCLUDED.terms_accepted_at, api_keys.terms_accepted_at), " +
    "terms_version = COALESCE(EXCLUDED.terms_version, api_keys.terms_version), dpa_version = COALESCE(EXCLUDED.dpa_version, api_keys.dpa_version)",
  incrementUsage:
    "INSERT INTO usage_counts (key_id, period, count) VALUES ($1, $2, 1) " +
    "ON CONFLICT (key_id, period) DO UPDATE SET count = usage_counts.count + 1 RETURNING count",
  incrementCounter:
    "INSERT INTO rate_counters (bucket, count, updated_at) VALUES ($1, 1, NOW()) " +
    "ON CONFLICT (bucket) DO UPDATE SET count = rate_counters.count + 1, updated_at = NOW() RETURNING count",
  markEvent: "INSERT INTO stripe_events (event_id) VALUES ($1) ON CONFLICT (event_id) DO NOTHING RETURNING event_id",
};

/** KeyStore backed by Postgres (Netlify Database). All counters use atomic upserts. */
export class PostgresKeyStore implements KeyStore {
  constructor(private readonly db: SqlRunner) {}

  private async one(sql: string, params: unknown[]): Promise<ApiKeyRecord | null> {
    const rows = await this.db.query<KeyRow>(sql, params);
    return rows[0] ? toRecord(rows[0]) : null;
  }
  private async many(sql: string, params: unknown[]): Promise<ApiKeyRecord[]> {
    return (await this.db.query<KeyRow>(sql, params)).map(toRecord);
  }

  getByHash(keyHash: string) {
    return this.one("SELECT " + COLS + " FROM api_keys WHERE key_hash = $1", [keyHash]);
  }
  getById(id: string) {
    return this.one("SELECT " + COLS + " FROM api_keys WHERE id = $1", [id]);
  }
  findByStripeCustomer(customerId: string) {
    return this.many("SELECT " + COLS + " FROM api_keys WHERE stripe_customer_id = $1 ORDER BY created_at", [customerId]);
  }
  findByStripeSubscription(subscriptionId: string) {
    return this.many("SELECT " + COLS + " FROM api_keys WHERE stripe_subscription_id = $1 ORDER BY created_at", [subscriptionId]);
  }
  findByEmail(email: string) {
    return this.many("SELECT " + COLS + " FROM api_keys WHERE lower(email) = lower($1) ORDER BY created_at", [email.trim()]);
  }

  async save(record: ApiKeyRecord) {
    await this.db.query(SQL.upsertKey, [
      record.id, record.keyHash, record.prefix, record.plan, record.status, record.email ?? null,
      record.stripeCustomerId ?? null, record.stripeSubscriptionId ?? null, record.createdAt, record.updatedAt,
      record.companyName ?? null, record.vatId ?? null, record.termsAcceptedAt ?? null, record.termsVersion ?? null, record.dpaVersion ?? null,
    ]);
  }

  /** Insert a record only if its id is new (used when importing existing Netlify Blobs data). */
  async insertIfMissing(record: ApiKeyRecord): Promise<void> {
    await this.db.query(
      "INSERT INTO api_keys (" + COLS + ") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) ON CONFLICT DO NOTHING",
      [record.id, record.keyHash, record.prefix, record.plan, record.status, record.email ?? null,
        record.stripeCustomerId ?? null, record.stripeSubscriptionId ?? null, record.createdAt, record.updatedAt,
        record.companyName ?? null, record.vatId ?? null, record.termsAcceptedAt ?? null, record.termsVersion ?? null, record.dpaVersion ?? null],
    );
  }

  async incrementUsage(keyId: string, period: string) {
    const rows = await this.db.query<{ count: number }>(SQL.incrementUsage, [keyId, period]);
    return Number(rows[0]?.count ?? 0);
  }

  async getUsage(keyId: string, period: string) {
    const rows = await this.db.query<{ count: number }>("SELECT count FROM usage_counts WHERE key_id = $1 AND period = $2", [keyId, period]);
    return Number(rows[0]?.count ?? 0);
  }

  /** Keep the larger of the two counts (import of Blobs usage without ever lowering a Postgres count). */
  async mergeUsage(keyId: string, period: string, count: number) {
    await this.db.query(
      "INSERT INTO usage_counts (key_id, period, count) VALUES ($1, $2, $3) " +
      "ON CONFLICT (key_id, period) DO UPDATE SET count = GREATEST(usage_counts.count, EXCLUDED.count)",
      [keyId, period, count],
    );
  }

  async markEventProcessed(eventId: string) {
    const rows = await this.db.query(SQL.markEvent, [eventId]);
    return rows.length > 0;
  }

  async incrementCounter(bucket: string) {
    const rows = await this.db.query<{ count: number }>(SQL.incrementCounter, [bucket]);
    return Number(rows[0]?.count ?? 0);
  }

  async listUsage(keyId: string) {
    const rows = await this.db.query<{ period: string; count: number }>("SELECT period, count FROM usage_counts WHERE key_id = $1 ORDER BY period", [keyId]);
    return rows.map((r) => ({ keyId, period: r.period, count: Number(r.count) }));
  }

  async deleteKey(id: string) {
    await this.db.query("DELETE FROM usage_counts WHERE key_id = $1", [id]);
    await this.db.query("DELETE FROM api_keys WHERE id = $1", [id]);
  }

  async deleteCountersBefore(cutoff: Date) {
    const rows = await this.db.query<{ bucket: string }>("DELETE FROM rate_counters WHERE updated_at < $1 RETURNING bucket", [cutoff.toISOString()]);
    return rows.length;
  }
}

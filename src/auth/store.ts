import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Plan } from "./plans.js";

export type KeyStatus = "active" | "suspended" | "revoked";

export interface ApiKeyRecord {
  id: string;
  /** SHA-256 hash of the plaintext key; plaintext is never stored. */
  keyHash: string;
  /** First characters for display, e.g. "euai_live_ab12" */
  prefix: string;
  plan: Plan;
  status: KeyStatus;
  email?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  createdAt: string;
  updatedAt: string;
  /** B2B details collected for paid plans. */
  companyName?: string;
  vatId?: string;
  /** Acceptance of AGB + AVV (checkbox). */
  termsAcceptedAt?: string;
  termsVersion?: string;
  dpaVersion?: string;
}

export interface UsageRecord {
  keyId: string;
  /** "YYYY-MM" (UTC) */
  period: string;
  count: number;
}

/**
 * Pluggable persistence. Phase 1: in-memory. Phase 2: Netlify Database (Postgres)
 * for keys + usage counters (or Netlify Blobs for low volume).
 */
export interface KeyStore {
  getByHash(keyHash: string): Promise<ApiKeyRecord | null>;
  getById(id: string): Promise<ApiKeyRecord | null>;
  findByStripeCustomer(customerId: string): Promise<ApiKeyRecord[]>;
  findByStripeSubscription(subscriptionId: string): Promise<ApiKeyRecord[]>;
  findByEmail(email: string): Promise<ApiKeyRecord[]>;
  save(record: ApiKeyRecord): Promise<void>;
  /** Atomically increment usage for the period and return the new count. */
  incrementUsage(keyId: string, period: string): Promise<number>;
  getUsage(keyId: string, period: string): Promise<number>;
  /** Record a processed webhook event id; returns false if it was already processed (idempotency). */
  markEventProcessed(eventId: string): Promise<boolean>;
  /** Optional generic counter (rate limiting). */
  incrementCounter?(bucket: string): Promise<number>;
  /** Monthly usage counters of one key (account export). */
  listUsage?(keyId: string): Promise<UsageRecord[]>;
  /** Permanently delete a key and its usage counters (account deletion). */
  deleteKey?(id: string): Promise<void>;
  /** Delete rate-limit counters last updated before the cutoff (retention). */
  deleteCountersBefore?(cutoff: Date): Promise<number>;
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export function generateApiKey(mode: "live" | "test" = "live"): string {
  return "euai_" + mode + "_" + randomBytes(24).toString("base64url");
}

export class InMemoryKeyStore implements KeyStore {
  private byId = new Map<string, ApiKeyRecord>();
  private usage = new Map<string, number>();
  private events = new Set<string>();

  async getByHash(keyHash: string) {
    for (const r of this.byId.values()) if (r.keyHash === keyHash) return { ...r };
    return null;
  }
  async getById(id: string) {
    const r = this.byId.get(id);
    return r ? { ...r } : null;
  }
  async findByStripeCustomer(customerId: string) {
    return [...this.byId.values()].filter((r) => r.stripeCustomerId === customerId).map((r) => ({ ...r }));
  }
  async findByStripeSubscription(subscriptionId: string) {
    return [...this.byId.values()].filter((r) => r.stripeSubscriptionId === subscriptionId).map((r) => ({ ...r }));
  }
  async findByEmail(email: string) {
    const e = email.toLowerCase();
    return [...this.byId.values()].filter((r) => r.email?.toLowerCase() === e).map((r) => ({ ...r }));
  }
  async save(record: ApiKeyRecord) {
    this.byId.set(record.id, { ...record });
  }
  async incrementUsage(keyId: string, period: string) {
    const k = keyId + ":" + period;
    const n = (this.usage.get(k) ?? 0) + 1;
    this.usage.set(k, n);
    return n;
  }
  async getUsage(keyId: string, period: string) {
    return this.usage.get(keyId + ":" + period) ?? 0;
  }
  async markEventProcessed(eventId: string) {
    if (this.events.has(eventId)) return false;
    this.events.add(eventId);
    return true;
  }
  private counters = new Map<string, number>();
  async incrementCounter(bucket: string) {
    const n = (this.counters.get(bucket) ?? 0) + 1;
    this.counters.set(bucket, n);
    return n;
  }
  listAll(): ApiKeyRecord[] {
    return [...this.byId.values()].map((r) => ({ ...r }));
  }
  async listUsage(keyId: string) {
    const out: UsageRecord[] = [];
    for (const [k, count] of this.usage) {
      if (k.startsWith(keyId + ":")) out.push({ keyId, period: k.slice(keyId.length + 1), count });
    }
    return out.sort((a, b) => a.period.localeCompare(b.period));
  }
  async deleteKey(id: string) {
    this.byId.delete(id);
    for (const k of [...this.usage.keys()]) if (k.startsWith(id + ":")) this.usage.delete(k);
  }
}

export interface IssueKeyInput {
  plan: Plan;
  email?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  mode?: "live" | "test";
  /** Provide a fixed plaintext key (e.g. local dev seed). */
  plaintext?: string;
  companyName?: string;
  vatId?: string;
  termsAcceptedAt?: string;
  termsVersion?: string;
  dpaVersion?: string;
}

/** Create and persist a new API key. Returns the plaintext exactly once. */
export async function issueApiKey(store: KeyStore, input: IssueKeyInput): Promise<{ record: ApiKeyRecord; plaintext: string }> {
  const plaintext = input.plaintext ?? generateApiKey(input.mode ?? "live");
  const now = new Date().toISOString();
  const record: ApiKeyRecord = {
    id: randomUUID(),
    keyHash: hashApiKey(plaintext),
    prefix: plaintext.slice(0, 14),
    plan: input.plan,
    status: "active",
    email: input.email,
    stripeCustomerId: input.stripeCustomerId,
    stripeSubscriptionId: input.stripeSubscriptionId,
    createdAt: now,
    updatedAt: now,
  };
  if (input.companyName) record.companyName = input.companyName;
  if (input.vatId) record.vatId = input.vatId;
  if (input.termsAcceptedAt) record.termsAcceptedAt = input.termsAcceptedAt;
  if (input.termsVersion) record.termsVersion = input.termsVersion;
  if (input.dpaVersion) record.dpaVersion = input.dpaVersion;
  await store.save(record);
  return { record, plaintext };
}

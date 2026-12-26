import { createHash } from "node:crypto";
import type { ApiKeyRecord, KeyStore } from "./store.js";

/**
 * Minimal subset of the @netlify/blobs Store API used here (keeps the store testable
 * with an in-memory fake).
 */
export interface BlobStoreLike {
  get(key: string, options?: { type?: "json" | "text" }): Promise<any>;
  setJSON(key: string, value: unknown, options?: { onlyIfNew?: boolean }): Promise<{ modified: boolean; etag?: string }>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string }): Promise<{ blobs: { key: string }[] }>;
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, "_");
const emailKey = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

/**
 * KeyStore backed by Netlify Blobs.
 *
 * Layout (one blob per entity, so records never overwrite each other):
 *   keys/<id>                 -> ApiKeyRecord
 *   hash/<sha256>             -> { id }
 *   email/<sha256(email)>/<id>-> 1      (index)
 *   customer/<cus>/<id>       -> 1      (index)
 *   subscription/<sub>/<id>   -> 1      (index)
 *   usage/<id>/<YYYY-MM>      -> { count }
 *   events/<eventId>          -> { at }  (webhook idempotency, written with onlyIfNew)
 *   ratelimit/<bucket>/<slot> -> { count }
 *
 * Consistency: stores are opened with consistency "strong".
 * Note: Blobs has no atomic increment; usage counters are read-modify-write and may
 * undercount under heavy concurrent traffic from the same key. Acceptable for an MVP;
 * move counters to Netlify Database (Postgres) before scale.
 */
export class NetlifyBlobsKeyStore implements KeyStore {
  constructor(private readonly blobs: BlobStoreLike) {}

  private async index(prefix: string, id: string) {
    await this.blobs.setJSON(prefix + "/" + id, 1);
  }

  private async idsUnder(prefix: string): Promise<string[]> {
    const { blobs } = await this.blobs.list({ prefix: prefix + "/" });
    return blobs.map((b) => b.key.slice(prefix.length + 1)).filter(Boolean);
  }

  private async records(ids: string[]): Promise<ApiKeyRecord[]> {
    const out: ApiKeyRecord[] = [];
    for (const id of ids) {
      const r = await this.getById(id);
      if (r) out.push(r);
    }
    return out;
  }

  async getByHash(keyHash: string) {
    const ref = await this.blobs.get("hash/" + safe(keyHash), { type: "json" });
    if (!ref?.id) return null;
    return this.getById(ref.id);
  }

  async getById(id: string): Promise<ApiKeyRecord | null> {
    const r = await this.blobs.get("keys/" + safe(id), { type: "json" });
    return (r as ApiKeyRecord) ?? null;
  }

  async findByStripeCustomer(customerId: string) {
    return this.records(await this.idsUnder("customer/" + safe(customerId)));
  }

  async findByStripeSubscription(subscriptionId: string) {
    return this.records(await this.idsUnder("subscription/" + safe(subscriptionId)));
  }

  async findByEmail(email: string) {
    return this.records(await this.idsUnder("email/" + emailKey(email)));
  }

  async save(record: ApiKeyRecord) {
    const prev = await this.getById(record.id);
    await this.blobs.setJSON("keys/" + safe(record.id), record);
    await this.blobs.setJSON("hash/" + safe(record.keyHash), { id: record.id });
    if (prev && prev.keyHash !== record.keyHash) await this.blobs.delete("hash/" + safe(prev.keyHash));
    if (record.email) await this.index("email/" + emailKey(record.email), record.id);
    if (record.stripeCustomerId) await this.index("customer/" + safe(record.stripeCustomerId), record.id);
    if (record.stripeSubscriptionId) await this.index("subscription/" + safe(record.stripeSubscriptionId), record.id);
  }

  async incrementUsage(keyId: string, period: string) {
    const k = "usage/" + safe(keyId) + "/" + safe(period);
    const cur = (await this.blobs.get(k, { type: "json" })) as { count?: number } | null;
    const n = (cur?.count ?? 0) + 1;
    await this.blobs.setJSON(k, { count: n });
    return n;
  }

  async getUsage(keyId: string, period: string) {
    const cur = (await this.blobs.get("usage/" + safe(keyId) + "/" + safe(period), { type: "json" })) as { count?: number } | null;
    return cur?.count ?? 0;
  }

  async markEventProcessed(eventId: string) {
    const res = await this.blobs.setJSON("events/" + safe(eventId), { at: new Date().toISOString() }, { onlyIfNew: true });
    return res.modified;
  }

  /** Simple counter for rate limiting (e.g. free-key requests per IP per day). Returns the new count. */
  async incrementCounter(bucket: string): Promise<number> {
    const k = "ratelimit/" + safe(bucket);
    const cur = (await this.blobs.get(k, { type: "json" })) as { count?: number } | null;
    const n = (cur?.count ?? 0) + 1;
    await this.blobs.setJSON(k, { count: n });
    return n;
  }

  async listUsage(keyId: string) {
    const prefix = "usage/" + safe(keyId) + "/";
    const { blobs } = await this.blobs.list({ prefix });
    const out = [];
    for (const b of blobs) {
      const u = (await this.blobs.get(b.key, { type: "json" })) as { count?: number } | null;
      out.push({ keyId, period: b.key.slice(prefix.length), count: Number(u?.count ?? 0) });
    }
    return out.sort((a, b) => a.period.localeCompare(b.period));
  }

  async deleteKey(id: string) {
    const rec = await this.getById(id);
    if (rec) {
      await this.blobs.delete("hash/" + safe(rec.keyHash));
      if (rec.email) await this.blobs.delete("email/" + emailKey(rec.email) + "/" + safe(id));
      if (rec.stripeCustomerId) await this.blobs.delete("customer/" + safe(rec.stripeCustomerId) + "/" + safe(id));
      if (rec.stripeSubscriptionId) await this.blobs.delete("subscription/" + safe(rec.stripeSubscriptionId) + "/" + safe(id));
    }
    const prefix = "usage/" + safe(id) + "/";
    const { blobs } = await this.blobs.list({ prefix });
    for (const b of blobs) await this.blobs.delete(b.key);
    await this.blobs.delete("keys/" + safe(id));
  }
}

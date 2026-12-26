import { InMemoryKeyStore, issueApiKey, type KeyStore, type ApiKeyRecord } from "../auth/store.js";
import { NetlifyBlobsKeyStore } from "../auth/netlifyBlobsStore.js";
import { PostgresKeyStore } from "../auth/postgresStore.js";
import { isPlan } from "../auth/plans.js";
import type { AppDeps } from "./rest.js";
import { InMemoryApprovalStore, NetlifyBlobsApprovalStore, type ApprovalStore, type ApprovalRecord } from "../modules/approvals/store.js";
import { PostgresApprovalStore } from "../modules/approvals/postgresStore.js";
import { pgRunner, type SqlRunner, type StorageBackend } from "./pgClient.js";
import { ensureLegalSchema } from "./schema.js";

/**
 * Runtime wiring.
 * - Postgres (Netlify Database) whenever NETLIFY_DB_URL / NETLIFY_DATABASE_URL / DATABASE_URL is configured.
 * - Otherwise on Netlify (Functions runtime injects blobs context): Netlify Blobs (persistent).
 * - Locally / in unit tests: in-memory, optionally seeded from EUAI_DEV_API_KEYS.
 */
declare const Netlify: { env: { get(name: string): string | undefined } } | undefined;

export function env(name: string): string | undefined {
  try {
    if (typeof Netlify !== "undefined" && Netlify?.env) {
      const v = Netlify.env.get(name);
      if (v !== undefined) return v;
    }
  } catch { /* ignore */ }
  return typeof process !== "undefined" ? process.env?.[name] : undefined;
}

/** Connection string for Postgres, if configured. EUAI_STORE=memory|blobs disables Postgres (tests). */
export function postgresUrl(): string | undefined {
  const forced = env("EUAI_STORE");
  if (forced === "memory" || forced === "blobs") return undefined;
  return env("NETLIFY_DB_URL") || env("NETLIFY_DATABASE_URL") || env("DATABASE_URL") || undefined;
}

let singleton: AppDeps | undefined;

async function blobsStore(): Promise<any | null> {
  if (env("EUAI_STORE") === "memory") return null;
  try {
    const { getStore } = await import("@netlify/blobs");
    const blobs = getStore({ name: "eu-ai-toolkit", consistency: "strong" });
    await blobs.get("__probe__");
    return blobs;
  } catch {
    return null;
  }
}

/**
 * One-time, idempotent import of existing Netlify Blobs data into Postgres so that API keys,
 * usage counters and approvals survive the switch of storage backend. Never overwrites Postgres rows.
 */
export async function importBlobsIntoPostgres(blobs: any, db: SqlRunner, keys: PostgresKeyStore, approvals: PostgresApprovalStore): Promise<void> {
  const done = await db.query("SELECT event_id FROM stripe_events WHERE event_id = $1", ["__blobs_import_v1__"]);
  if (done.length) return;
  const listIds = async (prefix: string) => (await blobs.list({ prefix })).blobs.map((b: { key: string }) => b.key.slice(prefix.length)).filter(Boolean);
  for (const id of await listIds("keys/")) {
    const rec = (await blobs.get("keys/" + id, { type: "json" })) as ApiKeyRecord | null;
    if (rec?.id) await keys.insertIfMissing(rec);
    for (const period of await listIds("usage/" + id + "/")) {
      const u = (await blobs.get("usage/" + id + "/" + period, { type: "json" })) as { count?: number } | null;
      if (u?.count) await keys.mergeUsage(rec?.id ?? id, period, u.count);
    }
  }
  for (const id of await listIds("approvals/")) {
    const rec = (await blobs.get("approvals/" + id, { type: "json" })) as ApprovalRecord | null;
    if (rec?.id) await approvals.insertIfMissing(rec);
  }
  for (const ev of await listIds("events/")) {
    await db.query("INSERT INTO stripe_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING", [ev]);
  }
  await keys.markEventProcessed("__blobs_import_v1__");
}

export async function createStore(): Promise<{ store: KeyStore; approvals: ApprovalStore; kind: StorageBackend }> {
  const url = postgresUrl();
  if (url) {
    try {
      const db = await pgRunner(url);
      await db.query("SELECT 1 FROM api_keys LIMIT 1"); // verifies connectivity + migrated schema
      await ensureLegalSchema(db); // adds legal v2.1 columns if the migration has not run yet
      const store = new PostgresKeyStore(db);
      const approvals = new PostgresApprovalStore(db);
      const blobs = await blobsStore();
      if (blobs) {
        try { await importBlobsIntoPostgres(blobs, db, store, approvals); } catch (e) { console.error("blobs->postgres import failed", (e as Error).message); }
      }
      return { store, approvals, kind: "postgres" };
    } catch (e) {
      console.error("Postgres unavailable, falling back:", (e as Error).message);
    }
  }
  const blobs = await blobsStore();
  if (blobs) return { store: new NetlifyBlobsKeyStore(blobs), approvals: new NetlifyBlobsApprovalStore(blobs), kind: "netlify-blobs" };

  const store = new InMemoryKeyStore();
  const seeds = env("EUAI_DEV_API_KEYS");
  if (seeds) {
    for (const part of seeds.split(",").map((s) => s.trim()).filter(Boolean)) {
      const [key, plan] = part.split(":");
      if (key) await issueApiKey(store, { plan: isPlan(plan) ? plan : "free", plaintext: key, mode: "test", email: "dev@localhost" });
    }
  }
  return { store, approvals: new InMemoryApprovalStore(), kind: "memory" };
}

export async function getDeps(): Promise<AppDeps> {
  if (!singleton) {
    const prices: Partial<Record<"starter" | "pro" | "business", string>> = {};
    const priceToPlan: Record<string, "starter" | "pro" | "business"> = {};
    for (const p of ["starter", "pro", "business"] as const) {
      const id = env("STRIPE_PRICE_" + p.toUpperCase());
      if (id) { priceToPlan[id] = p; prices[p] = id; }
    }
    const stripeSecretKey = env("STRIPE_SECRET_KEY");
    // Live mode only when explicitly enabled (STRIPE_KEY_MODE=live); otherwise test mode (default).
    const keyMode: "live" | "test" = env("STRIPE_KEY_MODE") === "live" ? "live" : "test";
    const { store, approvals, kind } = await createStore();
    singleton = {
      approvals: {
        approvals,
        email: { resendApiKey: env("RESEND_API_KEY"), from: env("RESEND_FROM") },
      },
      store,
      storeKind: kind,
      stripeWebhookSecret: env("STRIPE_WEBHOOK_SECRET"),
      billingConfig: { priceToPlan, keyMode },
      selfService: {
        store,
        stripeSecretKey,
        stripePrices: prices,
        email: { resendApiKey: env("RESEND_API_KEY"), from: env("RESEND_FROM") },
        keyMode,
      },
    };
  }
  return singleton;
}

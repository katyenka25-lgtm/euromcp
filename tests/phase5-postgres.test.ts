import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import pg from "pg";
import { NetlifyDB } from "@netlify/database-dev";
import { PostgresKeyStore, SQL } from "../src/auth/postgresStore.js";
import { PostgresApprovalStore, APPROVAL_SQL } from "../src/modules/approvals/postgresStore.js";
import type { SqlRunner } from "../src/core/pgClient.js";
import type { ApprovalRecord } from "../src/modules/approvals/store.js";
import { importBlobsIntoPostgres } from "../src/core/runtime.js";

describe("Postgres SQL statements (static checks)", () => {
  it("usage increment is an atomic upsert", () => {
    expect(SQL.incrementUsage).toContain("INSERT INTO usage_counts (key_id, period, count) VALUES ($1, $2, 1)");
    expect(SQL.incrementUsage).toContain("ON CONFLICT (key_id, period) DO UPDATE SET count = usage_counts.count + 1 RETURNING count");
  });
  it("stripe event idempotency uses ON CONFLICT DO NOTHING", () => {
    expect(SQL.markEvent).toContain("INSERT INTO stripe_events");
    expect(SQL.markEvent).toContain("ON CONFLICT (event_id) DO NOTHING RETURNING event_id");
  });
  it("approval decision is single-use and rejects expired rows", () => {
    expect(APPROVAL_SQL.decideByToken).toContain("UPDATE approvals SET status = $1, decision_note = $2, decided_at = NOW()");
    expect(APPROVAL_SQL.decideByToken).toContain("WHERE token = $3 AND status = 'pending' AND expires_at > NOW() RETURNING *");
    expect(APPROVAL_SQL.decideById).toContain("status = 'pending' AND expires_at > NOW()");
  });
  it("mock runner: store methods pass parameters and map rows", async () => {
    const calls: { text: string; params?: unknown[] }[] = [];
    const mock: SqlRunner = {
      async query<T>(text: string, params?: unknown[]) {
        calls.push({ text, params });
        if (text.includes("usage_counts") && text.includes("RETURNING")) return [{ count: 7 }] as T[];
        if (text.includes("stripe_events")) return [] as T[];
        return [] as T[];
      },
    };
    const keys = new PostgresKeyStore(mock);
    expect(await keys.incrementUsage("k1", "2026-12")).toBe(7);
    expect(calls[0]!.params).toEqual(["k1", "2026-12"]);
    expect(await keys.markEventProcessed("evt_1")).toBe(false);
    const approvals = new PostgresApprovalStore(mock);
    expect(await approvals.decideIfPending("a1", { status: "approved", decisionNote: "ok" })).toBeNull();
    expect(calls[2]!.params?.slice(0, 3)).toEqual(["a1", "approved", "ok"]);
    await expect(approvals.decideIfPending("a1", { status: "pending" })).rejects.toThrow();
  });
});

describe("Postgres stores against a real local Postgres", () => {
  let ndb: NetlifyDB;
  let pool: pg.Pool;
  let db: SqlRunner;
  const keys = () => new PostgresKeyStore(db);

  beforeAll(async () => {
    ndb = new NetlifyDB();
    const url = await ndb.start();
    pool = new pg.Pool({ connectionString: url });
    const sql = readFileSync("netlify/database/migrations/20261224190000_init_stores/migration.sql", "utf8");
    await pool.query(sql);
    await pool.query(sql); // idempotent re-apply
    const sql2 = readFileSync("netlify/database/migrations/20261226190000_legal_v21/migration.sql", "utf8");
    await pool.query(sql2);
    await pool.query(sql2);
    db = { async query<T>(text: string, params?: unknown[]) { return (await pool.query(text, params)).rows as T[]; } };
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await ndb?.stop();
  });

  const rec = (id: string) => ({
    id, keyHash: "hash-" + id, prefix: "euai_test_x", plan: "pro" as const, status: "active" as const,
    email: "User@Example.com", stripeCustomerId: "cus_" + id, stripeSubscriptionId: "sub_" + id,
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  });

  it("saves, updates and finds keys by hash, id, email, customer, subscription", async () => {
    const k = keys();
    await k.save(rec("k1"));
    await k.save({ ...rec("k1"), plan: "business", status: "suspended" });
    const byHash = await k.getByHash("hash-k1");
    expect(byHash?.plan).toBe("business");
    expect(byHash?.status).toBe("suspended");
    expect(byHash?.createdAt).toBe("2026-12-01T00:00:00.000Z");
    expect((await k.getById("k1"))?.id).toBe("k1");
    expect((await k.findByEmail("user@example.com")).map((r) => r.id)).toEqual(["k1"]);
    expect((await k.findByStripeCustomer("cus_k1")).length).toBe(1);
    expect((await k.findByStripeSubscription("sub_k1")).length).toBe(1);
    expect(await k.getByHash("nope")).toBeNull();
  });

  it("concurrent usage increments never lose counts", async () => {
    const k = keys();
    await Promise.all(Array.from({ length: 50 }, () => k.incrementUsage("conc", "2026-12")));
    expect(await k.getUsage("conc", "2026-12")).toBe(50);
    expect(await k.getUsage("conc", "2027-01")).toBe(0);
  });

  it("rate-limit counter is atomic and webhook events are idempotent", async () => {
    const k = keys();
    const res = await Promise.all(Array.from({ length: 20 }, () => k.incrementCounter("ip-1")));
    expect(Math.max(...res)).toBe(20);
    expect(await k.markEventProcessed("evt_A")).toBe(true);
    expect(await k.markEventProcessed("evt_A")).toBe(false);
  });

  const appr = (id: string, expiresInMs = 3_600_000): ApprovalRecord => ({
    id, token: "tok-" + id, ownerKeyHash: "owner1", title: "Pay", summary: "Pay invoice", details: { amount: "10 EUR" },
    locale: "el", status: "pending", createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
  });

  it("approval CRUD and mapping", async () => {
    const a = new PostgresApprovalStore(db);
    await a.create(appr("a1"));
    const r = await a.getByToken("tok-a1");
    expect(r?.details).toEqual({ amount: "10 EUR" });
    expect(r?.locale).toBe("el");
    expect((await a.listByOwner("owner1")).some((x) => x.id === "a1")).toBe(true);
    await a.save({ ...r!, callbackStatus: "sent" });
    expect((await a.getById("a1"))?.callbackStatus).toBe("sent");
  });

  it("concurrent decisions: exactly one wins", async () => {
    const a = new PostgresApprovalStore(db);
    await a.create(appr("a2"));
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => a.decideIfPending("a2", { status: i % 2 ? "approved" : "rejected", decisionNote: "n" + i })));
    expect(results.filter(Boolean).length).toBe(1);
    const decided = await a.getById("a2");
    expect(["approved", "rejected"]).toContain(decided?.status);
    expect(decided?.decidedAt).toBeTruthy();
    expect(await a.decideByToken("tok-a2", "approved", null)).toBeNull();
  });

  it("expired approvals cannot be decided", async () => {
    const a = new PostgresApprovalStore(db);
    await a.create(appr("a3", -1000));
    expect(await a.decideIfPending("a3", { status: "approved" })).toBeNull();
    expect(await a.decideByToken("tok-a3", "rejected", null)).toBeNull();
    expect((await a.getById("a3"))?.status).toBe("pending");
  });

  it("imports existing Netlify Blobs data once without overwriting", async () => {
    const data: Record<string, unknown> = {
      "keys/b1": { ...rec("b1"), keyHash: "hash-b1" },
      "usage/b1/2026-12": { count: 12 },
      "approvals/ab1": appr("ab1"),
    };
    const blobs = {
      async list({ prefix }: { prefix: string }) { return { blobs: Object.keys(data).filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
      async get(key: string) { return data[key] ?? null; },
    };
    await keys().save({ ...rec("b1"), keyHash: "hash-b1", plan: "starter" });
    await importBlobsIntoPostgres(blobs, db, keys(), new PostgresApprovalStore(db));
    expect((await keys().getById("b1"))?.plan).toBe("starter"); // not overwritten
    expect(await keys().getUsage("b1", "2026-12")).toBe(12);
    expect((await new PostgresApprovalStore(db).getById("ab1"))?.token).toBe("tok-ab1");
    data["usage/b1/2026-12"] = { count: 99 };
    await importBlobsIntoPostgres(blobs, db, keys(), new PostgresApprovalStore(db));
    expect(await keys().getUsage("b1", "2026-12")).toBe(12); // second run skipped
  });
});

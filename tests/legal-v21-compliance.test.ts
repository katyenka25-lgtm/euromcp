import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import pg from "pg";
import { NetlifyDB } from "@netlify/database-dev";
import { handleApp } from "../src/core/app.js";
import { InMemoryKeyStore, issueApiKey } from "../src/auth/store.js";
import { InMemoryApprovalStore, type ApprovalRecord } from "../src/modules/approvals/store.js";
import { PostgresKeyStore } from "../src/auth/postgresStore.js";
import { PostgresApprovalStore } from "../src/modules/approvals/postgresStore.js";
import { ensureLegalSchema } from "../src/core/schema.js";
import { approvalRetentionCutoff, runRetentionCleanup } from "../src/core/retention.js";
import type { AppDeps } from "../src/core/rest.js";
import type { SqlRunner } from "../src/core/pgClient.js";

function setup(extra: Partial<AppDeps["selfService"]> = {}) {
  const store = new InMemoryKeyStore();
  const approvals = new InMemoryApprovalStore();
  const deps: AppDeps = { store, approvals: { approvals, skipDnsCheck: true }, selfService: { store, keyMode: "test", ...extra } };
  const call = (p: string, init: RequestInit = {}) => handleApp(new Request("http://localhost" + p, init), deps);
  const post = (p: string, body: unknown, key?: string) =>
    call(p, { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: JSON.stringify(body) });
  return { store, approvals, deps, call, post };
}

function approval(id: string, owner: string, expiresAt: string): ApprovalRecord {
  return { id, token: "tok_" + id, ownerKeyHash: owner, title: "T " + id, summary: "S", locale: "de", status: "approved", createdAt: "2025-01-01T00:00:00.000Z", expiresAt };
}

describe("mandatory legal acceptance", () => {
  it("rejects free key registration without acceptedTerms and stores version + time when accepted", async () => {
    const { post, store } = setup();
    const r = await post("/api/v1/keys/free", { email: "a@example.com" });
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe("terms_not_accepted");
    const r2 = await post("/api/v1/keys/free", { email: "a@example.com", acceptedTerms: false });
    expect(r2.status).toBe(400);
    const ok = await post("/api/v1/keys/free", { email: "a@example.com", acceptedTerms: true });
    expect(ok.status).toBe(201);
    const rec = (await store.findByEmail("a@example.com"))[0]!;
    expect(rec.termsVersion).toBe("2.1");
    expect(rec.dpaVersion).toBe("1.1");
    expect(Date.parse(rec.termsAcceptedAt!)).toBeGreaterThan(0);
  });
});

describe("paid checkout B2B details", () => {
  function stripeMock() {
    const calls: string[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push(decodeURIComponent(String(init.body ?? "")));
      if (String(url).includes("/prices") && init.method === "GET") return Response.json({ data: [{ id: "price_x" }] });
      return Response.json({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" });
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  }

  it("requires acceptance, company name and VAT ID", async () => {
    const m = stripeMock();
    const { post } = setup({ stripeSecretKey: "sk_test_mock", fetchImpl: m.fetchImpl });
    expect((await post("/api/v1/billing/checkout", { plan: "pro", companyName: "ACME GmbH", vatId: "ATU12345678" })).status).toBe(400);
    const noCompany = await post("/api/v1/billing/checkout", { plan: "pro", acceptedTerms: true, vatId: "ATU12345678" });
    expect(noCompany.status).toBe(400);
    expect((await noCompany.json()).error.code).toBe("company_name_required");
    const badVat = await post("/api/v1/billing/checkout", { plan: "starter", acceptedTerms: true, companyName: "ACME GmbH", vatId: "12345" });
    expect(badVat.status).toBe(400);
    expect((await badVat.json()).error.code).toBe("vat_id_required");
  });

  it("creates a Checkout session with tax ID collection, required billing address and metadata", async () => {
    const m = stripeMock();
    const { post } = setup({ stripeSecretKey: "sk_test_mock", fetchImpl: m.fetchImpl });
    const r = await post("/api/v1/billing/checkout", { plan: "business", acceptedTerms: true, companyName: "ACME GmbH", vatId: "atu 12345678", email: "b@example.com" });
    expect(r.status).toBe(200);
    const body = m.calls.find((c) => c.includes("mode=subscription"))!;
    expect(body).toContain("tax_id_collection[enabled]=true");
    expect(body).toContain("billing_address_collection=required");
    expect(body).toContain("metadata[company_name]=ACME GmbH");
    expect(body).toContain("metadata[vat_id]=ATU12345678");
    expect(body).toContain("metadata[terms_version]=2.1");
  });
});

describe("retention: approvals deleted 12 months after expiry", () => {
  it("computes the cutoff and deletes only records expired more than 12 months ago (memory)", async () => {
    const now = new Date("2026-12-26T12:00:00Z");
    expect(approvalRetentionCutoff(now).toISOString()).toBe("2025-12-26T12:00:00.000Z");
    const store = new InMemoryKeyStore();
    const approvals = new InMemoryApprovalStore();
    await approvals.create(approval("apr_old", "k1", "2025-12-01T00:00:00Z"));
    await approvals.create(approval("apr_recent", "k1", "2026-06-01T00:00:00Z"));
    await approvals.create(approval("apr_future", "k1", "2027-01-01T00:00:00Z"));
    const res = await runRetentionCleanup({ store, approvals }, now);
    expect(res.approvalsDeleted).toBe(1);
    expect(await approvals.getById("apr_old")).toBeNull();
    expect(await approvals.getById("apr_recent")).not.toBeNull();
    expect(await approvals.getById("apr_future")).not.toBeNull();
  });
});

describe("account export and deletion", () => {
  it("exports JSON and CSV without key hashes or approval tokens, and requires auth", async () => {
    const { store, approvals, call } = setup();
    expect((await call("/api/v1/account/export")).status).toBe(401);
    const { record } = await issueApiKey(store, { plan: "starter", plaintext: "euai_test_export", email: "c@example.com", companyName: "Export GmbH", vatId: "DE123456789" });
    await store.incrementUsage(record.id, "2026-12");
    await approvals.create(approval("apr_exp1", record.id, "2026-12-30T00:00:00Z"));
    const auth = { authorization: "Bearer euai_test_export" };
    const j = await call("/api/v1/account/export", { headers: auth });
    expect(j.status).toBe(200);
    const text = await j.text();
    const data = JSON.parse(text);
    expect(data.apiKeys[0].companyName).toBe("Export GmbH");
    expect(data.usage).toEqual([{ keyId: record.id, period: "2026-12", count: 1 }]);
    expect(data.approvals[0].id).toBe("apr_exp1");
    expect(text).not.toContain(record.keyHash);
    expect(text).not.toContain("tok_apr_exp1");
    const c = await call("/api/v1/account/export?format=csv", { headers: auth });
    expect(c.status).toBe(200);
    expect(c.headers.get("content-type")).toContain("text/csv");
    const csv = await c.text();
    expect(csv.split("\r\n")[0]).toBe("record_type,id,field,value");
    expect(csv).toContain("Export GmbH");
    expect(csv).toContain("apr_exp1");
    expect((await call("/api/v1/account/export?format=xml", { headers: auth })).status).toBe(400);
  });

  it("deletes the account, its keys, usage and approvals; works without Stripe subscription; revoked keys can still export", async () => {
    const { store, approvals, call } = setup();
    const { record } = await issueApiKey(store, { plan: "free", plaintext: "euai_test_del", email: "d@example.com" });
    await store.incrementUsage(record.id, "2026-12");
    await approvals.create(approval("apr_del1", record.id, "2026-12-30T00:00:00Z"));
    const other = await issueApiKey(store, { plan: "free", plaintext: "euai_test_other", email: "other@example.com" });
    await approvals.create(approval("apr_other", other.record.id, "2026-12-30T00:00:00Z"));
    expect((await call("/api/v1/account", { method: "DELETE" })).status).toBe(401);
    const d = await call("/api/v1/account", { method: "DELETE", headers: { authorization: "Bearer euai_test_del" } });
    expect(d.status).toBe(200);
    const body = await d.json();
    expect(body.deleted).toBe(true);
    expect(body.approvalsDeleted).toBe(1);
    expect(body.stripeSubscriptions).toEqual({});
    expect(await store.getById(record.id)).toBeNull();
    expect(await store.getUsage(record.id, "2026-12")).toBe(0);
    expect(await approvals.getById("apr_del1")).toBeNull();
    expect(await approvals.getById("apr_other")).not.toBeNull();
    expect((await call("/api/v1/account/export", { headers: { authorization: "Bearer euai_test_del" } })).status).toBe(401);
  });

  it("cancels an active Stripe subscription on deletion and tolerates missing subscriptions", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push(init.method + " " + url);
      if (init.method === "GET") return Response.json({ id: "sub_live1", status: "active" });
      return Response.json({ id: "sub_live1", status: "canceled" });
    }) as unknown as typeof fetch;
    const { store, call } = setup({ stripeSecretKey: "sk_test_mock", fetchImpl });
    await issueApiKey(store, { plan: "pro", plaintext: "euai_test_paid", email: "p@example.com", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_live1" });
    const d = await call("/api/v1/account", { method: "DELETE", headers: { authorization: "Bearer euai_test_paid" } });
    expect(d.status).toBe(200);
    expect((await d.json()).stripeSubscriptions.sub_live1).toBe("canceled");
    expect(calls).toContain("DELETE https://api.stripe.com/v1/subscriptions/sub_live1");
  });

  it("documents export and deletion in OpenAPI", async () => {
    const { call } = setup();
    const spec = await (await call("/api/v1/openapi.json")).json();
    expect(spec.paths["/api/v1/account/export"].get).toBeTruthy();
    expect(spec.paths["/api/v1/account"].delete).toBeTruthy();
    expect(spec.paths["/api/v1/keys/free"].post.requestBody.content["application/json"].schema.required).toContain("acceptedTerms");
  });
});

describe("Postgres: legal columns, retention and deletion", () => {
  it("upgrades schema idempotently and applies retention/deletion in SQL", async () => {
    const ndb = new NetlifyDB();
    const url = await ndb.start();
    const pool = new pg.Pool({ connectionString: url });
    try {
      await pool.query(readFileSync("netlify/database/migrations/20261224190000_init_stores/migration.sql", "utf8"));
      const db: SqlRunner = { async query<T>(text: string, params?: unknown[]) { return (await pool.query(text, params)).rows as T[]; } };
      await ensureLegalSchema(db);
      await pool.query(readFileSync("netlify/database/migrations/20261226190000_legal_v21/migration.sql", "utf8"));
      const keys = new PostgresKeyStore(db);
      const approvals = new PostgresApprovalStore(db);
      const { record } = await issueApiKey(keys, { plan: "pro", plaintext: "euai_test_pg", email: "pg@example.com", companyName: "PG GmbH", vatId: "ATU69317946", termsAcceptedAt: "2026-12-26T10:00:00.000Z", termsVersion: "2.1", dpaVersion: "1.1" });
      const loaded = (await keys.getById(record.id))!;
      expect(loaded.companyName).toBe("PG GmbH");
      expect(loaded.termsVersion).toBe("2.1");
      expect(loaded.termsAcceptedAt).toBe("2026-12-26T10:00:00.000Z");
      // webhook-style update without legal fields keeps them
      await keys.save({ ...loaded, companyName: undefined, termsVersion: undefined, status: "suspended" });
      expect((await keys.getById(record.id))!.companyName).toBe("PG GmbH");

      await approvals.create(approval("apr_pg_old", record.id, "2025-01-01T00:00:00Z"));
      await approvals.create(approval("apr_pg_new", record.id, "2026-12-01T00:00:00Z"));
      const res = await runRetentionCleanup({ store: keys, approvals }, new Date("2026-12-26T12:00:00Z"));
      expect(res.approvalsDeleted).toBe(1);
      expect(await approvals.getById("apr_pg_old")).toBeNull();

      await keys.incrementUsage(record.id, "2026-12");
      expect(await keys.listUsage(record.id)).toEqual([{ keyId: record.id, period: "2026-12", count: 1 }]);
      expect(await approvals.deleteByOwner(record.id)).toBe(1);
      await keys.deleteKey(record.id);
      expect(await keys.getById(record.id)).toBeNull();
      expect(await keys.listUsage(record.id)).toEqual([]);
    } finally {
      await pool.end();
      await ndb.stop?.();
    }
  }, 120_000);
});

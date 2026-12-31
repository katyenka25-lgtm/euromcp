import { describe, expect, it } from "vitest";
import { KEYS, makeApp, rest, mcp, stripeRequest } from "./helpers.js";
import { PLANS } from "../src/auth/plans.js";
import { hashApiKey } from "../src/auth/store.js";
import { verifyStripeSignature, signStripePayload, handleStripeEvent } from "../src/billing/stripeWebhook.js";

describe("API key auth & quota", () => {
  it("plan limits match pricing", () => {
    expect(PLANS.free.monthlyCallLimit).toBe(100);
    expect(PLANS.starter.monthlyCallLimit).toBe(2500);
    expect(PLANS.pro.monthlyCallLimit).toBe(15000);
    expect(PLANS.business.monthlyCallLimit).toBe(60000);
  });

  it("stores only hashes of keys", async () => {
    const { store } = await makeApp();
    const all = store.listAll();
    expect(all.length).toBe(4);
    expect(all[0]!.keyHash).toBe(hashApiKey(KEYS[all[0]!.plan]));
    expect(JSON.stringify(all)).not.toContain(KEYS.free);
  });

  it("rejects missing and invalid keys", async () => {
    const { call } = await makeApp();
    const a = await rest(call, "/api/v1/vat-iban/validate-iban", { iban: "AT611904300234573201" });
    expect(a.status).toBe(401);
    expect((await a.json()).error.code).toBe("missing_api_key");
    const b = await rest(call, "/api/v1/vat-iban/validate-iban", { iban: "AT611904300234573201" }, "euai_wrong");
    expect(b.status).toBe(401);
    expect((await b.json()).error.code).toBe("invalid_api_key");
  });

  it("accepts X-Api-Key header too", async () => {
    const { call } = await makeApp();
    const r = await call("/api/v1/account/usage", { headers: { "x-api-key": KEYS.pro } });
    expect(r.status).toBe(200);
    expect((await r.json()).plan).toBe("pro");
  });

  it("enforces free plan monthly quota (100) with 429 and quota headers", async () => {
    const { call } = await makeApp();
    let last: Response | undefined;
    for (let i = 0; i < 100; i++) {
      last = await rest(call, "/api/v1/deadlines/is-business-day", { date: "2026-12-23", country: "AT" }, KEYS.free);
      expect(last.status).toBe(200);
    }
    expect(last!.headers.get("x-ratelimit-remaining")).toBe("0");
    expect(last!.headers.get("x-ratelimit-limit")).toBe("100");
    const over = await rest(call, "/api/v1/deadlines/is-business-day", { date: "2026-12-23", country: "AT" }, KEYS.free);
    expect(over.status).toBe(429);
    expect((await over.json()).error.code).toBe("quota_exceeded");
    // quota is shared across REST and MCP for the same key
    const m = await mcp(call, "tools/call", { name: "validate_iban", arguments: { iban: "AT611904300234573201" } }, KEYS.free);
    expect(m.status).toBe(429);
    // other keys unaffected
    const other = await rest(call, "/api/v1/deadlines/is-business-day", { date: "2026-12-23", country: "AT" }, KEYS.starter);
    expect(other.status).toBe(200);
    expect(other.headers.get("x-ratelimit-remaining")).toBe("2499");
  });

  it("blocks suspended and revoked keys", async () => {
    const { call, store, ids } = await makeApp();
    const rec = (await store.getById(ids.pro!))!;
    await store.save({ ...rec, status: "suspended" });
    const s = await rest(call, "/api/v1/vat-iban/validate-iban", { iban: "AT611904300234573201" }, KEYS.pro);
    expect(s.status).toBe(403);
    expect((await s.json()).error.code).toBe("api_key_suspended");
    await store.save({ ...rec, status: "revoked" });
    const rv = await mcp(call, "tools/list", {}, KEYS.pro);
    expect(rv.status).toBe(403);
  });
});

describe("Stripe webhook scaffold", () => {
  it("verifies signatures and rejects tampering / expiry", () => {
    const payload = '{"id":"evt_1"}';
    const sig = signStripePayload(payload, "whsec_x", 1000);
    expect(verifyStripeSignature(payload, sig, "whsec_x", 300, 1100)).toBe(true);
    expect(verifyStripeSignature(payload + " ", sig, "whsec_x", 300, 1100)).toBe(false);
    expect(verifyStripeSignature(payload, sig, "whsec_y", 300, 1100)).toBe(false);
    expect(verifyStripeSignature(payload, sig, "whsec_x", 300, 5000)).toBe(false);
    expect(verifyStripeSignature(payload, null, "whsec_x")).toBe(false);
  });

  it("provisions, upgrades, suspends and revokes keys from subscription events", async () => {
    const { call, store } = await makeApp([]);
    const checkout = { id: "evt_checkout_1", type: "checkout.session.completed", data: { object: { mode: "subscription", success_url: "https://euromcp.com/?checkout=success&session_id={CHECKOUT_SESSION_ID}", customer: "cus_1", subscription: "sub_1", customer_details: { email: "kunde@example.com" }, metadata: { plan: "starter" } } } };
    const r1 = await call("/api/v1/billing/stripe-webhook", stripeRequest(checkout));
    expect(r1.status).toBe(200);
    const b1 = await r1.json();
    expect(b1.action).toBe("provisioned");
    expect(b1.apiKey).toBeUndefined(); // plaintext never echoed
    let keys = await store.findByStripeCustomer("cus_1");
    expect(keys.length).toBe(1);
    expect(keys[0]!.plan).toBe("starter");
    expect(keys[0]!.email).toBe("kunde@example.com");

    // duplicate event is idempotent
    const dup = await (await call("/api/v1/billing/stripe-webhook", stripeRequest(checkout))).json();
    expect(dup.action).toBe("duplicate");

    const upgrade = { id: "evt_upd_1", type: "customer.subscription.updated", data: { object: { id: "sub_1", customer: "cus_1", status: "active", metadata: { plan: "pro" } } } };
    expect((await (await call("/api/v1/billing/stripe-webhook", stripeRequest(upgrade))).json()).action).toBe("updated");
    keys = await store.findByStripeCustomer("cus_1");
    expect(keys[0]!.plan).toBe("pro");

    const pastDue = { id: "evt_upd_2", type: "customer.subscription.updated", data: { object: { id: "sub_1", customer: "cus_1", status: "past_due" } } };
    expect((await (await call("/api/v1/billing/stripe-webhook", stripeRequest(pastDue))).json()).action).toBe("suspended");
    expect((await store.findByStripeCustomer("cus_1"))[0]!.status).toBe("suspended");

    const del = { id: "evt_del_1", type: "customer.subscription.deleted", data: { object: { id: "sub_1", customer: "cus_1" } } };
    expect((await (await call("/api/v1/billing/stripe-webhook", stripeRequest(del))).json()).action).toBe("revoked");
    expect((await store.findByStripeCustomer("cus_1"))[0]!.status).toBe("revoked");
  });

  it("returns the plaintext key once internally on provisioning", async () => {
    const { store } = await makeApp([]);
    const res = await handleStripeEvent({ id: "evt_x", type: "checkout.session.completed", data: { object: { mode: "subscription", success_url: "https://euromcp.com/?checkout=success&session_id={CHECKOUT_SESSION_ID}", customer: "cus_9", subscription: "sub_9", metadata: { plan: "business" } } } }, store);
    expect(res.apiKey).toMatch(/^euai_live_/);
    expect(res.plan).toBe("business");
  });

  it("rejects invalid webhook signatures", async () => {
    const { call } = await makeApp([]);
    const payload = JSON.stringify({ id: "evt_bad", type: "checkout.session.completed", data: { object: {} } });
    const r = await call("/api/v1/billing/stripe-webhook", { method: "POST", headers: { "stripe-signature": signStripePayload(payload, "wrong_secret") }, body: payload });
    expect(r.status).toBe(400);
  });
});

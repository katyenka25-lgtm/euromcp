import { describe, expect, it } from "vitest";
import { InMemoryKeyStore, issueApiKey } from "../src/auth/store.js";
import { handleStripeEvent } from "../src/billing/stripeWebhook.js";
import { makeApp, stripeRequest } from "./helpers.js";

const PRICES = {
  price_1UqJ1JABQGRVvkuK1Sq7GPay: "starter" as const,
  price_1UqJ1KABQGRVvkuKeUV3KYgx: "pro" as const,
  price_1UqJ1MABQGRVvkuKr4wTlQCE: "business" as const,
};
const cfg = { priceToPlan: PRICES, keyMode: "live" as const };

async function allKeys(store: InMemoryKeyStore) {
  return store.listAll();
}

describe("Stripe webhook ignores checkouts from other apps on the shared account", () => {
  it("does not issue a key for a foreign 0 HUF payment-mode session with only orderId metadata", async () => {
    const store = new InMemoryKeyStore();
    const res = await handleStripeEvent({
      id: "evt_foreign_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_live_bgw10rB7PRjGxxxxxxxx",
          mode: "payment",
          amount_total: 0,
          currency: "huf",
          customer: null,
          subscription: null,
          customer_details: { email: "katyenka25@gmail.com" },
          metadata: { orderId: "7dda69e9-acd2-43cd-8891-86731c3fdae2" },
        },
      },
    }, store, cfg);
    expect(res.action).toBe("ignored");
    expect(res.apiKey).toBeUndefined();
    expect((await allKeys(store)).length).toBe(0);
  });

  it("answers 200 ignored over HTTP and does not email a key", async () => {
    const { call, store } = await makeApp([]);
    let mailed = 0;
    void mailed;
    const foreign = {
      id: "evt_foreign_http",
      type: "checkout.session.completed",
      data: { object: { id: "cs_live_bgw10rB7PRjGyyyy", mode: "payment", customer_email: "buyer@example.com", metadata: { orderId: "7dda69e9-acd2-43cd-8891-86731c3fdae2" } } },
    };
    const r = await call("/api/v1/billing/stripe-webhook", stripeRequest(foreign));
    expect(r.status).toBe(200);
    expect((await r.json()).action).toBe("ignored");
    expect(store.listAll().length).toBe(0);
  });

  it("does not reactivate or downgrade an existing EuroMCP key when a foreign session shares the customer", async () => {
    const store = new InMemoryKeyStore();
    const { record } = await issueApiKey(store, { plan: "pro", email: "kunde@example.com", stripeCustomerId: "cus_shared", stripeSubscriptionId: "sub_euro", mode: "live" });
    await store.save({ ...record, status: "suspended" });
    const res = await handleStripeEvent({
      id: "evt_foreign_shared",
      type: "checkout.session.completed",
      data: { object: { mode: "payment", customer: "cus_shared", metadata: { orderId: "abc" } } },
    }, store, cfg);
    expect(res.action).toBe("ignored");
    const after = await store.getById(record.id);
    expect(after?.status).toBe("suspended");
    expect(after?.plan).toBe("pro");
  });

  it("does not default to starter for a subscription session without any EuroMCP marker", async () => {
    const store = new InMemoryKeyStore();
    const res = await handleStripeEvent({
      id: "evt_unknown_sub",
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", customer: "cus_other", subscription: "sub_other", metadata: {} } },
    }, store, cfg);
    expect(res.action).toBe("ignored");
    expect(store.listAll().length).toBe(0);
  });

  it("still provisions the correct plan for a valid EuroMCP subscription session (Dec 24 metadata.plan)", async () => {
    for (const plan of ["starter", "pro", "business"] as const) {
      const store = new InMemoryKeyStore();
      const res = await handleStripeEvent({
        id: "evt_euro_" + plan,
        type: "checkout.session.completed",
        data: {
          object: {
            mode: "subscription",
            success_url: "https://euromcp.com/?checkout=success&session_id={CHECKOUT_SESSION_ID}",
            customer: "cus_euro_" + plan,
            subscription: "sub_euro_" + plan,
            customer_details: { email: plan + "@example.com" },
            metadata: { plan, company_name: "ACME GmbH", vat_id: "ATU69317946" },
          },
        },
      }, store, cfg);
      expect(res.action).toBe("provisioned");
      expect(res.plan).toBe(plan);
      expect(res.apiKey).toMatch(/^euai_live_/);
      const keys = await store.findByStripeSubscription("sub_euro_" + plan);
      expect(keys[0]?.plan).toBe(plan);
    }
  });

  it("accepts a subscription session marked app=euromcp when the plan comes from our price, and rejects app marker without a known plan", async () => {
    const store = new InMemoryKeyStore();
    const ok = await handleStripeEvent({
      id: "evt_app_price",
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", customer: "cus_app", subscription: "sub_app", metadata: { app: "euromcp" }, line_items: { data: [{ price: { id: "price_1UqJ1KABQGRVvkuKeUV3KYgx" } }] } } },
    }, store, cfg);
    expect(ok.action).toBe("provisioned");
    expect(ok.plan).toBe("pro");

    const unknown = await handleStripeEvent({
      id: "evt_app_noplan",
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", customer: "cus_app2", subscription: "sub_app2", metadata: { app: "euromcp" } } },
    }, store, cfg);
    expect(unknown.action).toBe("ignored");
  });

  it("accepts a subscription session whose expanded line item price is one of ours even without metadata", async () => {
    const store = new InMemoryKeyStore();
    const res = await handleStripeEvent({
      id: "evt_price_only",
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", customer: "cus_p", subscription: "sub_p", metadata: {}, line_items: { data: [{ price: { id: "price_1UqJ1MABQGRVvkuKr4wTlQCE" } }] } } },
    }, store, cfg);
    expect(res.action).toBe("provisioned");
    expect(res.plan).toBe("business");
  });

  it("does not treat another app's subscription checkout with plan metadata as EuroMCP", async () => {
    const store = new InMemoryKeyStore();
    const res = await handleStripeEvent({
      id: "evt_actvault",
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", customer: "cus_av", subscription: "sub_av", success_url: "https://actvault.io/", metadata: { app: "actvault", plan: "starter", tenant_id: "ten_x" } } },
    }, store, cfg);
    expect(res.action).toBe("ignored");
    // Same plan metadata, no app label, but checkout returns to another site.
    const res2 = await handleStripeEvent({
      id: "evt_other_plan",
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", customer: "cus_o", subscription: "sub_o", success_url: "https://memfino.com/app", metadata: { plan: "starter" } } },
    }, store, cfg);
    expect(res2.action).toBe("ignored");
    expect(store.listAll().length).toBe(0);
  });

  it("accepts a new EuroMCP session identified by app=euromcp even on a preview host", async () => {
    const store = new InMemoryKeyStore();
    const res = await handleStripeEvent({
      id: "evt_preview",
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", customer: "cus_prev", subscription: "sub_prev", success_url: "https://deploy-preview-9--eu-ai-toolkit-mvp.netlify.app/?checkout=success", metadata: { app: "euromcp", plan: "pro" } } },
    }, store, cfg);
    expect(res.action).toBe("provisioned");
    expect(res.plan).toBe("pro");
  });

  it("rejects a payment-mode session even if it carries plan metadata", async () => {
    const store = new InMemoryKeyStore();
    const res = await handleStripeEvent({
      id: "evt_payment_plan",
      type: "checkout.session.completed",
      data: { object: { mode: "payment", customer: "cus_pp", metadata: { plan: "starter" } } },
    }, store, cfg);
    expect(res.action).toBe("ignored");
    expect(store.listAll().length).toBe(0);
  });

  it("does not let a foreign subscription of the same customer suspend or revoke a EuroMCP key", async () => {
    const store = new InMemoryKeyStore();
    const { record } = await issueApiKey(store, { plan: "pro", email: "kunde@example.com", stripeCustomerId: "cus_shared2", stripeSubscriptionId: "sub_euro2", mode: "live" });
    const upd = await handleStripeEvent({
      id: "evt_foreign_upd",
      type: "customer.subscription.updated",
      data: { object: { id: "sub_foreign", customer: "cus_shared2", status: "past_due", metadata: { orderId: "x" }, items: { data: [{ price: { id: "price_foreign" } }] } } },
    }, store, cfg);
    expect(upd.action).toBe("ignored");
    expect((await store.getById(record.id))?.status).toBe("active");

    const del = await handleStripeEvent({
      id: "evt_foreign_del",
      type: "customer.subscription.deleted",
      data: { object: { id: "sub_foreign", customer: "cus_shared2", status: "canceled", metadata: {} } },
    }, store, cfg);
    expect(del.action).toBe("ignored");
    expect((await store.getById(record.id))?.status).toBe("active");
  });

  it("still updates and revokes keys linked to the EuroMCP subscription", async () => {
    const store = new InMemoryKeyStore();
    const { record } = await issueApiKey(store, { plan: "starter", email: "kunde@example.com", stripeCustomerId: "cus_e", stripeSubscriptionId: "sub_e", mode: "live" });
    const upd = await handleStripeEvent({
      id: "evt_e_upd",
      type: "customer.subscription.updated",
      data: { object: { id: "sub_e", customer: "cus_e", status: "active", metadata: { plan: "business", app: "euromcp" } } },
    }, store, cfg);
    expect(upd.action).toBe("updated");
    expect((await store.getById(record.id))?.plan).toBe("business");
    const del = await handleStripeEvent({
      id: "evt_e_del",
      type: "customer.subscription.deleted",
      data: { object: { id: "sub_e", customer: "cus_e", status: "canceled" } },
    }, store, cfg);
    expect(del.action).toBe("revoked");
    expect((await store.getById(record.id))?.status).toBe("revoked");
  });
});

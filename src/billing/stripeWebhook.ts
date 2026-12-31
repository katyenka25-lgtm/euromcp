import { createHmac, timingSafeEqual } from "node:crypto";
import { isPlan, type Plan } from "../auth/plans.js";
import { issueApiKey, type ApiKeyRecord, type KeyStore } from "../auth/store.js";

/**
 * Stripe webhook scaffold (Phase 1: no Stripe API calls; events are verified locally
 * with the webhook signing secret and mapped to API key lifecycle actions).
 *
 * Signature scheme: header "Stripe-Signature: t=<unix>,v1=<hex hmac sha256 of '<t>.<payload>'>"
 */
export function verifyStripeSignature(payload: string, header: string | null, secret: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = parts.find((p) => p[0] === "t")?.[1];
  const sigs = parts.filter((p) => p[0] === "v1").map((p) => p[1]!);
  if (!t || !sigs.length || !/^\d+$/.test(t)) return false;
  if (Math.abs(nowSec - Number(t)) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(t + "." + payload, "utf8").digest("hex");
  const expBuf = Buffer.from(expected, "hex");
  return sigs.some((s) => {
    if (!/^[0-9a-f]+$/i.test(s) || s.length !== expected.length) return false;
    return timingSafeEqual(Buffer.from(s, "hex"), expBuf);
  });
}

export function signStripePayload(payload: string, secret: string, t = Math.floor(Date.now() / 1000)): string {
  const v1 = createHmac("sha256", secret).update(t + "." + payload, "utf8").digest("hex");
  return "t=" + t + ",v1=" + v1;
}

export interface StripeEvent {
  id: string;
  type: string;
  data: { object: Record<string, any> };
}

export interface BillingAction {
  action: "provisioned" | "updated" | "suspended" | "revoked" | "ignored" | "duplicate";
  keyId?: string;
  plan?: Plan;
  /** Plaintext key, returned ONCE when provisioned. Phase 2: deliver by email (Resend), never log. */
  apiKey?: string;
  detail?: string;
}

export interface WebhookConfig {
  /** Map Stripe price IDs to plans (from env in Phase 2). */
  priceToPlan?: Record<string, Plan>;
  keyMode?: "live" | "test";
}

const PAID_PLANS = new Set(["starter", "pro", "business"]);
function isPaidPlan(x: unknown): x is Plan {
  return typeof x === "string" && PAID_PLANS.has(x);
}

/** Price IDs carried by a subscription (items) or by expanded checkout line items. */
function priceIdsOf(obj: Record<string, any>): string[] {
  const ids: string[] = [];
  for (const list of [obj.items?.data, obj.line_items?.data, obj.lines?.data]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const id = typeof item?.price === "string" ? item.price : item?.price?.id;
      if (typeof id === "string") ids.push(id);
    }
  }
  return ids;
}

function planFromPrice(obj: Record<string, any>, cfg: WebhookConfig): Plan | undefined {
  for (const id of priceIdsOf(obj)) {
    const plan = cfg.priceToPlan?.[id];
    if (plan) return plan;
  }
  return undefined;
}

function planFromObject(obj: Record<string, any>, cfg: WebhookConfig): Plan | undefined {
  const metaPlan = obj.metadata?.plan;
  if (isPaidPlan(metaPlan)) return metaPlan;
  return planFromPrice(obj, cfg);
}

/**
 * The Stripe account is shared with Katalin's other apps, and this webhook receives
 * every checkout.session.completed of the account. A session is EuroMCP only if it is
 * a subscription checkout AND carries a marker set by our own checkout
 * (metadata.plan, metadata.app = "euromcp") or one of our configured prices.
 * Returns the plan to provision, or undefined when the session is not ours / the plan is unknown.
 */
/** Hosts that serve EuroMCP checkout (success_url / cancel_url are set by our checkout from the request origin). */
const EUROMCP_HOSTS = new Set([
  "euromcp.com", "www.euromcp.com",
  "euromcp.dev", "www.euromcp.dev",
  "euromcp.eu", "www.euromcp.eu",
  "eu-ai-toolkit-mvp.netlify.app",
]);

function checkoutUrlIsEuroMcp(obj: Record<string, any>): boolean {
  for (const u of [obj.success_url, obj.cancel_url]) {
    if (typeof u !== "string") continue;
    try {
      if (EUROMCP_HOSTS.has(new URL(u).hostname.toLowerCase())) return true;
    } catch { /* ignore malformed URLs */ }
  }
  return false;
}

/** Another app on the shared Stripe account labels its own sessions (e.g. app: "actvault", which also sets plan: "starter"). */
function markedAsOtherApp(meta: Record<string, any>): boolean {
  return typeof meta.app === "string" && meta.app !== "" && meta.app !== "euromcp";
}

function euroMcpCheckoutPlan(obj: Record<string, any>, cfg: WebhookConfig): Plan | undefined {
  if (obj.mode !== "subscription") return undefined;
  const meta = obj.metadata ?? {};
  if (markedAsOtherApp(meta)) return undefined;
  const pricePlan = planFromPrice(obj, cfg);
  // metadata.plan alone is not enough: other apps on this account use the same plan names.
  const identified = meta.app === "euromcp" || checkoutUrlIsEuroMcp(obj) || !!pricePlan;
  if (!identified) return undefined;
  if (isPaidPlan(meta.plan)) return meta.plan;
  return pricePlan;
}

/** A subscription object is recognisably EuroMCP when it carries our metadata or one of our prices. */
function subscriptionIsEuroMcp(obj: Record<string, any>, cfg: WebhookConfig): boolean {
  const meta = obj.metadata ?? {};
  if (markedAsOtherApp(meta)) return false;
  const prices = priceIdsOf(obj);
  if (prices.length) return !!planFromPrice(obj, cfg) || meta.app === "euromcp";
  return meta.app === "euromcp" || isPaidPlan(meta.plan);
}

/**
 * Keys affected by a subscription event. Keys linked to this exact subscription id are ours.
 * Falling back to the Stripe customer is only allowed when the subscription itself is
 * recognisably EuroMCP, and never touches keys bound to a different subscription, so a
 * foreign subscription of a shared customer cannot change EuroMCP keys.
 */
async function keysForSubscriptionEvent(store: KeyStore, obj: Record<string, any>, cfg: WebhookConfig): Promise<ApiKeyRecord[]> {
  const subId = str(obj.id);
  const customerId = str(obj.customer);
  const bySub = subId ? await store.findByStripeSubscription(subId) : [];
  if (bySub.length) return bySub;
  if (!customerId || !subscriptionIsEuroMcp(obj, cfg)) return [];
  const byCustomer = await store.findByStripeCustomer(customerId);
  return byCustomer.filter((r) => !r.stripeSubscriptionId || r.stripeSubscriptionId === subId);
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : v && typeof v === "object" && typeof (v as any).id === "string" ? (v as any).id : undefined);

async function setStatus(store: KeyStore, records: ApiKeyRecord[], status: ApiKeyRecord["status"], plan?: Plan): Promise<ApiKeyRecord | undefined> {
  let last: ApiKeyRecord | undefined;
  for (const r of records) {
    const updated = { ...r, status, plan: plan ?? r.plan, updatedAt: new Date().toISOString() };
    await store.save(updated);
    last = updated;
  }
  return last;
}

export async function handleStripeEvent(event: StripeEvent, store: KeyStore, cfg: WebhookConfig = {}): Promise<BillingAction> {
  if (!event?.id || !event?.type) return { action: "ignored", detail: "Malformed event" };
  const fresh = await store.markEventProcessed(event.id);
  if (!fresh) return { action: "duplicate", detail: "Event already processed" };
  const obj = event.data?.object ?? {};

  switch (event.type) {
    case "checkout.session.completed": {
      const plan = euroMcpCheckoutPlan(obj, cfg);
      if (!plan) return { action: "ignored", detail: "Not a EuroMCP checkout session" };
      const customerId = str(obj.customer);
      const subscriptionId = str(obj.subscription);
      const email: string | undefined = obj.customer_details?.email ?? obj.customer_email ?? undefined;
      // Existing customer re-subscribing: reactivate instead of issuing duplicates.
      const existing = customerId ? await store.findByStripeCustomer(customerId) : [];
      const reusable = existing.find((r) => r.status !== "revoked");
      if (reusable) {
        const meta = obj.metadata ?? {};
        const updated = {
          ...reusable, status: "active" as const, plan, stripeSubscriptionId: subscriptionId ?? reusable.stripeSubscriptionId, updatedAt: new Date().toISOString(),
          ...(typeof meta.company_name === "string" ? { companyName: meta.company_name } : {}),
          ...(typeof meta.vat_id === "string" ? { vatId: meta.vat_id } : {}),
          ...(typeof meta.terms_accepted_at === "string" ? { termsAcceptedAt: meta.terms_accepted_at, termsVersion: meta.terms_version ?? reusable.termsVersion, dpaVersion: meta.dpa_version ?? reusable.dpaVersion } : {}),
        };
        await store.save(updated);
        return { action: "updated", keyId: updated.id, plan, detail: "Existing key reactivated" };
      }
      const meta = obj.metadata ?? {};
      const { record, plaintext } = await issueApiKey(store, {
        plan, email, stripeCustomerId: customerId, stripeSubscriptionId: subscriptionId, mode: cfg.keyMode ?? "live",
        companyName: typeof meta.company_name === "string" ? meta.company_name : undefined,
        vatId: typeof meta.vat_id === "string" ? meta.vat_id : (obj.customer_details?.tax_ids?.[0]?.value ?? undefined),
        termsAcceptedAt: typeof meta.terms_accepted_at === "string" ? meta.terms_accepted_at : undefined,
        termsVersion: typeof meta.terms_version === "string" ? meta.terms_version : undefined,
        dpaVersion: typeof meta.dpa_version === "string" ? meta.dpa_version : undefined,
      });
      return { action: "provisioned", keyId: record.id, plan, apiKey: plaintext };
    }
    case "customer.subscription.updated": {
      const records = await keysForSubscriptionEvent(store, obj, cfg);
      if (!records.length) return { action: "ignored", detail: "No API key for subscription" };
      const plan = planFromObject(obj, cfg);
      const status: string = obj.status ?? "active";
      if (["active", "trialing"].includes(status)) {
        const r = await setStatus(store, records.filter((x) => x.status !== "revoked"), "active", plan);
        return { action: "updated", keyId: r?.id, plan: r?.plan };
      }
      if (["past_due", "unpaid", "paused", "incomplete"].includes(status)) {
        const r = await setStatus(store, records.filter((x) => x.status !== "revoked"), "suspended", plan);
        return { action: "suspended", keyId: r?.id, plan: r?.plan, detail: "Subscription status " + status };
      }
      if (["canceled", "incomplete_expired"].includes(status)) {
        const r = await setStatus(store, records, "revoked");
        return { action: "revoked", keyId: r?.id, detail: "Subscription status " + status };
      }
      return { action: "ignored", detail: "Unhandled subscription status " + status };
    }
    case "customer.subscription.deleted": {
      const records = await keysForSubscriptionEvent(store, obj, cfg);
      if (!records.length) return { action: "ignored", detail: "No API key for subscription" };
      const r = await setStatus(store, records, "revoked");
      return { action: "revoked", keyId: r?.id };
    }
    default:
      return { action: "ignored", detail: "Unhandled event type " + event.type };
  }
}

export interface WebhookDeps {
  store: KeyStore;
  webhookSecret?: string;
  config?: WebhookConfig;
  /** Called once with the plaintext key after provisioning (e.g. email delivery). */
  onProvisioned?: (apiKey: string, info: { email?: string; plan?: string }) => Promise<void>;
}

/** HTTP handler for POST /api/v1/billing/stripe-webhook */
export async function stripeWebhookHandler(req: Request, deps: WebhookDeps): Promise<Response> {
  if (req.method !== "POST") return Response.json({ error: { code: "method_not_allowed", message: "POST only" } }, { status: 405 });
  if (!deps.webhookSecret) {
    return Response.json({ error: { code: "webhook_not_configured", message: "STRIPE_WEBHOOK_SECRET is not configured" } }, { status: 503 });
  }
  const payload = await req.text();
  if (!verifyStripeSignature(payload, req.headers.get("stripe-signature"), deps.webhookSecret)) {
    return Response.json({ error: { code: "invalid_signature", message: "Invalid Stripe signature" } }, { status: 400 });
  }
  let event: StripeEvent;
  try {
    event = JSON.parse(payload);
  } catch {
    return Response.json({ error: { code: "invalid_json", message: "Invalid JSON" } }, { status: 400 });
  }
  const result = await handleStripeEvent(event, deps.store, deps.config);
  if (result.action === "provisioned" && result.apiKey && deps.onProvisioned) {
    const obj = event.data?.object ?? {};
    const email: string | undefined = obj.customer_details?.email ?? obj.customer_email ?? undefined;
    try { await deps.onProvisioned(result.apiKey, { email, plan: result.plan }); } catch (e) { console.error("onProvisioned failed", e); }
  }
  // The plaintext key is intentionally NOT echoed in the webhook response; Phase 2 emails it via Resend.
  const { apiKey: _omit, ...safe } = result;
  void _omit;
  return Response.json({ received: true, ...safe });
}

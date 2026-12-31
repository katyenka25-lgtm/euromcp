import { ApiError } from "../core/errors.js";
import { PLANS, isPlan, type Plan } from "../auth/plans.js";

/**
 * Minimal Stripe REST client (test mode only in Phase 2). Uses fetch + form encoding,
 * no SDK dependency. Live keys are refused defensively.
 */
export interface StripeConfig {
  secretKey?: string;
  fetchImpl?: typeof fetch;
  /** Allow sk_live_/rk_live_ keys (only when the runtime is explicitly switched to live mode). */
  allowLive?: boolean;
}

export function isTestKey(key?: string): boolean {
  return !!key && (key.startsWith("sk_test_") || key.startsWith("rk_test_"));
}

export function isLiveKey(key?: string): boolean {
  return !!key && (key.startsWith("sk_live_") || key.startsWith("rk_live_"));
}

/** Test keys are always usable; live keys only when live mode is explicitly enabled. */
export function isUsableKey(key?: string, allowLive?: boolean): boolean {
  return isTestKey(key) || (!!allowLive && isLiveKey(key));
}

function encode(params: Record<string, string | number | boolean | undefined>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    out.push(encodeURIComponent(prefix ? prefix + "[" + k + "]" : k) + "=" + encodeURIComponent(String(v)));
  }
  return out;
}

export async function stripeRequest(cfg: StripeConfig, method: "GET" | "POST" | "DELETE", path: string, params: Record<string, any> = {}): Promise<any> {
  if (!cfg.secretKey) throw new ApiError(503, "stripe_not_configured", "Stripe test mode is not configured.");
  if (!isUsableKey(cfg.secretKey, cfg.allowLive)) throw new ApiError(503, "stripe_not_test_mode", "Only Stripe test-mode keys are allowed in this environment.");
  const f = cfg.fetchImpl ?? fetch;
  let url = "https://api.stripe.com/v1" + path;
  const flat: string[] = [];
  const walk = (obj: Record<string, any>, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined || v === null) continue;
      const name = prefix ? prefix + "[" + k + "]" : k;
      if (typeof v === "object") walk(v, name);
      else flat.push(encodeURIComponent(name) + "=" + encodeURIComponent(String(v)));
    }
  };
  walk(params, "");
  const body = flat.join("&");
  if (method === "GET" && body) url += "?" + body;
  const res = await f(url, {
    method,
    headers: { authorization: "Bearer " + cfg.secretKey, "content-type": "application/x-www-form-urlencoded" },
    body: method === "POST" ? body : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message ?? "Stripe error " + res.status;
    throw new ApiError(502, "stripe_error", msg);
  }
  return data;
}

export type PaidPlan = Exclude<Plan, "free">;
export const PAID_PLANS: PaidPlan[] = ["starter", "pro", "business"];

/**
 * Find or create the test-mode product + monthly EUR price for a plan.
 * Uses lookup_key so repeated calls reuse the same price.
 */
export async function ensurePrice(cfg: StripeConfig, plan: PaidPlan): Promise<string> {
  const lookup = "euai_" + plan + "_monthly_eur";
  const found = await stripeRequest(cfg, "GET", "/prices", { "lookup_keys[0]": lookup, limit: 1, active: true });
  if (found?.data?.[0]?.id) return found.data[0].id;
  const p = PLANS[plan];
  const price = await stripeRequest(cfg, "POST", "/prices", {
    currency: "eur",
    unit_amount: p.monthlyPriceEur * 100,
    "recurring[interval]": "month",
    lookup_key: lookup,
    nickname: "EuroMCP " + p.name,
    "product_data[name]": "EuroMCP " + p.name,
    "metadata[plan]": plan,
  });
  return price.id;
}

export interface CheckoutOptions {
  plan: PaidPlan;
  origin: string;
  email?: string;
  priceId?: string;
  companyName?: string;
  vatId?: string;
  termsAcceptedAt?: string;
  /** Existing Stripe customer (then customer_update lets Checkout store name/address/VAT ID on it). */
  customerId?: string;
}

export async function createCheckoutSession(cfg: StripeConfig, opts: CheckoutOptions): Promise<{ id: string; url: string }> {
  const price = opts.priceId ?? (await ensurePrice(cfg, opts.plan));
  const params: Record<string, any> = {
    mode: "subscription",
    "line_items[0][price]": price,
    "line_items[0][quantity]": 1,
    success_url: opts.origin + "/?checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancel_url: opts.origin + "/?checkout=cancelled#pricing",
    "metadata[plan]": opts.plan,
    "metadata[app]": "euromcp",
    "subscription_data[metadata][plan]": opts.plan,
    "subscription_data[metadata][app]": "euromcp",
    allow_promotion_codes: true,
    // B2B invoicing: collect billing address and EU VAT ID on the Stripe Checkout page.
    "tax_id_collection[enabled]": true,
    billing_address_collection: "required",
  };
  if (opts.customerId) {
    params.customer = opts.customerId;
    params["customer_update[name]"] = "auto";
    params["customer_update[address]"] = "auto";
  } else {
    params.customer_email = opts.email;
  }
  if (opts.companyName) params["metadata[company_name]"] = opts.companyName;
  if (opts.vatId) params["metadata[vat_id]"] = opts.vatId;
  if (opts.termsAcceptedAt) {
    params["metadata[terms_accepted_at]"] = opts.termsAcceptedAt;
    params["metadata[terms_version]"] = "2.1";
    params["metadata[dpa_version]"] = "1.1";
  }
  const session = await stripeRequest(cfg, "POST", "/checkout/sessions", params);
  return { id: session.id, url: session.url };
}

export async function createPortalSession(cfg: StripeConfig, opts: { customerId: string; origin: string }): Promise<{ url: string }> {
  const s = await stripeRequest(cfg, "POST", "/billing_portal/sessions", { customer: opts.customerId, return_url: opts.origin + "/#pricing" });
  return { url: s.url };
}

export function parsePaidPlan(x: unknown): PaidPlan {
  if (isPlan(x) && x !== "free") return x;
  throw new ApiError(400, "invalid_plan", "plan must be one of: starter, pro, business");
}

void encode;

import { z } from "zod";
import { ApiError } from "../core/errors.js";
import { issueApiKey, type KeyStore } from "../auth/store.js";
import { PLANS } from "../auth/plans.js";
import { authenticate } from "../auth/middleware.js";
import { createCheckoutSession, createPortalSession, isLiveKey, isTestKey, isUsableKey, parsePaidPlan } from "./stripe.js";
import { sendApiKeyEmail, type EmailConfig } from "./email.js";
import { DPA_VERSION, TERMS_VERSION, parseCompanyName, parseVatId, requireAcceptance } from "./legal.js";

export interface SelfServiceDeps {
  store: KeyStore;
  stripeSecretKey?: string;
  stripePrices?: Partial<Record<"starter" | "pro" | "business", string>>;
  email?: EmailConfig;
  keyMode?: "live" | "test";
  fetchImpl?: typeof fetch;
}

/** Live keys are accepted only when keyMode === "live" (set via STRIPE_KEY_MODE=live). */
const liveAllowed = (deps: SelfServiceDeps) => deps.keyMode === "live";
const stripeReady = (deps: SelfServiceDeps) => isUsableKey(deps.stripeSecretKey, liveAllowed(deps));
const stripeCfg = (deps: SelfServiceDeps) => ({ secretKey: deps.stripeSecretKey, fetchImpl: deps.fetchImpl, allowLive: liveAllowed(deps) });

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: JSON_HEADERS });

async function readJson(req: Request): Promise<any> {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { throw new ApiError(400, "invalid_json", "Request body is not valid JSON"); }
}

const emailSchema = z.string().trim().toLowerCase().email().max(200);

function clientIp(req: Request): string {
  return req.headers.get("x-nf-client-connection-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

export const FREE_KEY_IP_DAILY_LIMIT = 10;
export const FREE_KEY_EMAIL_DAILY_LIMIT = 3;

/** POST /api/v1/keys/free  { email } -> returns a Free plan key once. Previous free keys for the email are rotated (revoked). */
export async function freeKeyHandler(req: Request, deps: SelfServiceDeps): Promise<Response> {
  if (req.method !== "POST") throw new ApiError(405, "method_not_allowed", "POST required");
  const body = await readJson(req);
  const parsed = emailSchema.safeParse(body?.email);
  if (!parsed.success) throw new ApiError(400, "invalid_email", "A valid 'email' is required.");
  const email = parsed.data;
  requireAcceptance(body);
  const day = new Date().toISOString().slice(0, 10);

  if (deps.store.incrementCounter) {
    const ipCount = await deps.store.incrementCounter("freekey-ip-" + clientIp(req) + "-" + day);
    if (ipCount > FREE_KEY_IP_DAILY_LIMIT) throw new ApiError(429, "rate_limited", "Too many free key requests from this network today. Try again tomorrow.");
    const emailCount = await deps.store.incrementCounter("freekey-email-" + email + "-" + day);
    if (emailCount > FREE_KEY_EMAIL_DAILY_LIMIT) throw new ApiError(429, "rate_limited", "Too many free key requests for this email today. Try again tomorrow.");
  }

  // Rotation: revoke previous active free keys of this email (paid keys untouched).
  const existing = await deps.store.findByEmail(email);
  let rotated = 0;
  for (const r of existing) {
    if (r.plan === "free" && r.status === "active" && !r.stripeSubscriptionId) {
      await deps.store.save({ ...r, status: "revoked", updatedAt: new Date().toISOString() });
      rotated++;
    }
  }

  const { record, plaintext } = await issueApiKey(deps.store, {
    plan: "free", email, mode: deps.keyMode ?? "test",
    termsAcceptedAt: new Date().toISOString(), termsVersion: TERMS_VERSION, dpaVersion: DPA_VERSION,
  });
  const mail = await sendApiKeyEmail(email, plaintext, "free", deps.email ?? {});
  return json({
    apiKey: plaintext,
    keyId: record.id,
    plan: "free",
    monthlyCallLimit: PLANS.free.monthlyCallLimit,
    rotatedPreviousKeys: rotated,
    emailSent: mail.sent,
    note: "Store this key securely; it is shown only once. Send it as 'Authorization: Bearer <apiKey>'.",
  }, 201);
}

/** POST /api/v1/billing/checkout { plan, email? } -> { url } Stripe Checkout (test mode) */
export async function checkoutHandler(req: Request, deps: SelfServiceDeps): Promise<Response> {
  if (req.method !== "POST") throw new ApiError(405, "method_not_allowed", "POST required");
  const body = await readJson(req);
  const plan = parsePaidPlan(body?.plan);
  let email: string | undefined;
  if (body?.email) {
    const p = emailSchema.safeParse(body.email);
    if (!p.success) throw new ApiError(400, "invalid_email", "Invalid email");
    email = p.data;
  }
  requireAcceptance(body);
  const companyName = parseCompanyName(body?.companyName);
  const vatId = parseVatId(body?.vatId);
  if (!stripeReady(deps)) {
    return json({ configured: false, error: { code: "stripe_test_setup_pending", message: "Stripe test-mode Checkout is not configured yet." } }, 503);
  }
  const origin = new URL(req.url).origin;
  // Reuse an existing Stripe customer for this email, if any, so VAT ID / address updates land on it.
  let customerId: string | undefined;
  if (email) customerId = (await deps.store.findByEmail(email)).find((r) => r.stripeCustomerId)?.stripeCustomerId;
  const s = await createCheckoutSession(stripeCfg(deps), {
    plan, origin, email, priceId: deps.stripePrices?.[plan], companyName, vatId, customerId,
    termsAcceptedAt: new Date().toISOString(),
  });
  return json({ configured: true, id: s.id, url: s.url, plan });
}

/** POST /api/v1/billing/portal  (Authorization: Bearer <api key>) -> { url } */
export async function portalHandler(req: Request, deps: SelfServiceDeps): Promise<Response> {
  if (req.method !== "POST") throw new ApiError(405, "method_not_allowed", "POST required");
  if (!stripeReady(deps)) {
    return json({ configured: false, error: { code: "stripe_test_setup_pending", message: "Stripe test mode is not configured yet." } }, 503);
  }
  const auth = await authenticate(req, deps.store);
  const rec = await deps.store.getById(auth.keyId);
  if (!rec?.stripeCustomerId) throw new ApiError(404, "no_stripe_customer", "This API key is not linked to a Stripe customer.");
  const s = await createPortalSession(stripeCfg(deps), { customerId: rec.stripeCustomerId, origin: new URL(req.url).origin });
  return json({ url: s.url });
}

/** GET /api/v1/billing/status -> public configuration status for the pricing table */
export function billingStatusHandler(deps: SelfServiceDeps): Response {
  return json({
    stripeTestMode: isTestKey(deps.stripeSecretKey),
    stripeLiveMode: liveAllowed(deps) && isLiveKey(deps.stripeSecretKey),
    checkoutEnabled: stripeReady(deps),
    stripePrices: deps.stripePrices ?? {},
    emailDelivery: !!(deps.email?.resendApiKey && deps.email?.from),
    plans: Object.values(PLANS),
  });
}

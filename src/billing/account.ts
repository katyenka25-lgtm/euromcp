import { ApiError } from "../core/errors.js";
import { authenticate } from "../auth/middleware.js";
import { extractBearer } from "../auth/middleware.js";
import { hashApiKey, type ApiKeyRecord, type KeyStore } from "../auth/store.js";
import type { ApprovalRecord, ApprovalStore } from "../modules/approvals/store.js";
import { stripeRequest, type StripeConfig } from "./stripe.js";

export interface AccountDeps {
  store: KeyStore;
  approvals?: ApprovalStore;
  stripeSecretKey?: string;
  keyMode?: "live" | "test";
  fetchImpl?: typeof fetch;
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

/**
 * Account endpoints stay available for revoked/suspended keys (e.g. after cancellation), so that
 * export and deletion rights (GDPR Art. 17/20, Data Act Art. 23 ff.) can still be exercised.
 */
async function authenticateAccount(req: Request, store: KeyStore): Promise<ApiKeyRecord> {
  const key = extractBearer(req);
  if (!key) throw new ApiError(401, "missing_api_key", "Missing API key. Send 'Authorization: Bearer <api_key>'.");
  const record = await store.getByHash(hashApiKey(key));
  if (!record) throw new ApiError(401, "invalid_api_key", "Invalid API key.");
  return record;
}

/** All keys belonging to the same customer: same e-mail (if known) plus keys of the same Stripe customer. */
async function accountKeys(store: KeyStore, rec: ApiKeyRecord): Promise<ApiKeyRecord[]> {
  const map = new Map<string, ApiKeyRecord>();
  map.set(rec.id, rec);
  if (rec.email) for (const r of await store.findByEmail(rec.email)) map.set(r.id, r);
  if (rec.stripeCustomerId) for (const r of await store.findByStripeCustomer(rec.stripeCustomerId)) map.set(r.id, r);
  return [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function keyMeta(r: ApiKeyRecord) {
  return {
    keyId: r.id,
    prefix: r.prefix,
    plan: r.plan,
    status: r.status,
    email: r.email ?? null,
    companyName: r.companyName ?? null,
    vatId: r.vatId ?? null,
    stripeCustomerId: r.stripeCustomerId ?? null,
    stripeSubscriptionId: r.stripeSubscriptionId ?? null,
    termsAcceptedAt: r.termsAcceptedAt ?? null,
    termsVersion: r.termsVersion ?? null,
    dpaVersion: r.dpaVersion ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function approvalExport(r: ApprovalRecord) {
  // The approval token (secret link for the approver) is intentionally not exported.
  return {
    id: r.id,
    ownerKeyId: r.ownerKeyHash,
    title: r.title,
    summary: r.summary,
    details: r.details ?? null,
    locale: r.locale,
    status: r.status,
    decisionNote: r.decisionNote ?? null,
    decidedAt: r.decidedAt ?? null,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    callbackUrl: r.callbackUrl ?? null,
    callbackStatus: r.callbackStatus ?? null,
    approverEmail: r.approverEmail ?? null,
    emailSent: r.emailSent ?? false,
  };
}

async function collect(deps: AccountDeps, rec: ApiKeyRecord) {
  const keys = await accountKeys(deps.store, rec);
  const usage: { keyId: string; period: string; count: number }[] = [];
  const approvals: ReturnType<typeof approvalExport>[] = [];
  for (const k of keys) {
    if (deps.store.listUsage) usage.push(...(await deps.store.listUsage(k.id)));
    if (deps.approvals) for (const a of await deps.approvals.listByOwner(k.id)) approvals.push(approvalExport(a));
  }
  approvals.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { keys, usage, approvals };
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(data: { keys: ApiKeyRecord[]; usage: { keyId: string; period: string; count: number }[]; approvals: ReturnType<typeof approvalExport>[] }): string {
  const rows: unknown[][] = [["record_type", "id", "field", "value"]];
  for (const k of data.keys) {
    for (const [f, v] of Object.entries(keyMeta(k))) rows.push(["api_key", k.id, f, v]);
  }
  for (const u of data.usage) {
    rows.push(["usage", u.keyId, "period", u.period]);
    rows.push(["usage", u.keyId, "count", u.count]);
  }
  for (const a of data.approvals) {
    for (const [f, v] of Object.entries(a)) rows.push(["approval", a.id, f, v]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** GET /api/v1/account/export?format=json|csv */
export async function exportAccountHandler(req: Request, deps: AccountDeps): Promise<Response> {
  if (req.method !== "GET") throw new ApiError(405, "method_not_allowed", "GET required");
  const format = (new URL(req.url).searchParams.get("format") ?? "json").toLowerCase();
  if (format !== "json" && format !== "csv") throw new ApiError(400, "invalid_format", "format must be 'json' or 'csv'");
  const rec = await authenticateAccount(req, deps.store);
  const data = await collect(deps, rec);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "csv") {
    return new Response(toCsv(data), {
      status: 200,
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="euromcp-export-' + stamp + '.csv"' },
    });
  }
  const body = {
    export: {
      generatedAt: new Date().toISOString(),
      format: "json",
      legalBasis: "GDPR Art. 15/20; Regulation (EU) 2023/2854 (Data Act) Art. 23 ff.; AGB 15.5-15.7",
      documentation: "https://euromcp.com/api/v1/openapi.json",
      note: "Request contents (e-invoices, PDFs, VAT/IBAN checks, deadline calculations) are not stored and therefore not part of the export. API keys are stored only as SHA-256 hashes; hashes and approval tokens are not exported.",
    },
    account: { email: rec.email ?? null, companyName: rec.companyName ?? null, vatId: rec.vatId ?? null, plan: rec.plan },
    apiKeys: data.keys.map(keyMeta),
    usage: data.usage,
    approvals: data.approvals,
  };
  return new Response(JSON.stringify(body, null, 2), {
    status: 200,
    headers: { ...JSON_HEADERS, "content-disposition": 'attachment; filename="euromcp-export-' + stamp + '.json"' },
  });
}

async function cancelSubscription(deps: AccountDeps, subscriptionId: string): Promise<"canceled" | "already_inactive" | "skipped_not_configured" | "failed"> {
  if (!deps.stripeSecretKey) return "skipped_not_configured";
  const cfg: StripeConfig = { secretKey: deps.stripeSecretKey, fetchImpl: deps.fetchImpl, allowLive: deps.keyMode === "live" };
  try {
    const sub = await stripeRequest(cfg, "GET", "/subscriptions/" + encodeURIComponent(subscriptionId));
    if (["canceled", "incomplete_expired"].includes(sub?.status)) return "already_inactive";
  } catch (e) {
    if ((e as any)?.status === 404 || /no such subscription/i.test((e as Error).message)) return "already_inactive";
  }
  try {
    await stripeRequest(cfg, "DELETE", "/subscriptions/" + encodeURIComponent(subscriptionId));
    return "canceled";
  } catch (e) {
    if ((e as any)?.status === 404 || /no such subscription/i.test((e as Error).message)) return "already_inactive";
    console.error("subscription cancel failed", (e as Error).message);
    return "failed";
  }
}

/** DELETE /api/v1/account  (optional JSON body {"confirm": true}; confirmation header X-Confirm-Delete: yes also accepted) */
export async function deleteAccountHandler(req: Request, deps: AccountDeps): Promise<Response> {
  if (req.method !== "DELETE") throw new ApiError(405, "method_not_allowed", "DELETE required");
  const rec = await authenticateAccount(req, deps.store);
  const keys = await accountKeys(deps.store, rec);

  const subs = [...new Set(keys.map((k) => k.stripeSubscriptionId).filter((x): x is string => !!x))];
  const stripe: Record<string, string> = {};
  for (const s of subs) stripe[s] = await cancelSubscription(deps, s);
  if (Object.values(stripe).includes("failed")) {
    throw new ApiError(502, "stripe_cancel_failed", "The Stripe subscription could not be canceled; no data was deleted. Please retry or contact support@euromcp.com.");
  }

  let approvalsDeleted = 0;
  for (const k of keys) {
    if (deps.approvals?.deleteByOwner) approvalsDeleted += await deps.approvals.deleteByOwner(k.id);
  }
  let keysDeleted = 0;
  for (const k of keys) {
    if (deps.store.deleteKey) { await deps.store.deleteKey(k.id); keysDeleted++; }
    else await deps.store.save({ ...k, status: "revoked", email: undefined, updatedAt: new Date().toISOString() });
  }
  return new Response(JSON.stringify({
    deleted: true,
    apiKeysDeleted: keysDeleted,
    approvalsDeleted,
    stripeSubscriptions: stripe,
    note: "Account, API keys, usage counters and approval records were deleted. Stripe retains invoices and accounting records for the statutory retention period.",
  }, null, 2), { status: 200, headers: JSON_HEADERS });
}

void authenticate;

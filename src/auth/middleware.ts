import { ApiError } from "../core/errors.js";
import { PLANS, type Plan } from "./plans.js";
import { hashApiKey, type ApiKeyRecord, type KeyStore } from "./store.js";

export interface AuthContext {
  keyId: string;
  plan: Plan;
  period: string;
  used: number;
  limit: number;
  remaining: number;
}

export function currentPeriod(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function extractBearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  const m = h?.match(/^Bearer\s+(\S+)\s*$/i);
  if (m) return m[1]!;
  // Convenience for MCP clients that cannot set headers
  const xk = req.headers.get("x-api-key");
  return xk && xk.trim() ? xk.trim() : null;
}

export interface AuthOptions {
  now?: Date;
  /** Cost in calls (default 1). */
  cost?: number;
}

/** Authenticate the request and consume quota. Throws ApiError 401/403/429. */
export async function authenticate(req: Request, store: KeyStore, opts: AuthOptions = {}): Promise<AuthContext> {
  const key = extractBearer(req);
  if (!key) throw new ApiError(401, "missing_api_key", "Missing API key. Send 'Authorization: Bearer <api_key>'.");
  const record = await store.getByHash(hashApiKey(key));
  if (!record) throw new ApiError(401, "invalid_api_key", "Invalid API key.");
  return consumeQuota(record, store, opts);
}

export async function consumeQuota(record: ApiKeyRecord, store: KeyStore, opts: AuthOptions = {}): Promise<AuthContext> {
  if (record.status === "revoked") throw new ApiError(403, "api_key_revoked", "This API key has been revoked.");
  if (record.status === "suspended") throw new ApiError(403, "api_key_suspended", "This API key is suspended (subscription inactive or payment failed).");
  const limit = PLANS[record.plan].monthlyCallLimit;
  const period = currentPeriod(opts.now);
  const usedBefore = await store.getUsage(record.id, period);
  if (usedBefore >= limit) {
    throw new ApiError(429, "quota_exceeded", "Monthly quota of " + limit + " calls for the " + record.plan + " plan exceeded.", { plan: record.plan, limit, used: usedBefore, period });
  }
  const used = await store.incrementUsage(record.id, period);
  return { keyId: record.id, plan: record.plan, period, used, limit, remaining: Math.max(0, limit - used) };
}

export function quotaHeaders(ctx: AuthContext): Record<string, string> {
  return {
    "x-ratelimit-plan": ctx.plan,
    "x-ratelimit-limit": String(ctx.limit),
    "x-ratelimit-remaining": String(ctx.remaining),
    "x-ratelimit-period": ctx.period,
  };
}

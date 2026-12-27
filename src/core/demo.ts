import { ApiError, errorBody } from "./errors.js";
import { findOperation, parseInput } from "./operations.js";
import { analyticsSalt, clientIp, viennaDay, visitorHash } from "./analytics.js";
import type { KeyStore } from "../auth/store.js";

/** Cheap, local-or-DNS tools that do not send email, store approvals, or fetch arbitrary URLs. */
export const DEMO_TOOLS = [
  "validate_iban",
  "validate_vat",
  "list_holidays",
  "is_business_day",
  "add_business_days",
  "calculate_eu_vat",
  "validate_email",
] as const;
export type DemoTool = (typeof DEMO_TOOLS)[number];

export const DEMO_VISITOR_DAILY_LIMIT = 20;
export const DEMO_GLOBAL_DAILY_LIMIT = 2000;

const DEMO_SET = new Set<string>(DEMO_TOOLS);

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body, null, 2), { status, headers: { ...JSON_HEADERS, ...headers } });
}

const memoryCounters = new Map<string, number>();

async function incr(store: KeyStore, bucket: string): Promise<number> {
  if (store.incrementCounter) return store.incrementCounter(bucket);
  const n = (memoryCounters.get(bucket) ?? 0) + 1;
  memoryCounters.set(bucket, n);
  return n;
}

export function isDemoTool(name: string): name is DemoTool {
  return DEMO_SET.has(name);
}

export interface DemoDeps {
  store: KeyStore;
  now?: Date;
  salt?: string;
}

/**
 * POST /api/v1/demo  { tool, input }
 * Public, no API key, no monthly quota. Daily hashed-visitor + global caps.
 * Raw IP addresses are never stored.
 */
export async function handleDemo(req: Request, deps: DemoDeps): Promise<Response> {
  try {
    if (req.method === "GET") {
      return json({
        tools: DEMO_TOOLS,
        visitorDailyLimit: DEMO_VISITOR_DAILY_LIMIT,
        globalDailyLimit: DEMO_GLOBAL_DAILY_LIMIT,
        note: "Keyless demo for a few cheap, safe tools. Use a free API key for the full REST and MCP API.",
      });
    }
    if (req.method !== "POST") throw new ApiError(405, "method_not_allowed", "POST required");

    const text = await req.text();
    if (text.length > 20_000) throw new ApiError(413, "payload_too_large", "Demo request is too large");
    let body: any = {};
    try { body = text.trim() ? JSON.parse(text) : {}; } catch { throw new ApiError(400, "invalid_json", "Request body is not valid JSON"); }

    const tool = typeof body?.tool === "string" ? body.tool : "";
    if (!isDemoTool(tool)) {
      throw new ApiError(400, "demo_tool_not_allowed", "This tool is not available in the keyless demo. Use an API key.", { allowed: DEMO_TOOLS });
    }
    const op = findOperation(tool);
    if (!op) throw new ApiError(400, "demo_tool_not_allowed", "Unknown demo tool");

    let input = body?.input ?? {};
    if (tool === "validate_vat" && input && typeof input === "object") {
      input = { ...input, checkVies: false };
    }
    const parsed = parseInput(op, input);

    const day = viennaDay(deps.now ?? new Date());
    // Limit by IP only (hashed). User-Agent is ignored so it cannot be rotated to bypass the cap.
    const hash = visitorHash(day, deps.salt ?? analyticsSalt(), clientIp(req), "");
    const visitorCount = await incr(deps.store, "demo-v-" + hash + "-" + day);
    if (visitorCount > DEMO_VISITOR_DAILY_LIMIT) {
      throw new ApiError(429, "demo_rate_limited", "Daily keyless demo limit reached for this visitor. Get a free API key to continue.", {
        limit: DEMO_VISITOR_DAILY_LIMIT, used: visitorCount, period: day,
      });
    }
    const globalCount = await incr(deps.store, "demo-global-" + day);
    if (globalCount > DEMO_GLOBAL_DAILY_LIMIT) {
      throw new ApiError(429, "demo_capacity", "The keyless demo has reached today's global capacity. Get a free API key to continue.", {
        limit: DEMO_GLOBAL_DAILY_LIMIT, period: day,
      });
    }

    const result = await op.handler(parsed, {});
    return json(result, 200, {
      "x-demo-limit": String(DEMO_VISITOR_DAILY_LIMIT),
      "x-demo-remaining": String(Math.max(0, DEMO_VISITOR_DAILY_LIMIT - visitorCount)),
      "x-demo-period": day,
    });
  } catch (err) {
    const { status, body } = errorBody(err);
    if (status === 500) console.error(err);
    return json(body, status);
  }
}

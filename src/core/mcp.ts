import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { operations, parseInput } from "./operations.js";
import { API_VERSION } from "./openapi.js";
import { consumeQuota, extractBearer, quotaHeaders, type AuthContext } from "../auth/middleware.js";
import { hashApiKey } from "../auth/store.js";
import { errorBody, ApiError } from "./errors.js";
import type { AppDeps } from "./rest.js";

export const MCP_SERVER_NAME = "euromcp";

/**
 * Stateless MCP server: built fresh per request. Tool calls share the same
 * operation registry (and auth/quota layer) as the REST API.
 */
export function buildMcpServer(getAuth: () => AuthContext | undefined, extra: { origin?: string; approvals?: AppDeps["approvals"] } = {}) {
  const server = new McpServer({ name: MCP_SERVER_NAME, version: API_VERSION });
  for (const op of operations) {
    server.registerTool(
      op.name,
      {
        title: op.title,
        description: op.description,
        inputSchema: op.schema,
        annotations: { readOnlyHint: op.readOnly !== false, openWorldHint: op.name === "validate_vat" || op.name === "validate_email" || op.name === "clean_webpage" || op.name === "get_ecb_exchange_rates" },
      },
      async (args: unknown) => {
        try {
          const input = parseInput(op, args);
          const result = await op.handler(input, { auth: getAuth(), origin: extra.origin, approvals: extra.approvals });
          return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
        } catch (err) {
          const { body } = errorBody(err);
          return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(body) }] };
        }
      },
    );
  }
  return server;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, X-Api-Key",
  "Access-Control-Expose-Headers": "X-RateLimit-Plan, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Period",
};

function countToolCalls(body: unknown): number {
  const msgs = Array.isArray(body) ? body : [body];
  return msgs.filter((m: any) => m && m.method === "tools/call").length;
}

function getKey(req: Request): string | null {
  const h = extractBearer(req);
  if (h) return h;
  // Convenience for clients that cannot set headers: /mcp?api_key=...
  return new URL(req.url).searchParams.get("api_key");
}

/**
 * Read-only MCP discovery / handshake methods that directory health checks
 * (e.g. Glama) call without credentials. They expose only server info and the
 * public tool definitions; they never execute a tool or consume quota.
 */
const PUBLIC_DISCOVERY_METHODS = new Set([
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
  "resources/list",
  "resources/templates/list",
  "prompts/list",
]);

/** True only if the body is a single message or a non-empty batch consisting solely of public discovery methods. */
function isPublicDiscovery(body: unknown): boolean {
  const msgs = Array.isArray(body) ? body : [body];
  if (msgs.length === 0) return false;
  return msgs.every((m: any) => m && typeof m === "object" && typeof m.method === "string" && PUBLIC_DISCOVERY_METHODS.has(m.method));
}

function missingKey(): Response {
  return Response.json({ error: { code: "missing_api_key", message: "Missing API key. Send 'Authorization: Bearer <api_key>'." } }, { status: 401, headers: { ...CORS, "www-authenticate": "Bearer" } });
}

export async function handleMcp(req: Request, deps: AppDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  // Read the JSON-RPC body up front so we can tell discovery apart from tool execution.
  let parsed: unknown;
  let text = "";
  if (req.method === "POST") {
    text = await req.text();
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined; // let the transport return a clean JSON-RPC parse error
    }
  }

  // 1) Authenticate (no quota consumption for handshake / tools/list).
  //    Unauthenticated read-only discovery is allowed; everything else needs a valid key.
  const key = getKey(req);
  let record: Awaited<ReturnType<AppDeps["store"]["getByHash"]>> = null;
  if (!key) {
    if (!(req.method === "POST" && isPublicDiscovery(parsed))) return missingKey();
  } else {
    record = await deps.store.getByHash(hashApiKey(key));
    if (!record) return Response.json({ error: { code: "invalid_api_key", message: "Invalid API key." } }, { status: 401, headers: { ...CORS, "www-authenticate": "Bearer" } });
    if (record.status !== "active") {
      const err = new ApiError(403, record.status === "revoked" ? "api_key_revoked" : "api_key_suspended", "This API key is " + record.status + ".");
      const { status, body } = errorBody(err);
      return Response.json(body, { status, headers: CORS });
    }
  }

  // 2) Stateless JSON server: only POST (GET would open an SSE stream unsuitable for serverless).
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { ...CORS, allow: "POST, OPTIONS" } });

  // 3) Quota: each tools/call costs 1 call; initialize/tools/list are free.
  const calls = countToolCalls(parsed);
  let lastAuth: AuthContext | undefined;
  if (calls > 0 && !record) return missingKey(); // defensive: tool execution is never anonymous
  for (let i = 0; i < calls && record; i++) {
    try {
      lastAuth = await consumeQuota(record, deps.store);
    } catch (err) {
      const { status, body } = errorBody(err);
      return Response.json(body, { status, headers: CORS });
    }
  }

  const server = buildMcpServer(() => lastAuth, { origin: new URL(req.url).origin, approvals: deps.approvals });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const res = await transport.handleRequest(req, { parsedBody: parsed });
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  if (lastAuth) for (const [k, v] of Object.entries(quotaHeaders(lastAuth))) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

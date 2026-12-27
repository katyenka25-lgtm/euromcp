import { ApiError, errorBody } from "./errors.js";
import { findOperationByPath, operations, parseInput } from "./operations.js";
import { buildOpenApi, API_VERSION } from "./openapi.js";
import { authenticate, quotaHeaders, type AuthContext } from "../auth/middleware.js";
import type { KeyStore } from "../auth/store.js";
import { stripeWebhookHandler, type WebhookConfig } from "../billing/stripeWebhook.js";
import { generatePdf } from "../modules/pdfGenerator/index.js";
import { billingStatusHandler, checkoutHandler, freeKeyHandler, portalHandler, type SelfServiceDeps } from "../billing/selfService.js";
import { LOCALES } from "./locales.js";
import { getApproval, handleApprovalPage, type ApprovalDeps } from "../modules/approvals/index.js";
import { generateEinvoice } from "../modules/einvoice/index.js";
import type { OperationContext } from "./operations.js";
import { sendApiKeyEmail } from "../billing/email.js";
import { deleteAccountHandler, exportAccountHandler } from "../billing/account.js";
import { maybeRunRetentionCleanup } from "./retention.js";
import { handlePageview } from "./analytics.js";
import { handleDemo } from "./demo.js";

export interface AppDeps {
  store: KeyStore;
  stripeWebhookSecret?: string;
  billingConfig?: WebhookConfig;
  storeKind?: string;
  selfService?: SelfServiceDeps;
  approvals?: ApprovalDeps;
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body, null, 2), { status, headers: { ...JSON_HEADERS, ...headers } });
}

async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "invalid_json", "Request body is not valid JSON");
  }
}

export async function handleRest(req: Request, deps: AppDeps): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  await maybeRunRetentionCleanup({ store: deps.store, approvals: deps.approvals?.approvals });
  try {
    if (path === "/api/v1/account/export") {
      return await exportAccountHandler(req, { store: deps.store, approvals: deps.approvals?.approvals });
    }
    if (path === "/api/v1/account") {
      const ss0 = deps.selfService;
      return await deleteAccountHandler(req, { store: deps.store, approvals: deps.approvals?.approvals, stripeSecretKey: ss0?.stripeSecretKey, keyMode: ss0?.keyMode, fetchImpl: ss0?.fetchImpl });
    }
    if (path === "/api/v1/health") {
      return json({ status: "ok", service: "eu-ai-toolkit", version: API_VERSION, time: new Date().toISOString(), operations: operations.map((o) => o.name), locales: LOCALES, storage: deps.storeKind ?? "memory" });
    }
    // Public, cookie-free first-party page-view counter (no API key, no quota, always 204).
    if (path === "/api/v1/analytics/pageview") return await handlePageview(req);
    // Keyless demo for a few cheap, safe tools (hashed daily visitor limit; REST/MCP auth unchanged).
    if (path === "/api/v1/demo") return await handleDemo(req, { store: deps.store });
    if (path === "/api/v1/openapi.json") {
      return json(buildOpenApi(url.origin));
    }
    const ss: SelfServiceDeps = deps.selfService ?? { store: deps.store };
    if (path === "/api/v1/keys/free") return await freeKeyHandler(req, ss);
    if (path === "/api/v1/billing/checkout") return await checkoutHandler(req, ss);
    if (path === "/api/v1/billing/portal") return await portalHandler(req, ss);
    if (path === "/api/v1/billing/status") return billingStatusHandler(ss);
    if (path === "/api/v1/billing/stripe-webhook") {
      return await stripeWebhookHandler(req, {
        store: deps.store, webhookSecret: deps.stripeWebhookSecret, config: deps.billingConfig,
        onProvisioned: async (apiKey, info) => {
          if (info.email) await sendApiKeyEmail(info.email, apiKey, info.plan ?? "starter", deps.selfService?.email ?? {});
        },
      });
    }

    // Public Human-in-the-Loop approval page (also served by netlify/functions/approve.mts)
    if (path === "/approve" || path.startsWith("/approve/")) {
      if (!deps.approvals) throw new ApiError(503, "approvals_unavailable", "Approval store not configured");
      return await handleApprovalPage(req, deps.approvals);
    }

    const ctxBase = (auth: AuthContext): OperationContext => ({ auth, origin: url.origin, approvals: deps.approvals });

    // GET /api/v1/approvals/:id convenience alias of POST /api/v1/approvals/get
    const mGet = /^\/api\/v1\/approvals\/(apr_[A-Za-z0-9]+)$/.exec(path);
    if (mGet) {
      if (req.method !== "GET") throw new ApiError(405, "method_not_allowed", "GET required");
      const auth = await authenticate(req, deps.store);
      return json(await getApproval({ id: mGet[1]! }, { origin: url.origin, ownerKeyHash: auth.keyId, approvals: deps.approvals }), 200, quotaHeaders(auth));
    }

    if (!path.startsWith("/api/v1/")) throw new ApiError(404, "not_found", "Unknown path " + path);
    const sub = path.slice("/api/v1".length);
    const op = findOperationByPath(sub);
    if (!op) throw new ApiError(404, "not_found", "Unknown endpoint " + path);

    const isGet = op.name === "get_usage" || op.restMethod === "GET";
    if (isGet ? req.method !== "GET" : req.method !== "POST") {
      throw new ApiError(405, "method_not_allowed", (isGet ? "GET" : "POST") + " required");
    }

    const auth: AuthContext = await authenticate(req, deps.store);
    const qh = quotaHeaders(auth);

    let raw: unknown = {};
    if (!isGet) raw = await readJson(req);
    else if (op.restMethod === "GET") raw = Object.fromEntries([...url.searchParams.entries()].filter(([, v]) => v !== ""));
    const input = parseInput(op, raw);

    if (op.name === "generate_pdf") {
      const wantsPdf = (input as any).responseFormat === "pdf" || url.searchParams.get("format") === "pdf" || (req.headers.get("accept") ?? "").includes("application/pdf");
      const result = await generatePdf(input as any);
      if (wantsPdf) {
        return new Response(result.bytes as unknown as BodyInit, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition": 'inline; filename="' + result.filename.replace(/"/g, "") + '"',
            "x-pdf-pages": String(result.pageCount),
            ...qh,
          },
        });
      }
      const { bytes: _b, ...meta } = result;
      void _b;
      return json(meta, 200, qh);
    }

    if (op.name === "generate_einvoice") {
      const want = (input as any).responseFormat && (input as any).responseFormat !== "json" ? (input as any).responseFormat : url.searchParams.get("format");
      const result = await generateEinvoice(input as any);
      if (want === "pdf" || want === "xml") {
        if (want === "pdf" && !result.pdfBase64) throw new ApiError(400, "not_a_pdf", "format=pdf is only available for format 'zugferd-pdf'");
        const body = want === "pdf" ? result.bytes! : new TextEncoder().encode(result.xml);
        const fname = want === "pdf" ? result.filename : result.filename.replace(/\.pdf$/, ".xml");
        return new Response(body as unknown as BodyInit, {
          status: 200,
          headers: {
            "content-type": want === "pdf" ? "application/pdf" : "application/xml; charset=utf-8",
            "content-disposition": (want === "pdf" ? "inline" : "attachment") + '; filename="' + fname.replace(/"/g, "") + '"',
            ...qh,
          },
        });
      }
      const { bytes: _b, ...meta } = result;
      void _b;
      return json(meta, 200, qh);
    }

    const result = await op.handler(input, ctxBase(auth));
    return json(result, 200, qh);
  } catch (err) {
    const { status, body } = errorBody(err);
    if (status === 500) console.error(err);
    return json(body, status);
  }
}

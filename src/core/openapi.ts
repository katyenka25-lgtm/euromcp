import { z } from "zod";
import { operations } from "./operations.js";
import { PLANS } from "../auth/plans.js";

export const API_VERSION = "0.1.0";

export function buildOpenApi(baseUrl = "") {
  const paths: Record<string, unknown> = {
    "/api/v1/health": {
      get: {
        operationId: "health", summary: "Health check (no API key required)", tags: ["system"], security: [],
        responses: { "200": { description: "Service is healthy" } },
      },
    },
    "/api/v1/openapi.json": {
      get: { operationId: "openapi", summary: "This OpenAPI document", tags: ["system"], security: [], responses: { "200": { description: "OpenAPI 3.1 spec" } } },
    },
    "/api/v1/billing/stripe-webhook": {
      post: {
        operationId: "stripeWebhook", summary: "Stripe webhook (called by Stripe only; verified via Stripe-Signature)", tags: ["billing"], security: [],
        responses: { "200": { description: "Event processed" }, "400": { description: "Invalid signature" } },
      },
    },
  };
  for (const op of operations) {
    let schema: Record<string, unknown>;
    try {
      schema = z.toJSONSchema(op.schema, { target: "draft-2020-12", io: "input", unrepresentable: "any" }) as Record<string, unknown>;
    } catch {
      schema = { type: "object" };
    }
    delete schema.$schema;
    const isGet = op.name === "get_usage";
    paths["/api/v1" + op.restPath] = {
      [isGet ? "get" : "post"]: {
        operationId: op.name,
        summary: op.title,
        description: op.description,
        tags: [op.module],
        ...(isGet ? {} : { requestBody: { required: true, content: { "application/json": { schema } } } }),
        responses: {
          "200": op.module === "pdf"
            ? { description: "PDF metadata + base64, or raw application/pdf", content: { "application/json": { schema: { type: "object" } }, "application/pdf": { schema: { type: "string", format: "binary" } } } }
            : { description: "Success", content: { "application/json": { schema: { type: "object" } } } },
          "400": { description: "Validation error" },
          "401": { description: "Missing/invalid API key" },
          "403": { description: "API key suspended or revoked" },
          "429": { description: "Monthly quota exceeded" },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "EuroMCP API",
      version: API_VERSION,
      description: "Unified B2B/developer REST API + MCP server for EU/DACH business tools: VAT (VIES/UID) & IBAN validation, business-day/holiday/notice-period engine, template PDF generation. MCP endpoint: POST /mcp.",
      contact: { name: "REM Rein e.U." },
    },
    servers: [{ url: baseUrl || "/" }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "API key issued after subscription" } },
      "x-plans": Object.values(PLANS),
    },
    paths,
  };
}

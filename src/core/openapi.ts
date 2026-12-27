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
  paths["/api/v1/demo"] = {
    post: {
      operationId: "keylessDemo", summary: "Keyless demo for a few cheap, safe tools (daily visitor and global caps)", tags: ["system"], security: [],
      requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["tool"], properties: {
        tool: { type: "string", enum: ["validate_iban", "validate_vat", "list_holidays", "is_business_day", "add_business_days", "calculate_eu_vat", "validate_email"] },
        input: { type: "object" },
      } } } } },
      responses: { "200": { description: "Tool result" }, "400": { description: "Tool not allowed in the demo or invalid input" }, "429": { description: "Daily demo limit reached" } },
    },
    get: { operationId: "keylessDemoInfo", summary: "List keyless demo tools and limits", tags: ["system"], security: [], responses: { "200": { description: "Demo tools and limits" } } },
  };
  paths["/api/v1/keys/free"] = {
    post: {
      operationId: "createFreeKey", summary: "Issue a free API key (requires acceptance of AGB 2.1 and AVV 1.1)", tags: ["account"], security: [],
      requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["email", "acceptedTerms"], properties: {
        email: { type: "string", format: "email" },
        acceptedTerms: { type: "boolean", description: "Must be true: the customer actively accepted the Terms (https://euromcp.com/terms, v2.1) and the DPA (https://euromcp.com/dpa, v1.1)." },
      } } } } },
      responses: { "201": { description: "API key issued (shown once)" }, "400": { description: "Invalid email or terms not accepted" }, "429": { description: "Rate limited" } },
    },
  };
  paths["/api/v1/billing/checkout"] = {
    post: {
      operationId: "createCheckout", summary: "Create a Stripe Checkout session for a paid plan (company name, VAT ID and acceptance of AGB 2.1 + AVV 1.1 required)", tags: ["billing"], security: [],
      requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["plan", "companyName", "vatId", "acceptedTerms"], properties: {
        plan: { type: "string", enum: ["starter", "pro", "business"] },
        email: { type: "string", format: "email" },
        companyName: { type: "string", minLength: 2, maxLength: 200 },
        vatId: { type: "string", description: "EU VAT / UID number, e.g. ATU12345678" },
        acceptedTerms: { type: "boolean" },
      } } } } },
      responses: { "200": { description: "Checkout URL" }, "400": { description: "Validation error (terms, company name or VAT ID)" } },
    },
  };
  paths["/api/v1/account/export"] = {
    get: {
      operationId: "exportAccount", tags: ["account"],
      summary: "Export account data, API key metadata, usage and approval records (GDPR Art. 15/20, EU Data Act switching)",
      description: "Returns the customer's account metadata, metadata of all API keys of the same account (never key hashes), monthly usage counters and Human-in-the-Loop approval records. Available as JSON (default) or CSV. Also available on request by email to support@euromcp.com. Works for revoked or suspended keys as well.",
      parameters: [{ name: "format", in: "query", required: false, schema: { type: "string", enum: ["json", "csv"], default: "json" } }],
      responses: {
        "200": { description: "Export file", content: { "application/json": { schema: { type: "object" } }, "text/csv": { schema: { type: "string" } } } },
        "400": { description: "Invalid format" }, "401": { description: "Missing/invalid API key" },
      },
    },
  };
  paths["/api/v1/account"] = {
    delete: {
      operationId: "deleteAccount", tags: ["account"],
      summary: "Delete the account (GDPR Art. 17): approval records, usage counters, API keys; cancels active Stripe subscriptions",
      description: "Permanently deletes all API keys of the account (same email / Stripe customer), their usage counters and approval records, and cancels any active Stripe subscription. Export your data first via GET /api/v1/account/export. Invoices are retained by Stripe for statutory accounting periods.",
      responses: { "200": { description: "Account deleted" }, "401": { description: "Missing/invalid API key" }, "502": { description: "Stripe subscription could not be canceled; nothing deleted" } },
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
    const isGet = op.name === "get_usage" || op.restMethod === "GET";
    const queryParams = isGet && op.restMethod === "GET"
      ? Object.entries((schema.properties ?? {}) as Record<string, Record<string, unknown>>).map(([name, prop]) => ({
          name, in: "query", required: ((schema.required ?? []) as string[]).includes(name),
          schema: prop.type === "array" ? { type: "string", description: prop.description } : prop,
          ...(prop.description ? { description: prop.description } : {}),
        }))
      : undefined;
    paths["/api/v1" + op.restPath] = {
      [isGet ? "get" : "post"]: {
        ...(queryParams ? { parameters: queryParams } : {}),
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
      description: "Unified B2B/developer REST API + MCP server for EU/DACH business tools: EU/DACH e-invoices (ZUGFeRD/Factur-X, ebInterface), VAT (VIES/UID) & IBAN validation, business-day/holiday/notice-period engine, template PDF generation, Human-in-the-Loop approvals, EPC/SEPA payment QR codes, official ECB exchange rates & EU VAT / reverse-charge calculator, GDPR/PII anonymization, email/domain validation, AI-friendly webpage cleaning, and invoice/document-to-JSON extraction. MCP endpoint: POST /mcp.",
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

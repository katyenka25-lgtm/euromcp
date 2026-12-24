import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { handleApp } from "../src/core/app.js";
import { InMemoryKeyStore, issueApiKey } from "../src/auth/store.js";
import type { Plan } from "../src/auth/plans.js";
import { InMemoryApprovalStore } from "../src/modules/approvals/store.js";
import type { AppDeps } from "../src/core/rest.js";
import { signStripePayload } from "../src/billing/stripeWebhook.js";

export const OUT = path.resolve("tests/output");
mkdirSync(OUT, { recursive: true });

export const KEYS: Record<Plan, string> = {
  free: "euai_test_free_key",
  starter: "euai_test_starter_key",
  pro: "euai_test_pro_key",
  business: "euai_test_business_key",
};
export const WEBHOOK_SECRET = "whsec_local_test_secret";

export async function makeApp(plans: Plan[] = ["free", "starter", "pro", "business"]) {
  const store = new InMemoryKeyStore();
  const ids: Partial<Record<Plan, string>> = {};
  for (const p of plans) {
    const { record } = await issueApiKey(store, { plan: p, plaintext: KEYS[p], mode: "test" });
    ids[p] = record.id;
  }
  const deps: AppDeps = { store, stripeWebhookSecret: WEBHOOK_SECRET, approvals: { approvals: new InMemoryApprovalStore(), skipDnsCheck: true } };
  const call = (path: string, init: RequestInit = {}) => handleApp(new Request("http://localhost" + path, init), deps);
  return { store, deps, call, ids };
}

export function rest(call: (p: string, i?: RequestInit) => Promise<Response>, path: string, body?: unknown, key?: string, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", ...extra };
  if (key) headers.authorization = "Bearer " + key;
  return call(path, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

let rpcId = 0;
export async function mcp(call: (p: string, i?: RequestInit) => Promise<Response>, method: string, params?: unknown, key?: string) {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (key) headers.authorization = "Bearer " + key;
  return call("/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
}

export function mcpToolResult(json: any): any {
  const text = json.result?.content?.[0]?.text;
  return text ? JSON.parse(text) : undefined;
}

export function savePdf(name: string, bytes: Uint8Array | Buffer): string {
  const p = path.join(OUT, name);
  writeFileSync(p, bytes);
  return p;
}

export function pdfText(file: string): string {
  return execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
}

export function pdfInfo(file: string): string {
  return execFileSync("pdfinfo", [file], { encoding: "utf8" });
}

export function pdfFonts(file: string): string {
  return execFileSync("pdffonts", [file], { encoding: "utf8" });
}

export function stripeRequest(event: unknown, secret = WEBHOOK_SECRET) {
  const payload = JSON.stringify(event);
  return { method: "POST", headers: { "content-type": "application/json", "stripe-signature": signStripePayload(payload, secret) }, body: payload };
}

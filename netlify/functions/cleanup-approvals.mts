import type { Config } from "@netlify/functions";
import { getDeps } from "../../src/core/runtime.js";
import { runRetentionCleanup } from "../../src/core/retention.js";

/** Daily retention job: deletes approval records 12 months after expiry and rate-limit counters older than 7 days. */
export default async () => {
  const deps = await getDeps();
  const result = await runRetentionCleanup({ store: deps.store, approvals: deps.approvals?.approvals });
  console.log("retention cleanup", JSON.stringify({ ...result, storage: deps.storeKind }));
  return new Response(JSON.stringify(result), { headers: { "content-type": "application/json" } });
};

export const config: Config = {
  schedule: "@daily",
};

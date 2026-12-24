import type { Config } from "@netlify/functions";
import { handleApprovalPage } from "../../src/modules/approvals/index.js";
import { getDeps } from "../../src/core/runtime.js";

/** Public 1-click Human-in-the-Loop approval page: /approve/<token> */
export default async (req: Request) => {
  const deps = await getDeps();
  if (!deps.approvals) return new Response("Approval store not configured", { status: 503 });
  return handleApprovalPage(req, deps.approvals);
};

export const config: Config = {
  path: "/approve/*",
  rateLimit: { windowSize: 60, windowLimit: 120, aggregateBy: ["ip", "domain"] },
};

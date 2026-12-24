import type { Config } from "@netlify/functions";
import { handleMcp } from "../../src/core/mcp.js";
import { getDeps } from "../../src/core/runtime.js";

export default async (req: Request) => handleMcp(req, await getDeps());

export const config: Config = {
  path: "/mcp",
  // Platform-level burst protection per IP (monthly plan quota is enforced in code).
  rateLimit: { windowSize: 60, windowLimit: 120, aggregateBy: ["ip", "domain"] },
};

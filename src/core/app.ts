import { handleRest, type AppDeps } from "./rest.js";
import { handleMcp } from "./mcp.js";
import { handleSite } from "../site/handler.js";

/** Top-level router shared by Netlify functions and the local dev server. */
export async function handleApp(req: Request, deps: AppDeps): Promise<Response> {
  const path = new URL(req.url).pathname;
  if (path === "/mcp" || path.startsWith("/mcp/")) return handleMcp(req, deps);
  const site = handleSite(req);
  if (site) return site;
  return handleRest(req, deps);
}

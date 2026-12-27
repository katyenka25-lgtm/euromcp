import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findModulePage, findToolPage } from "./catalog.js";
import { renderLocaleHome, renderModulePage, renderToolPage, renderToolsIndex, resolveSitePath, robotsTxt, sitemapXml } from "./render.js";

const HTML = { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" };

function homepageHtml(): string {
  try {
    return readFileSync(fileURLToPath(new URL("../../public/index.html", import.meta.url)), "utf8");
  } catch {
    return "<!doctype html><html lang=\"en\"><head><title>EuroMCP</title><link rel=\"canonical\" href=\"https://euromcp.com/\"><meta property=\"og:url\" content=\"https://euromcp.com/\"></head><body><h1>EuroMCP</h1></body></html>";
  }
}

/** Returns a Response for crawlable site pages, or null if the path is not a site page. */
export function handleSite(req: Request): Response | null {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const url = new URL(req.url);
  const resolved = resolveSitePath(url.pathname);
  if (!resolved) return null;
  if (resolved.kind === "redirect") {
    return new Response(null, { status: 301, headers: { location: resolved.location! } });
  }
  if (resolved.kind === "robots") {
    return new Response(req.method === "HEAD" ? null : robotsTxt(), { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" } });
  }
  if (resolved.kind === "sitemap") {
    return new Response(req.method === "HEAD" ? null : sitemapXml(), { status: 200, headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=300" } });
  }
  let html = "";
  if (resolved.kind === "home") html = renderLocaleHome(resolved.locale!, homepageHtml());
  else if (resolved.kind === "index") html = renderToolsIndex(resolved.locale!);
  else if (resolved.kind === "module") html = renderModulePage(resolved.locale!, findModulePage(resolved.slug!)!);
  else if (resolved.kind === "tool") html = renderToolPage(resolved.locale!, findToolPage(resolved.slug!)!);
  return new Response(req.method === "HEAD" ? null : html, { status: 200, headers: HTML });
}

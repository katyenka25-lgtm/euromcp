// 301 redirect alias domains to the canonical https://euromcp.com, preserving path and query.
// eu-ai-toolkit-mvp.netlify.app, deploy previews and euromcp.com itself are left untouched.
const ALIASES = new Set([
  "www.euromcp.com",
  "euromcp.dev",
  "www.euromcp.dev",
  "euromcp.eu",
  "www.euromcp.eu",
]);

export default async (req: Request, context: { next: () => Promise<Response> }) => {
  const url = new URL(req.url);
  if (ALIASES.has(url.hostname.toLowerCase())) {
    const target = "https://euromcp.com" + url.pathname + url.search;
    return new Response(null, { status: 301, headers: { Location: target, "Cache-Control": "public, max-age=3600" } });
  }
  return context.next();
};

export const config = { path: "/*" };

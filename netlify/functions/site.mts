import type { Config } from "@netlify/functions";
import { handleSite } from "../../src/site/handler.js";

export default async (req: Request) => {
  const res = handleSite(req);
  return res ?? new Response("Not found", { status: 404 });
};

const LANGS = ["bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hr", "hu", "it", "lt", "lv", "mt", "nl", "pl", "pt", "ro", "sk", "sl", "sv"];

export const config: Config = {
  path: [
    "/robots.txt",
    "/sitemap.xml",
    "/tools",
    "/tools/*",
    ...LANGS.flatMap((l) => ["/" + l, "/" + l + "/", "/" + l + "/*"] as `/${string}`[]),
  ],
};

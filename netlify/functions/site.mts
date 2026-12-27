import type { Config } from "@netlify/functions";
import { handleSite } from "../../src/site/handler.js";

export default async (req: Request) => {
  const res = handleSite(req);
  return res ?? new Response("Not found", { status: 404 });
};

// Netlify parses this object statically, so path must be a literal string array.
export const config: Config = {
  path: [
    "/robots.txt",
    "/sitemap.xml",
    "/tools",
    "/tools/*",
    "/bg", "/bg/", "/bg/*",
    "/cs", "/cs/", "/cs/*",
    "/da", "/da/", "/da/*",
    "/de", "/de/", "/de/*",
    "/el", "/el/", "/el/*",
    "/en", "/en/", "/en/*",
    "/es", "/es/", "/es/*",
    "/et", "/et/", "/et/*",
    "/fi", "/fi/", "/fi/*",
    "/fr", "/fr/", "/fr/*",
    "/ga", "/ga/", "/ga/*",
    "/hr", "/hr/", "/hr/*",
    "/hu", "/hu/", "/hu/*",
    "/it", "/it/", "/it/*",
    "/lt", "/lt/", "/lt/*",
    "/lv", "/lv/", "/lv/*",
    "/mt", "/mt/", "/mt/*",
    "/nl", "/nl/", "/nl/*",
    "/pl", "/pl/", "/pl/*",
    "/pt", "/pt/", "/pt/*",
    "/ro", "/ro/", "/ro/*",
    "/sk", "/sk/", "/sk/*",
    "/sl", "/sl/", "/sl/*",
    "/sv", "/sv/", "/sv/*",
  ],
};

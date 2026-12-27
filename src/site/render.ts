import { SUPPORTED_LOCALES, LOCALE_NATIVE_NAMES, isLocale, type Locale } from "../core/locales.js";
import { findOperation } from "../core/operations.js";
import { MODULE_PAGES, TOOL_PAGES, SITE_ORIGIN, findModulePage, findToolPage, moduleSlugFor, type ModulePage, type ToolPage } from "./catalog.js";
import { siteCopy } from "./copy.js";
import { pageTitle } from "./titles.js";
import { pageDescription } from "./descriptions.js";
import { portalStrings } from "./publicFiles.js";

export function escapeHtml(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function hreflang(pathFor: (locale: Locale) => string): string {
  const links = SUPPORTED_LOCALES.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE_ORIGIN}${pathFor(l)}">`);
  links.push(`<link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}${pathFor("en")}">`);
  return links.join("\n  ");
}

function layout(opts: { locale: Locale; title: string; description: string; canonicalPath: string; pathFor: (locale: Locale) => string; body: string }): string {
  const copy = siteCopy(opts.locale);
  const canonical = SITE_ORIGIN + opts.canonicalPath;
  const langLinks = SUPPORTED_LOCALES.map((l) => `<a href="${pathForSafe(opts.pathFor(l))}" hreflang="${l}" lang="${l}">${escapeHtml(LOCALE_NATIVE_NAMES[l])}</a>`).join(" · ");
  return `<!doctype html>
<html lang="${opts.locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(opts.title)}</title>
  <meta name="description" content="${escapeHtml(opts.description)}">
  <link rel="canonical" href="${canonical}">
  ${hreflang(opts.pathFor)}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="EuroMCP">
  <meta property="og:title" content="${escapeHtml(opts.title)}">
  <meta property="og:description" content="${escapeHtml(opts.description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${SITE_ORIGIN}/og.png">
  <meta property="og:locale" content="${opts.locale}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(opts.title)}">
  <meta name="twitter:description" content="${escapeHtml(opts.description)}">
  <meta name="twitter:image" content="${SITE_ORIGIN}/og.png">
  <link rel="stylesheet" href="/styles.css">
  <link rel="alternate" type="text/plain" href="/llms.txt" title="LLMs.txt">
</head>
<body>
  <header class="top">
    <div class="wrap nav">
      <a class="brand" href="/${opts.locale}/"><span class="logo">EM</span> EuroMCP</a>
      <nav class="links">
        <a href="/${opts.locale}/tools">${escapeHtml(copy.tools)}</a>
        <a href="/${opts.locale}/#pricing">${escapeHtml(copy.pricing)}</a>
        <a href="/${opts.locale}/#docs">${escapeHtml(copy.docs)}</a>
        <a href="/${opts.locale}/#key">${escapeHtml(copy.freeKey)}</a>
      </nav>
    </div>
  </header>
  <main class="wrap section toolpage">
    ${opts.body}
    <p class="small langrow">${escapeHtml(copy.language)}: ${langLinks}</p>
  </main>
  <footer class="wrap footer"><p>EuroMCP · REM Rein e.U.</p><p class="legal-links"><a href="/impressum">Impressum</a> · <a href="/privacy">Privacy / Datenschutz</a> · <a href="/terms">Terms / AGB</a> · <a href="/avv">AVV / DPA</a></p></footer>
  <script src="/beacon.js" defer></script>
</body>
</html>`;
}

function pathForSafe(p: string): string {
  return escapeHtml(p);
}

export function renderToolsIndex(locale: Locale): string {
  const copy = siteCopy(locale);
  const modules = MODULE_PAGES.map((m) => {
    const tools = m.tools.map((name) => {
      const t = TOOL_PAGES.find((x) => x.operation === name)!;
      return `<li><a href="/${locale}/tools/${t.slug}">${escapeHtml(pageTitle(locale, name))}</a> <code>${escapeHtml(name)}</code></li>`;
    }).join("");
    return `<article class="card"><h2><a href="/${locale}/tools/${m.slug}">${escapeHtml(pageTitle(locale, m.slug))}</a></h2><ul>${tools}</ul></article>`;
  }).join("\n");
  return layout({
    locale,
    title: copy.indexTitle + " · EuroMCP",
    description: copy.indexLead,
    canonicalPath: `/${locale}/tools`,
    pathFor: (l) => `/${l}/tools`,
    body: `<h1>${escapeHtml(copy.indexTitle)}</h1><p class="lead-dark">${escapeHtml(copy.indexLead)}</p><div class="grid2">${modules}</div>
      <p><a class="btn primary" href="/${locale}/#key">${escapeHtml(copy.freeKey)}</a> <a class="btn ghost" href="/${locale}/#pricing">${escapeHtml(copy.pricing)}</a></p>`,
  });
}

export function renderModulePage(locale: Locale, mod: ModulePage): string {
  const copy = siteCopy(locale);
  const title = pageTitle(locale, mod.slug);
  const tools = mod.tools.map((name) => {
    const t = TOOL_PAGES.find((x) => x.operation === name)!;
    const op = findOperation(name)!;
    return `<article class="card"><h2><a href="/${locale}/tools/${t.slug}">${escapeHtml(pageTitle(locale, name))}</a></h2><p>${escapeHtml(pageDescription(locale, name, op.description))}</p><p><code>${escapeHtml(t.restMethod + " " + t.restPath)}</code> · MCP <code>${escapeHtml(name)}</code></p></article>`;
  }).join("\n");
  return layout({
    locale,
    title: title + " · EuroMCP",
    description: copy.moduleLead + " " + title,
    canonicalPath: `/${locale}/tools/${mod.slug}`,
    pathFor: (l) => `/${l}/tools/${mod.slug}`,
    body: `<p><a href="/${locale}/tools">${escapeHtml(copy.tools)}</a></p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(copy.moduleLead)}</p><div class="grid2">${tools}</div>
      <p><a class="btn primary" href="/${locale}/#key">${escapeHtml(copy.freeKey)}</a> <a class="btn ghost" href="/${locale}/#pricing">${escapeHtml(copy.pricing)}</a></p>`,
  });
}

export function renderToolPage(locale: Locale, tool: ToolPage): string {
  const copy = siteCopy(locale);
  const op = findOperation(tool.operation)!;
  const title = pageTitle(locale, tool.operation);
  const example = JSON.stringify(tool.example, null, 2);
  const curl = tool.restMethod === "GET"
    ? `curl "${SITE_ORIGIN}${tool.restPath}" \\\n  -H "Authorization: Bearer $EUAI_API_KEY"`
    : `curl -X POST ${SITE_ORIGIN}${tool.restPath} \\\n  -H "Authorization: Bearer $EUAI_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(tool.example)}'`;
  const mcp = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool.operation, arguments: tool.example } }, null, 2);
  return layout({
    locale,
    title: title + " · EuroMCP",
    description: pageDescription(locale, tool.operation, op.description).slice(0, 300),
    canonicalPath: `/${locale}/tools/${tool.slug}`,
    pathFor: (l) => `/${l}/tools/${tool.slug}`,
    body: `<p><a href="/${locale}/tools">${escapeHtml(copy.tools)}</a> · <a href="/${locale}/tools/${moduleSlugFor(tool.module)}">${escapeHtml(pageTitle(locale, moduleSlugFor(tool.module)))}</a></p>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(copy.toolLead)}</p>
      <p>${escapeHtml(pageDescription(locale, tool.operation, op.description))}</p>
      <h2>${escapeHtml(copy.usage)}</h2>
      <p>${escapeHtml(copy.rest)}: <code>${escapeHtml(tool.restMethod + " " + tool.restPath)}</code><br>${escapeHtml(copy.mcp)}: <code>${escapeHtml(tool.operation)}</code></p>
      <h2>${escapeHtml(copy.example)}</h2>
      <pre class="code">${escapeHtml(example)}</pre>
      <pre class="code">${escapeHtml(curl)}</pre>
      <pre class="code">${escapeHtml(mcp)}</pre>
      <p><a class="btn primary" href="/${locale}/#key">${escapeHtml(copy.freeKey)}</a> <a class="btn ghost" href="/${locale}/#try">${escapeHtml(copy.tryLive)}</a> <a class="btn ghost" href="/${locale}/#pricing">${escapeHtml(copy.pricing)}</a> · <a href="/api/v1/openapi.json">${escapeHtml(copy.openapi)}</a></p>`,
  });
}

export function renderLocaleHome(locale: Locale, homepageHtml: string): string {
  const copy = siteCopy(locale);
  const strings = portalStrings(locale);
  let html = homepageHtml;
  html = html.replace(/<html lang="[^"]*">/, `<html lang="${locale}">`);
  const title = (strings.hero_title || copy.indexTitle) + " · EuroMCP";
  const description = strings.hero_sub || copy.indexLead;
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`);
  html = html.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escapeHtml(description)}">`);
  html = html.replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${escapeHtml(title)}">`);
  html = html.replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${escapeHtml(description)}">`);
  html = html.replace(/<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${escapeHtml(title)}">`);
  html = html.replace(/<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${escapeHtml(description)}">`);
  html = html.replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${SITE_ORIGIN}/${locale}/">`);
  html = html.replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${SITE_ORIGIN}/${locale}/">`);
  html = html.replace(/<([a-z0-9]+)([^>]*\sdata-i18n="([^"]+)"[^>]*)>([^<]*)<\/\1>/gi, (full, tag, attrs, key) => {
    const val = strings[key];
    return val ? `<${tag}${attrs}>${escapeHtml(val)}</${tag}>` : full;
  });
  html = html.replace(/href="\/en\/tools/g, `href="/${locale}/tools`);
  html = html.replace(/<a class="brand" href="#">/, `<a class="brand" href="/${locale}/">`);
  if (!html.includes('hreflang="en"')) {
    html = html.replace("</head>", `  ${hreflang((l) => `/${l}/`)}\n  <meta property="og:image" content="${SITE_ORIGIN}/og.png">\n  <meta name="twitter:card" content="summary_large_image">\n  <meta name="twitter:image" content="${SITE_ORIGIN}/og.png">\n</head>`);
  }
  return html;
}

export function robotsTxt(): string {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /mcp",
    "Disallow: /approve",
    "Disallow: /approve/",
    "Sitemap: " + SITE_ORIGIN + "/sitemap.xml",
    "",
  ].join("\n");
}

export function sitemapXml(): string {
  const urls: string[] = [];
  const add = (path: string) => urls.push(`  <url><loc>${SITE_ORIGIN}${path}</loc></url>`);
  add("/");
  for (const locale of SUPPORTED_LOCALES) {
    add(`/${locale}/`);
    add(`/${locale}/tools`);
    for (const m of MODULE_PAGES) add(`/${locale}/tools/${m.slug}`);
    for (const t of TOOL_PAGES) add(`/${locale}/tools/${t.slug}`);
  }
  add("/llms.txt");
  add("/impressum");
  add("/privacy");
  add("/terms");
  add("/avv");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

export function resolveSitePath(pathname: string): { kind: "robots" | "sitemap" | "home" | "index" | "module" | "tool" | "redirect"; locale?: Locale; slug?: string; location?: string } | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/robots.txt") return { kind: "robots" };
  if (path === "/sitemap.xml") return { kind: "sitemap" };
  if (path === "/tools") return { kind: "redirect", location: "/en/tools" };
  const mHome = /^\/([a-z]{2})$/.exec(path);
  if (mHome && isLocale(mHome[1])) return { kind: "home", locale: mHome[1] };
  const mIndex = /^\/([a-z]{2})\/tools$/.exec(path);
  if (mIndex && isLocale(mIndex[1])) return { kind: "index", locale: mIndex[1] };
  const mPage = /^\/([a-z]{2})\/tools\/([a-z0-9-]+)$/.exec(path);
  if (mPage && isLocale(mPage[1])) {
    const locale = mPage[1];
    const slug = mPage[2]!;
    if (findModulePage(slug)) return { kind: "module", locale, slug };
    if (findToolPage(slug)) return { kind: "tool", locale, slug };
  }
  const mBare = /^\/tools\/([a-z0-9-]+)$/.exec(path);
  if (mBare) return { kind: "redirect", location: "/en/tools/" + mBare[1] };
  return null;
}

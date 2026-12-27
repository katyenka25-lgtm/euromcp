import { ApiError } from "../../core/errors.js";
import { assertPublicHttpUrl } from "../../core/ssrf.js";
import { pinnedFetch, PinnedFetchError } from "./pinnedFetch.js";

export const WEBPAGE_MAX_BYTES = 1_500_000;
export const WEBPAGE_TIMEOUT_MS = 8_000;
export const WEBPAGE_MAX_REDIRECTS = 5;
export const WEBPAGE_MAX_HTML_CHARS = 1_500_000;

export interface CleanWebpageInput {
  url?: string;
  html?: string;
  format?: "markdown" | "text";
  includeLinks?: boolean;
}

export interface CleanWebpageResult {
  source: { kind: "url" | "html"; url: string | null; finalUrl: string | null; contentType: string | null; bytes: number };
  title: string | null;
  description: string | null;
  language: string | null;
  canonical: string | null;
  markdown: string | null;
  text: string;
  wordCount: number;
  warnings: string[];
  notes: string[];
}

export interface WebpageDeps {
  fetchImpl?: typeof fetch;
  skipDns?: boolean;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const c = Number(n);
      return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      const c = parseInt(n, 16);
      return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : "";
    });
}

function attr(tag: string, name: string): string | null {
  const re = new RegExp(name + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i");
  const m = re.exec(tag);
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? "") : null;
}

function metaContent(html: string, key: string, attrName: "name" | "property"): string | null {
  const re = new RegExp("<meta\\b[^>]*" + attrName + "\\s*=\\s*[\"']" + key + "[\"'][^>]*>", "i");
  const m = re.exec(html) ?? new RegExp("<meta\\b[^>]*content\\s*=\\s*[\"']([^\"']*)[\"'][^>]*" + attrName + "\\s*=\\s*[\"']" + key + "[\"'][^>]*>", "i").exec(html);
  if (!m) return null;
  if (m[1] && !m[0].toLowerCase().includes("content")) return decodeEntities(m[1]);
  return attr(m[0], "content");
}

function stripDangerous(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
}

function extractMain(html: string): string {
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  if (main) return main[1]!;
  const article = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html);
  if (article) return article[1]!;
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  let chunk = body ? body[1]! : html;
  chunk = chunk
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, " ")
    .replace(/<aside\b[\s\S]*?<\/aside>/gi, " ")
    .replace(/<header\b[\s\S]*?<\/header>/gi, " ");
  return chunk;
}

function htmlToMarkdown(html: string, includeLinks: boolean): string {
  let s = html;
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, inner) => "\n\n" + "#".repeat(Number(n)) + " " + inlineText(inner, includeLinks) + "\n\n");
  s = s.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => "\n\n> " + inlineText(inner, includeLinks).replace(/\n/g, "\n> ") + "\n\n");
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => "\n\n```\n" + decodeEntities(inner.replace(/<[^>]+>/g, "")) + "\n```\n\n");
  s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => "\n- " + inlineText(inner, includeLinks));
  s = s.replace(/<\/(ul|ol)>/gi, "\n\n");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/p>/gi, "\n\n");
  s = s.replace(/<\/(div|section|tr|table)>/gi, "\n");
  s = s.replace(/<hr\s*\/?>/gi, "\n\n---\n\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  s = s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  return s;
}

function inlineText(html: string, includeLinks: boolean): string {
  let s = html;
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**");
  s = s.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*");
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, "`$1`");
  if (includeLinks) {
    s = s.replace(/<a\b[^>]*href\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi, (_, _q, h1, h2, text) => {
      const href = h1 ?? h2 ?? "";
      const label = decodeEntities(text.replace(/<[^>]+>/g, "")).trim() || href;
      return "[" + label + "](" + href + ")";
    });
  }
  s = s.replace(/<[^>]+>/g, " ");
  return decodeEntities(s).replace(/\s+/g, " ").trim();
}

function htmlToText(html: string): string {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n").replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
}

function metadata(html: string) {
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const lang = /<html\b[^>]*\blang\s*=\s*["']([^"']+)["']/i.exec(html);
  const canonicalTag = /<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*>/i.exec(html);
  return {
    title: title ? decodeEntities(title[1]!.replace(/<[^>]+>/g, "")).trim() : (metaContent(html, "og:title", "property")),
    description: metaContent(html, "description", "name") ?? metaContent(html, "og:description", "property"),
    language: lang ? lang[1]! : null,
    canonical: canonicalTag ? attr(canonicalTag[0], "href") : null,
  };
}

const ALLOWED_TYPES = /^(text\/html|application\/xhtml\+xml|text\/plain|application\/xml|text\/xml)\b/i;

function assertAllowedContentType(contentType: string | null): void {
  if (!contentType || !contentType.trim()) return; // sniff later
  const base = contentType.split(";")[0]!.trim();
  if (!ALLOWED_TYPES.test(base) && !base.toLowerCase().startsWith("text/")) {
    throw new ApiError(415, "unsupported_media_type", "Only HTML or text content types are accepted, got " + contentType);
  }
  if (base.toLowerCase().startsWith("text/") && !ALLOWED_TYPES.test(base) && base.toLowerCase() !== "text/plain") {
    // allow other text/* except reject obvious non-page types
    if (/text\/(css|javascript|csv)/i.test(base)) {
      throw new ApiError(415, "unsupported_media_type", "Only HTML or text content types are accepted, got " + contentType);
    }
  }
}

async function readLimited(res: Response, maxBytes: number, signal: AbortSignal): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > maxBytes) throw new ApiError(413, "payload_too_large", "Remote page exceeds the " + maxBytes + " byte limit");
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new ApiError(413, "payload_too_large", "Remote page exceeds the " + maxBytes + " byte limit");
    return buf;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    if (signal.aborted) throw new ApiError(504, "fetch_timeout", "Fetching the page timed out after " + WEBPAGE_TIMEOUT_MS + " ms");
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.length;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new ApiError(413, "payload_too_large", "Remote page exceeds the " + maxBytes + " byte limit");
      }
      chunks.push(value);
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

async function fetchPublic(url: string, deps: WebpageDeps): Promise<{ finalUrl: string; contentType: string | null; bytes: Uint8Array }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), WEBPAGE_TIMEOUT_MS);
  const headers = { "user-agent": "EuroMCP-webpage-cleaner/1.0 (+https://euromcp.com)", accept: "text/html,application/xhtml+xml,text/plain;q=0.9" };
  try {
    let current = url;
    for (let hop = 0; hop <= WEBPAGE_MAX_REDIRECTS; hop++) {
      const guard = await assertPublicHttpUrl(current, { allowHttp: true, skipDns: deps.skipDns });
      if (!guard.ok) throw new ApiError(400, "ssrf_blocked", guard.error ?? "URL is not allowed");
      const target = guard.url ?? new URL(current);
      let res: Response;
      try {
        if (deps.fetchImpl) {
          res = await deps.fetchImpl(current, { method: "GET", redirect: "manual", signal: ctrl.signal, headers });
        } else {
          const ip = guard.addresses?.[0];
          if (!ip) throw new ApiError(400, "ssrf_blocked", "URL host could not be resolved");
          res = await pinnedFetch(target, ip, { signal: ctrl.signal, headers, maxBytes: WEBPAGE_MAX_BYTES });
        }
      } catch (e) {
        if ((e as Error).name === "AbortError") throw new ApiError(504, "fetch_timeout", "Fetching the page timed out after " + WEBPAGE_TIMEOUT_MS + " ms");
        if (e instanceof PinnedFetchError && e.code === "payload_too_large") throw new ApiError(413, "payload_too_large", e.message);
        if (e instanceof PinnedFetchError && e.code === "unsupported_encoding") throw new ApiError(415, "unsupported_media_type", e.message);
        if (e instanceof ApiError) throw e;
        throw new ApiError(502, "fetch_failed", "Could not fetch the page: " + (e instanceof Error ? e.message : String(e)));
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new ApiError(502, "bad_redirect", "Redirect without Location header");
        current = new URL(loc, current).toString();
        continue;
      }
      if (!res.ok) throw new ApiError(502, "fetch_failed", "Remote server returned HTTP " + res.status);
      const contentType = res.headers.get("content-type");
      assertAllowedContentType(contentType);
      const bytes = await readLimited(res, WEBPAGE_MAX_BYTES, ctrl.signal);
      return { finalUrl: current, contentType, bytes };
    }
    throw new ApiError(400, "too_many_redirects", "More than " + WEBPAGE_MAX_REDIRECTS + " redirects");
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  const ct = contentType ?? "";
  const m = /charset=([^;]+)/i.exec(ct);
  const charset = (m?.[1] ?? "utf-8").trim().replace(/['"]/g, "");
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
}

export async function cleanWebpage(input: CleanWebpageInput, deps: WebpageDeps = {}): Promise<CleanWebpageResult> {
  const notes = [
    "Main content is extracted heuristically (main/article, otherwise body without nav/footer/aside).",
    "JavaScript-rendered pages may return incomplete content because scripts are not executed.",
    "Only public http(s) URLs are fetched; private, loopback, link-local and metadata addresses are blocked, including after redirects.",
  ];
  const warnings: string[] = [];
  const format = input.format ?? "markdown";
  const includeLinks = input.includeLinks !== false;

  let html: string;
  let source: CleanWebpageResult["source"];

  if (input.html && input.html.trim()) {
    if (input.html.length > WEBPAGE_MAX_HTML_CHARS) throw new ApiError(413, "payload_too_large", "html exceeds the size limit");
    html = input.html;
    source = { kind: "html", url: input.url ?? null, finalUrl: null, contentType: "text/html", bytes: Buffer.byteLength(html) };
    if (input.url) warnings.push("Both html and url were given; html was used and the URL was not fetched.");
  } else if (input.url) {
    const fetched = await fetchPublic(input.url, deps);
    html = decodeHtml(fetched.bytes, fetched.contentType);
    if (!fetched.contentType && !/^\s*</.test(html) && !/^\s*<!doctype/i.test(html)) {
      throw new ApiError(415, "unsupported_media_type", "Response did not look like HTML or text");
    }
    source = { kind: "url", url: input.url, finalUrl: fetched.finalUrl, contentType: fetched.contentType, bytes: fetched.bytes.length };
  } else {
    throw new ApiError(400, "missing_input", "Provide 'url' or 'html'");
  }

  const meta = metadata(html);
  const cleaned = extractMain(stripDangerous(html));
  const markdown = htmlToMarkdown(cleaned, includeLinks);
  const text = htmlToText(cleaned);
  if (!text.trim()) warnings.push("No readable main content was found.");
  const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;
  return {
    source,
    title: meta.title,
    description: meta.description,
    language: meta.language,
    canonical: meta.canonical,
    markdown: format === "text" ? null : markdown,
    text,
    wordCount,
    warnings,
    notes,
  };
}

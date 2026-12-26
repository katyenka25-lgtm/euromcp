import { createHash } from "node:crypto";
import { pgRunner, type SqlRunner } from "./pgClient.js";
import { env, postgresUrl } from "./runtime.js";

/**
 * First-party, cookie-free page-view / unique-visitor counter.
 *
 * Privacy properties:
 * - No cookies, no localStorage, no third-party services.
 * - The raw IP address and User-Agent are only used in memory to compute a daily visitor hash
 *   SHA-256(day + "|" + salt + "|" + ip + "|" + userAgent), truncated to 32 hex chars.
 *   Because the day is part of the input, the hash cannot be linked across days.
 * - Only aggregates (page_views_daily) and the daily hash set (daily_visitors) are stored.
 * - "day" is the calendar day in Europe/Vienna.
 */

export const ANALYTICS_TIME_ZONE = "Europe/Vienna";
export const VISITOR_RETENTION_DAYS = 90;
export const MAX_PATH_LENGTH = 120;
export const MAX_REFERRER_HOST_LENGTH = 100;

export const BOT_UA_RE =
  /bot|crawl|spider|slurp|headless|curl|wget|python-requests|go-http-client|node-fetch|uptime|monitor|pingdom|ahrefs|semrush|bytespider|gptbot|claudebot|facebookexternalhit|preview|scrapy|httpclient|java\/|libwww|phantomjs|lighthouse|pagespeed/i;

const SELF_HOSTS = new Set([
  "euromcp.com", "www.euromcp.com",
  "euromcp.dev", "www.euromcp.dev",
  "euromcp.eu", "www.euromcp.eu",
  "localhost", "127.0.0.1",
]);

/** Calendar day (YYYY-MM-DD) in Europe/Vienna. */
export function viennaDay(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ANALYTICS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return get("year") + "-" + get("month") + "-" + get("day");
}

export function isBotUserAgent(ua: string | null | undefined): boolean {
  if (!ua || !ua.trim()) return true; // real browsers always send a User-Agent
  return BOT_UA_RE.test(ua);
}

/**
 * Normalize a page path: must be a string starting with "/", query string and hash removed,
 * ".html" suffix of legal pages folded to the pretty URL, trailing slash removed (except "/"),
 * truncated to 120 chars. Returns null for invalid paths.
 */
export function normalizePath(input: unknown): string | null {
  if (input === undefined || input === null || input === "") return "/";
  if (typeof input !== "string") return null;
  let p = input.trim();
  if (!p.startsWith("/") || p.startsWith("//")) return null;
  p = p.split("#")[0]!.split("?")[0]!;
  try { p = decodeURI(p); } catch { /* keep raw */ }
  if (/[\u0000-\u001f\u007f]/.test(p)) return null;
  p = p.replace(/\/{2,}/g, "/");
  if (p === "/index.html") p = "/";
  p = p.replace(/\.html$/i, "");
  if (p.length > 1) p = p.replace(/\/+$/, "");
  if (!p) p = "/";
  return p.slice(0, MAX_PATH_LENGTH);
}

/** Extract the referrer hostname (lowercase, no port); '' for missing, invalid or self referrers. */
export function referrerHost(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) return "";
  let host = "";
  try {
    const u = new URL(input.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:" && u.protocol !== "android-app:") return "";
    host = u.hostname.toLowerCase();
  } catch {
    return "";
  }
  if (!host || SELF_HOSTS.has(host)) return "";
  if (host.endsWith(".netlify.app") && host.includes("eu-ai-toolkit")) return "";
  return host.slice(0, MAX_REFERRER_HOST_LENGTH);
}

export function analyticsSalt(): string {
  return env("ANALYTICS_SALT") || env("STRIPE_WEBHOOK_SECRET") || "euromcp-daily-v1";
}

/** Daily visitor hash (32 hex chars). Rotates every day because the day is part of the input. */
export function visitorHash(day: string, salt: string, ip: string, userAgent: string): string {
  return createHash("sha256").update(day + "|" + salt + "|" + ip + "|" + userAgent).digest("hex").slice(0, 32);
}

export function clientIp(req: Request): string {
  return (
    req.headers.get("x-nf-client-connection-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    ""
  );
}

export const ANALYTICS_SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS page_views_daily (
  day DATE NOT NULL,
  path TEXT NOT NULL,
  referrer_host TEXT NOT NULL DEFAULT '',
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path, referrer_host)
)`,
  `CREATE TABLE IF NOT EXISTS daily_visitors (
  day DATE NOT NULL,
  visitor_hash TEXT NOT NULL,
  PRIMARY KEY (day, visitor_hash)
)`,
  "CREATE INDEX IF NOT EXISTS daily_visitors_day_idx ON daily_visitors (day)",
];

export const ANALYTICS_SQL = {
  upsertView:
    "INSERT INTO page_views_daily (day, path, referrer_host, views) VALUES ($1::date, $2, $3, 1) " +
    "ON CONFLICT (day, path, referrer_host) DO UPDATE SET views = page_views_daily.views + 1",
  insertVisitor:
    "INSERT INTO daily_visitors (day, visitor_hash) VALUES ($1::date, $2) ON CONFLICT DO NOTHING",
  pruneVisitors:
    "DELETE FROM daily_visitors WHERE day < ($1::date - $2::int)",
};

let schemaEnsured: Promise<void> | undefined;
export function ensureAnalyticsSchema(db: SqlRunner): Promise<void> {
  if (!schemaEnsured) {
    schemaEnsured = (async () => {
      for (const sql of ANALYTICS_SCHEMA_SQL) await db.query(sql);
    })().catch((e) => { schemaEnsured = undefined; throw e; });
  }
  return schemaEnsured;
}

async function analyticsDb(): Promise<SqlRunner | null> {
  const url = postgresUrl();
  if (!url) return null;
  return pgRunner(url);
}

export interface PageviewRecord {
  day: string;
  path: string;
  referrerHost: string;
  visitorHash: string;
}

/** Write one page view. Throws on DB errors (callers catch). */
export async function recordPageview(db: SqlRunner, rec: PageviewRecord): Promise<void> {
  await ensureAnalyticsSchema(db);
  await db.query(ANALYTICS_SQL.upsertView, [rec.day, rec.path, rec.referrerHost]);
  await db.query(ANALYTICS_SQL.insertVisitor, [rec.day, rec.visitorHash]);
}

let lastPruneDay = "";
/** Opportunistically prune daily_visitors rows older than 90 days (at most once per day per instance). */
export async function maybePruneVisitors(db: SqlRunner, day: string): Promise<void> {
  if (lastPruneDay === day) return;
  lastPruneDay = day;
  try {
    await db.query(ANALYTICS_SQL.pruneVisitors, [day, VISITOR_RETENTION_DAYS]);
  } catch (e) {
    lastPruneDay = "";
    console.error("analytics prune failed:", (e as Error).message);
  }
}

const NO_CONTENT_HEADERS = { "cache-control": "no-store" };
function noContent(): Response {
  return new Response(null, { status: 204, headers: NO_CONTENT_HEADERS });
}

export interface AnalyticsDeps {
  /** Override DB access (tests). undefined = use runtime Postgres; null = no DB. */
  db?: SqlRunner | null;
  now?: Date;
  salt?: string;
}

/**
 * POST /api/v1/analytics/pageview — public, no API key, not counted against quota.
 * Always answers 204 No Content (also for bots, invalid input, non-POST and DB failures).
 */
export async function handlePageview(req: Request, deps: AnalyticsDeps = {}): Promise<Response> {
  try {
    if (req.method !== "POST") return noContent();
    const ua = req.headers.get("user-agent");
    if (isBotUserAgent(ua)) return noContent();

    const text = await req.text();
    if (text.length > 4096) return noContent();
    let body: any = {};
    if (text.trim()) {
      try { body = JSON.parse(text); } catch { return noContent(); }
    }
    if (!body || typeof body !== "object") return noContent();
    const path = normalizePath(body.path);
    if (path === null) return noContent();
    const refHost = referrerHost(body.referrer);

    const day = viennaDay(deps.now ?? new Date());
    const hash = visitorHash(day, deps.salt ?? analyticsSalt(), clientIp(req), ua!);

    const db = deps.db !== undefined ? deps.db : await analyticsDb();
    if (db) {
      await recordPageview(db, { day, path, referrerHost: refHost, visitorHash: hash });
      await maybePruneVisitors(db, day);
    }
  } catch (e) {
    // Never break the page: swallow errors, do not log IPs or user agents.
    console.error("analytics pageview failed:", (e as Error).message);
  }
  return noContent();
}

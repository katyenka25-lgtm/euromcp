import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import pg from "pg";
import { NetlifyDB } from "@netlify/database-dev";
import {
  normalizePath, referrerHost, isBotUserAgent, visitorHash, viennaDay, handlePageview, ANALYTICS_SQL,
} from "../src/core/analytics.js";
import { makeApp } from "./helpers.js";
import type { SqlRunner } from "../src/core/pgClient.js";

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function mockDb(opts: { fail?: boolean } = {}) {
  const calls: { text: string; params?: unknown[] }[] = [];
  const db: SqlRunner = {
    async query<T>(text: string, params?: unknown[]) {
      calls.push({ text, params });
      if (opts.fail && text.startsWith("INSERT")) throw new Error("db down");
      return [] as T[];
    },
  };
  return { db, calls, writes: () => calls.filter((c) => c.text.startsWith("INSERT")) };
}

function pv(body: unknown, headers: Record<string, string> = {}, method = "POST") {
  return new Request("http://localhost/api/v1/analytics/pageview", {
    method,
    headers: { "content-type": "application/json", "user-agent": BROWSER_UA, "x-nf-client-connection-ip": "203.0.113.7", ...headers },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
}

describe("analytics: path normalization", () => {
  it("defaults missing/empty path to /", () => {
    expect(normalizePath(undefined)).toBe("/");
    expect(normalizePath("")).toBe("/");
    expect(normalizePath(null)).toBe("/");
  });
  it("strips query strings and hashes", () => {
    expect(normalizePath("/?utm_source=x&lang=de")).toBe("/");
    expect(normalizePath("/privacy?lang=hu#top")).toBe("/privacy");
    expect(normalizePath("/terms#a?b")).toBe("/terms");
  });
  it("folds .html and trailing slashes", () => {
    expect(normalizePath("/index.html")).toBe("/");
    expect(normalizePath("/impressum.html")).toBe("/impressum");
    expect(normalizePath("/privacy/")).toBe("/privacy");
  });
  it("truncates to 120 chars", () => {
    expect(normalizePath("/" + "a".repeat(300))!.length).toBe(120);
  });
  it("rejects invalid paths", () => {
    expect(normalizePath("https://evil.example/")).toBeNull();
    expect(normalizePath("relative")).toBeNull();
    expect(normalizePath("//evil.example/x")).toBeNull();
    expect(normalizePath(42)).toBeNull();
    expect(normalizePath({ p: "/" })).toBeNull();
    expect(normalizePath("/a\u0000b")).toBeNull();
  });
});

describe("analytics: referrer host", () => {
  it("extracts hostname only, lowercase", () => {
    expect(referrerHost("https://www.google.com/search?q=euromcp")).toBe("www.google.com");
    expect(referrerHost("https://News.YCombinator.com:443/item?id=1")).toBe("news.ycombinator.com");
    expect(referrerHost("http://reddit.com/r/mcp")).toBe("reddit.com");
  });
  it("strips self-referrers", () => {
    for (const h of ["euromcp.com", "www.euromcp.com", "euromcp.dev", "www.euromcp.dev", "euromcp.eu", "www.euromcp.eu"]) {
      expect(referrerHost("https://" + h + "/privacy")).toBe("");
    }
  });
  it("returns '' for missing or invalid referrers and truncates to 100", () => {
    expect(referrerHost("")).toBe("");
    expect(referrerHost(undefined)).toBe("");
    expect(referrerHost("not a url")).toBe("");
    expect(referrerHost("javascript:alert(1)")).toBe("");
    expect(referrerHost(5)).toBe("");
    const long = "a".repeat(150) + ".example";
    expect(referrerHost("https://" + long + "/").length).toBe(100);
  });
});

describe("analytics: bot filtering", () => {
  it("flags bots, crawlers, CLI clients and monitors", () => {
    for (const ua of [
      "Googlebot/2.1 (+http://www.google.com/bot.html)", "Mozilla/5.0 (compatible; bingbot/2.0)", "curl/8.5.0",
      "Wget/1.21", "python-requests/2.31", "Go-http-client/1.1", "node-fetch/3", "UptimeRobot/2.0",
      "Pingdom.com_bot", "AhrefsBot", "SemrushBot", "Bytespider", "GPTBot/1.0", "ClaudeBot/1.0",
      "Mozilla/5.0 HeadlessChrome/120", "Spider", "Slurp", "crawler",
    ]) expect(isBotUserAgent(ua), ua).toBe(true);
  });
  it("treats missing UA as bot", () => {
    expect(isBotUserAgent(null)).toBe(true);
    expect(isBotUserAgent("")).toBe(true);
  });
  it("lets real browsers through", () => {
    expect(isBotUserAgent(BROWSER_UA)).toBe(false);
    expect(isBotUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toBe(false);
    expect(isBotUserAgent("Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0")).toBe(false);
  });
});

describe("analytics: daily visitor hash", () => {
  it("is 32 hex chars and stable within a day", () => {
    const a = visitorHash("2026-12-26", "salt", "203.0.113.7", BROWSER_UA);
    const b = visitorHash("2026-12-26", "salt", "203.0.113.7", BROWSER_UA);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });
  it("rotates every day", () => {
    const a = visitorHash("2026-12-26", "salt", "203.0.113.7", BROWSER_UA);
    const b = visitorHash("2026-12-27", "salt", "203.0.113.7", BROWSER_UA);
    expect(a).not.toBe(b);
  });
  it("differs for different visitors and salts, and does not contain the IP", () => {
    const a = visitorHash("2026-12-26", "salt", "203.0.113.7", BROWSER_UA);
    expect(visitorHash("2026-12-26", "salt", "203.0.113.8", BROWSER_UA)).not.toBe(a);
    expect(visitorHash("2026-12-26", "other", "203.0.113.7", BROWSER_UA)).not.toBe(a);
    expect(a).not.toContain("203");
  });
  it("computes the day in Europe/Vienna", () => {
    // 23:30 UTC on Dec 26 is 00:30 CET on Dec 27 in Vienna
    expect(viennaDay(new Date("2026-12-26T23:30:00Z"))).toBe("2026-12-27");
    expect(viennaDay(new Date("2026-12-26T22:30:00Z"))).toBe("2026-12-26");
    // summer time: 22:30 UTC is 00:30 CEST next day
    expect(viennaDay(new Date("2026-07-01T22:30:00Z"))).toBe("2026-07-02");
  });
});

describe("analytics: endpoint handling", () => {
  const now = new Date("2026-12-26T12:00:00Z");

  it("records a browser page view and returns 204 with no body and no cookies", async () => {
    const m = mockDb();
    const res = await handlePageview(pv({ path: "/?utm=1", referrer: "https://www.google.com/search?q=x" }), { db: m.db, now, salt: "s" });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(res.headers.get("set-cookie")).toBeNull();
    const w = m.writes();
    expect(w.length).toBe(2);
    expect(w[0]!.text).toBe(ANALYTICS_SQL.upsertView);
    expect(w[0]!.params!.slice(0, 3)).toEqual(["2026-12-26", "/", "www.google.com"]);
    expect(w[1]!.text).toBe(ANALYTICS_SQL.insertVisitor);
    expect(w[1]!.params![0]).toBe("2026-12-26");
    expect(w[1]!.params![1]).toBe(visitorHash("2026-12-26", "s", "203.0.113.7", BROWSER_UA));
  });

  it("accepts text/plain bodies (sendBeacon Blob) ", async () => {
    const m = mockDb();
    const res = await handlePageview(pv(JSON.stringify({ path: "/privacy", referrer: "" }), { "content-type": "text/plain;charset=UTF-8" }), { db: m.db, now });
    expect(res.status).toBe(204);
    expect(m.writes()[0]!.params!.slice(0, 3)).toEqual(["2026-12-26", "/privacy", ""]);
  });

  it("silently ignores bots without writing", async () => {
    const m = mockDb();
    const res = await handlePageview(pv({ path: "/" }, { "user-agent": "curl/8.5.0" }), { db: m.db, now });
    expect(res.status).toBe(204);
    expect(m.calls.length).toBe(0);
  });

  it("silently ignores invalid paths and invalid JSON", async () => {
    const m = mockDb();
    expect((await handlePageview(pv({ path: "https://x.example/" }), { db: m.db, now })).status).toBe(204);
    expect((await handlePageview(pv("{not json"), { db: m.db, now })).status).toBe(204);
    expect(m.calls.length).toBe(0);
  });

  it("returns 204 for non-POST without writing", async () => {
    const m = mockDb();
    expect((await handlePageview(pv(undefined, {}, "GET"), { db: m.db, now })).status).toBe(204);
    expect(m.calls.length).toBe(0);
  });

  it("returns 204 even if the DB fails", async () => {
    const m = mockDb({ fail: true });
    const res = await handlePageview(pv({ path: "/" }), { db: m.db, now });
    expect(res.status).toBe(204);
  });

  it("returns 204 when no DB is configured", async () => {
    expect((await handlePageview(pv({ path: "/" }), { db: null, now })).status).toBe(204);
  });

  it("is routed publicly by the REST handler without an API key", async () => {
    const { call } = await makeApp();
    const res = await call("/api/v1/analytics/pageview", {
      method: "POST", headers: { "content-type": "application/json", "user-agent": "curl/8.0" }, body: JSON.stringify({ path: "/" }),
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("beacon script is cookie-free and first-party", () => {
    const js = readFileSync("public/beacon.js", "utf8");
    expect(js).toContain("/api/v1/analytics/pageview");
    expect(js).toContain("sendBeacon");
    expect(js).not.toMatch(/document\.cookie|localStorage|sessionStorage/);
    expect(js).not.toMatch(/https?:\/\//);
    for (const f of ["index", "impressum", "privacy", "terms", "avv"]) {
      expect(readFileSync("public/" + f + ".html", "utf8"), f).toContain('src="/beacon.js"');
    }
  });
});

describe("analytics: real local Postgres", () => {
  let ndb: NetlifyDB;
  let pool: pg.Pool;
  let db: SqlRunner;
  beforeAll(async () => {
    ndb = new NetlifyDB();
    const url = await ndb.start();
    pool = new pg.Pool({ connectionString: url });
    const sql = readFileSync("netlify/database/migrations/20261226220000_analytics/migration.sql", "utf8");
    await pool.query(sql);
    await pool.query(sql); // idempotent
    db = { async query<T>(text: string, params?: unknown[]) { return (await pool.query(text, params)).rows as T[]; } };
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    await ndb?.stop();
  });

  it("upserts views and deduplicates daily visitors", async () => {
    const now = new Date("2026-12-26T12:00:00Z");
    for (let i = 0; i < 3; i++) {
      const res = await handlePageview(pv({ path: "/", referrer: "https://github.com/x" }), { db, now, salt: "s" });
      expect(res.status).toBe(204);
    }
    await handlePageview(pv({ path: "/" }, { "x-nf-client-connection-ip": "203.0.113.99" }), { db, now, salt: "s" });
    const views = await pool.query("SELECT day::text AS day, path, referrer_host, views FROM page_views_daily ORDER BY referrer_host");
    expect(views.rows).toEqual([
      { day: "2026-12-26", path: "/", referrer_host: "", views: 1 },
      { day: "2026-12-26", path: "/", referrer_host: "github.com", views: 3 },
    ]);
    const vis = await pool.query("SELECT count(*)::int AS n FROM daily_visitors WHERE day = '2026-12-26'");
    expect(vis.rows[0].n).toBe(2);
  });

  it("prunes daily visitors older than 90 days", async () => {
    await pool.query("INSERT INTO daily_visitors (day, visitor_hash) VALUES ('2026-01-01', 'old'), ('2026-12-01', 'recent')");
    await pool.query(ANALYTICS_SQL.pruneVisitors, ["2026-12-26", 90]);
    const r = await pool.query("SELECT visitor_hash FROM daily_visitors WHERE visitor_hash IN ('old', 'recent') ORDER BY 1");
    expect(r.rows.map((x) => x.visitor_hash)).toEqual(["recent"]);
  });
});

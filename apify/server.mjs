// EuroMCP — Apify Standby MCP Server Actor
// Zero-dependency Node.js 20+ ESM HTTP server that proxies MCP / REST calls
// to the hosted EuroMCP service at https://euromcp.com.
import http from "node:http";
import { Readable } from "node:stream";

const PORT = Number(
  process.env.ACTOR_WEB_SERVER_PORT ||
    process.env.ACTOR_STANDBY_PORT ||
    process.env.PORT ||
    8080,
);
const UPSTREAM = (process.env.EUROMCP_UPSTREAM_URL || "https://euromcp.com").replace(/\/+$/, "");
const UPSTREAM_TIMEOUT_MS = Number(process.env.EUROMCP_UPSTREAM_TIMEOUT_MS || 120000);

const FORWARD_REQUEST_HEADERS = [
  "content-type",
  "accept",
  "authorization",
  "x-api-key",
  "mcp-session-id",
  "mcp-protocol-version",
  "accept-language",
];

// Response headers that MCP clients and REST callers need back.
const FORWARD_RESPONSE_HEADERS = [
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "cache-control",
  "content-language",
  "www-authenticate",
  "retry-after",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
];

const ALLOWED_METHODS = new Set(["GET", "POST", "DELETE", "OPTIONS"]);

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "Content-Type, Accept, Authorization, X-API-Key, Mcp-Session-Id, Mcp-Protocol-Version, Accept-Language",
  "access-control-expose-headers": "Mcp-Session-Id, Mcp-Protocol-Version",
  "access-control-max-age": "86400",
};

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    ...CORS_HEADERS,
    ...extraHeaders,
  });
  res.end(payload);
}

function isProxyPath(pathname) {
  return (
    pathname === "/mcp" ||
    pathname.startsWith("/mcp/") ||
    pathname === "/api/v1" ||
    pathname.startsWith("/api/v1/") ||
    pathname === "/openapi.json"
  );
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function proxy(req, res, url) {
  const headers = {};
  for (const name of FORWARD_REQUEST_HEADERS) {
    const value = req.headers[name];
    if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const body = hasBody ? await readBody(req) : undefined;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  res.on("close", () => controller.abort());

  let upstream;
  try {
    upstream = await fetch(UPSTREAM + url, {
      method: req.method,
      headers,
      body: body && body.length > 0 ? body : undefined,
      redirect: "manual",
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (res.destroyed) return;
    sendJson(res, 502, {
      ok: false,
      error: "upstream_unavailable",
      message: "Could not reach the EuroMCP upstream service.",
    });
    return;
  }

  const outHeaders = { ...CORS_HEADERS };
  for (const name of FORWARD_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) outHeaders[name] = value;
  }
  const location = upstream.headers.get("location");
  if (location !== null) outHeaders.location = location;

  res.writeHead(upstream.status, outHeaders);

  if (!upstream.body || req.method === "HEAD") {
    clearTimeout(timer);
    res.end();
    return;
  }

  const stream = Readable.fromWeb(upstream.body);
  stream.on("error", () => {
    clearTimeout(timer);
    res.destroy();
  });
  stream.on("end", () => clearTimeout(timer));
  stream.pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = req.url || "/";
    const pathname = new URL(url, "http://localhost").pathname;
    const method = (req.method || "GET").toUpperCase();

    if ((pathname === "/" || pathname === "/health") && (method === "GET" || method === "HEAD")) {
      // Also answers the Apify Standby readiness probe
      // (header: x-apify-container-server-readiness-probe).
      if (method === "HEAD") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", ...CORS_HEADERS });
        res.end();
        return;
      }
      sendJson(res, 200, {
        ok: true,
        service: "euromcp",
        mcp: "/mcp",
        upstream: "https://euromcp.com",
        docs: "https://euromcp.com",
      });
      return;
    }

    if (isProxyPath(pathname)) {
      if (method === "OPTIONS") {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }
      if (!ALLOWED_METHODS.has(method)) {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" }, { allow: "GET, POST, DELETE, OPTIONS" });
        return;
      }
      await proxy(req, res, url);
      return;
    }

    sendJson(res, 404, { ok: false, error: "not_found", mcp: "/mcp", docs: "https://euromcp.com" });
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: "internal_error" });
    } else {
      res.destroy();
    }
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`EuroMCP Apify Standby server listening on port ${PORT}, upstream ${UPSTREAM}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down.`);
  server.close(() => process.exit(0));
  server.closeIdleConnections?.();
  setTimeout(() => {
    server.closeAllConnections?.();
    process.exit(0);
  }, 10000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

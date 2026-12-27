import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

/** Fetch a URL while connecting only to a previously validated IP (prevents DNS rebinding). */
export function pinnedFetch(url: URL, ip: string, init: { signal: AbortSignal; headers: Record<string, string> }): Promise<Response> {
  const lib = url.protocol === "https:" ? https : http;
  const family = isIP(ip) === 6 ? 6 : 4;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ""),
      servername: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port || (url.protocol === "https:" ? 443 : 80),
      path: url.pathname + url.search,
      method: "GET",
      headers: { ...init.headers, host: url.host },
      lookup: (_hostname, _opts, cb) => cb(null, ip, family),
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c as Buffer));
      res.on("end", () => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (v === undefined) continue;
          headers.set(k, Array.isArray(v) ? v.join(", ") : String(v));
        }
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 502, headers }));
      });
    });
    const onAbort = () => {
      req.destroy();
      const err = new Error("AbortError");
      err.name = "AbortError";
      reject(err);
    };
    if (init.signal.aborted) onAbort();
    else init.signal.addEventListener("abort", onAbort, { once: true });
    req.on("error", reject);
    req.end();
  });
}

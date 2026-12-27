import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { LookupFunction } from "node:net";

export const PINNED_MAX_BYTES = 1_500_000;

export class PinnedFetchError extends Error {
  constructor(public readonly code: "payload_too_large" | "unsupported_encoding" | "aborted", message: string) {
    super(message);
    this.name = code === "aborted" ? "AbortError" : "PinnedFetchError";
  }
}

function pinnedLookup(ip: string, family: number): LookupFunction {
  return (_hostname, options, callback) => {
    // Node 18+ Happy Eyeballs calls lookup with { all: true } and expects [{ address, family }].
    if (options && typeof options === "object" && "all" in options && options.all) {
      callback(null, [{ address: ip, family }]);
      return;
    }
    callback(null, ip, family);
  };
}

function headerValue(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value.join(", ") : String(value);
}

function decodeStream(encoding: string | undefined, maxBytes: number, signal: AbortSignal, source: NodeJS.ReadableStream): Promise<Buffer> {
  const enc = (encoding ?? "identity").toLowerCase().trim();
  let input: NodeJS.ReadableStream = source;
  if (enc === "gzip" || enc === "x-gzip") input = source.pipe(createGunzip());
  else if (enc === "deflate") input = source.pipe(createInflate());
  else if (enc === "br") input = source.pipe(createBrotliDecompress());
  else if (enc && enc !== "identity") {
    source.resume();
    return Promise.reject(new PinnedFetchError("unsupported_encoding", "Unsupported content-encoding " + encoding));
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const fail = (err: Error) => {
      source.unpipe?.();
      if ("destroy" in source && typeof source.destroy === "function") source.destroy();
      if (input !== source && "destroy" in input && typeof (input as NodeJS.ReadableStream & { destroy?: () => void }).destroy === "function") {
        (input as NodeJS.ReadableStream & { destroy: () => void }).destroy();
      }
      reject(err);
    };
    const onAbort = () => fail(new PinnedFetchError("aborted", "Fetching the page was aborted"));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    input.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        fail(new PinnedFetchError("payload_too_large", "Remote page exceeds the " + maxBytes + " byte limit"));
        return;
      }
      chunks.push(buf);
    });
    input.on("end", () => {
      signal.removeEventListener("abort", onAbort);
      resolve(Buffer.concat(chunks));
    });
    input.on("error", (err) => fail(err instanceof Error ? err : new Error(String(err))));
    source.on("error", (err) => fail(err instanceof Error ? err : new Error(String(err))));
  });
}

/** Fetch a URL while connecting only to a previously validated IP (prevents DNS rebinding). */
export function pinnedFetch(
  url: URL,
  ip: string,
  init: { signal: AbortSignal; headers: Record<string, string>; maxBytes?: number },
): Promise<Response> {
  const lib = url.protocol === "https:" ? https : http;
  const family = isIP(ip) === 6 ? 6 : 4;
  const maxBytes = init.maxBytes ?? PINNED_MAX_BYTES;
  return new Promise((resolve, reject) => {
    const req = lib.request({
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ""),
      servername: url.protocol === "https:" ? url.hostname.replace(/^\[|\]$/g, "") : undefined,
      port: url.port || (url.protocol === "https:" ? 443 : 80),
      path: url.pathname + url.search,
      method: "GET",
      headers: { ...init.headers, host: url.host },
      lookup: pinnedLookup(ip, family),
    }, (res) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        const value = headerValue(v);
        if (value !== undefined) headers.set(k, value);
      }
      const status = res.statusCode ?? 502;
      if (status === 204 || status === 205 || status === 304) {
        res.resume();
        resolve(new Response(null, { status, headers }));
        return;
      }
      const declared = Number(res.headers["content-length"] ?? "0");
      if (declared > maxBytes) {
        res.destroy();
        reject(new PinnedFetchError("payload_too_large", "Remote page exceeds the " + maxBytes + " byte limit"));
        return;
      }
      decodeStream(headerValue(res.headers["content-encoding"]), maxBytes, init.signal, res).then((body) => {
        headers.delete("content-encoding");
        headers.delete("content-length");
        resolve(new Response(new Uint8Array(body), { status, headers }));
      }, reject);
    });
    const onAbort = () => {
      req.destroy();
      reject(new PinnedFetchError("aborted", "Fetching the page was aborted"));
    };
    if (init.signal.aborted) onAbort();
    else init.signal.addEventListener("abort", onAbort, { once: true });
    req.on("error", reject);
    req.end();
  });
}

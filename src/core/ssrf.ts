import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** True for loopback, private, link-local, CGNAT, multicast, metadata and other reserved addresses. */
export function isPrivateIp(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (v.includes(":")) {
    if (v === "::1" || v === "::") return true;
    if (v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb")) return true;
    const m = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return isPrivateIp(m[1]!);
    // IPv4-mapped without dotted form, and IPv4-compatible
    if (v.startsWith("::ffff:") || /^::\d/.test(v)) return true;
    return false;
  }
  const p = v.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p as [number, number, number, number];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224 ||
    (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51) || (a === 203 && b === 0);
}

const BLOCKED_HOSTS = new Set([
  "localhost", "metadata", "metadata.google.internal", "metadata.goog",
  "instance-data", "kubernetes", "kubernetes.default", "kubernetes.default.svc",
]);

export function hostnameBlocked(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!h) return true;
  if (BLOCKED_HOSTS.has(h)) return true;
  if (h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".lan") || h.endsWith(".home")) return true;
  if (!h.includes(".") && !h.includes(":")) return true;
  return false;
}

export interface PublicUrlCheck {
  ok: boolean;
  error?: string;
  url?: URL;
  addresses?: string[];
}

/**
 * SSRF guard for fetching a public http(s) URL.
 * Resolves DNS and rejects private / loopback / link-local / metadata addresses.
 */
export async function assertPublicHttpUrl(raw: string, opts: { allowHttp?: boolean; skipDns?: boolean } = {}): Promise<PublicUrlCheck> {
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, error: "URL is not valid" }; }
  const allowHttp = opts.allowHttp !== false;
  if (u.protocol !== "https:" && !(allowHttp && u.protocol === "http:")) {
    return { ok: false, error: "Only public http:// or https:// URLs are allowed" };
  }
  if (u.username || u.password) return { ok: false, error: "URLs must not contain credentials" };
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (hostnameBlocked(host)) return { ok: false, error: "URL must point to a public host" };

  if (isIP(host)) {
    if (isPrivateIp(host)) return { ok: false, error: "URL points to a private or reserved IP address" };
    return { ok: true, url: u, addresses: [host] };
  }

  if (opts.skipDns) return { ok: true, url: u, addresses: [] };

  try {
    const addrs = await lookup(host, { all: true });
    if (!addrs.length) return { ok: false, error: "URL host could not be resolved" };
    if (addrs.some((a) => isPrivateIp(a.address))) {
      return { ok: false, error: "URL resolves to a private or reserved IP address" };
    }
    return { ok: true, url: u, addresses: addrs.map((a) => a.address) };
  } catch {
    return { ok: false, error: "URL host could not be resolved" };
  }
}

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

function ipv4ToInt(ip: string): number | null {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0]! << 24) >>> 0) + (p[1]! << 16) + (p[2]! << 8) + p[3]!;
}

function inCidr4(ip: string, base: string, bits: number): boolean {
  const a = ipv4ToInt(ip);
  const b = ipv4ToInt(base);
  if (a === null || b === null) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

function expandIpv6(ip: string): string[] | null {
  let v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (v.includes(".")) {
    const m = v.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
    if (!m) return null;
    const n = ipv4ToInt(m[2]!);
    if (n === null) return null;
    v = m[1] + ((n >>> 16) & 0xffff).toString(16) + ":" + (n & 0xffff).toString(16);
  }
  const parts = v.split("::");
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(":") : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  if (parts.length === 1 && head.length !== 8) return null;
  const fill = 8 - head.length - tail.length;
  if (fill < 0) return null;
  const all = [...head, ...Array(parts.length === 2 ? fill : 0).fill("0"), ...tail];
  if (all.length !== 8 || all.some((h) => !/^[0-9a-f]{1,4}$/.test(h))) return null;
  return all.map((h) => h.padStart(4, "0"));
}

function ipv6Hextets(ip: string): number[] | null {
  const h = expandIpv6(ip);
  return h ? h.map((x) => parseInt(x, 16)) : null;
}

/** True for loopback, private, link-local, CGNAT, multicast, metadata, transition and other reserved addresses. */
export function isPrivateIp(ip: string): boolean {
  const raw = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (raw.includes(":")) {
    const h = ipv6Hextets(raw);
    if (!h) return true;
    if (h.every((x) => x === 0)) return true; // ::
    if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return true; // ::1
    if ((h[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((h[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((h[0]! & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // 2001:db8::/32 documentation
    if (h[0] === 0x2001 && h[1] === 0) return true; // 2001::/32 Teredo
    if (h[0] === 0x2002) return true; // 2002::/16 6to4
    if (h[0] === 0x0064 && h[1] === 0xff9b) return true; // 64:ff9b::/96 and 64:ff9b:1::/48 NAT64
    // IPv4-mapped / IPv4-compatible
    if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) {
      const v4 = [(h[6]! >> 8) & 0xff, h[6]! & 0xff, (h[7]! >> 8) & 0xff, h[7]! & 0xff].join(".");
      return isPrivateIp(v4);
    }
    return false;
  }
  if (ipv4ToInt(raw) === null) return true;
  return inCidr4(raw, "0.0.0.0", 8) || inCidr4(raw, "10.0.0.0", 8) || inCidr4(raw, "127.0.0.0", 8) ||
    inCidr4(raw, "169.254.0.0", 16) || inCidr4(raw, "172.16.0.0", 12) || inCidr4(raw, "192.168.0.0", 16) ||
    inCidr4(raw, "100.64.0.0", 10) || inCidr4(raw, "192.0.0.0", 24) || inCidr4(raw, "192.0.2.0", 24) ||
    inCidr4(raw, "198.51.100.0", 24) || inCidr4(raw, "203.0.113.0", 24) || inCidr4(raw, "198.18.0.0", 15) ||
    inCidr4(raw, "224.0.0.0", 4) || inCidr4(raw, "240.0.0.0", 4);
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

export function standardWebPort(url: URL): boolean {
  if (!url.port) return true;
  const port = Number(url.port);
  if (url.protocol === "http:") return port === 80;
  if (url.protocol === "https:") return port === 443;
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
  if (!standardWebPort(u)) return { ok: false, error: "Only standard web ports 80 and 443 are allowed" };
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

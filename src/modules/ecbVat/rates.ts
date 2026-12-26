/**
 * Official ECB euro foreign exchange reference rates (free public XML feeds),
 * with in-memory caching, stale-cache fallback and cross-rate conversion.
 *
 * Source: European Central Bank, euro foreign exchange reference rates
 * (published each TARGET working day around 16:00 CET).
 */
import { XMLParser } from "fast-xml-parser";
import { ApiError } from "../../core/errors.js";

export const ECB_DAILY_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
export const ECB_HIST_90D_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml";
export const ECB_HIST_FULL_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml";

export const ECB_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const FETCH_TIMEOUT_MS = 8000;

export interface EcbDay {
  date: string;
  /** units of currency per 1 EUR */
  rates: Record<string, number>;
}

interface CacheEntry {
  fetchedAt: number;
  days: EcbDay[]; // newest first
}

const cache = new Map<string, CacheEntry>();

export function clearEcbCache(): void {
  cache.clear();
}

export interface EcbOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export function parseEcbXml(xml: string): EcbDay[] {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", removeNSPrefix: true });
  const doc = parser.parse(xml);
  const outer = doc?.Envelope?.Cube?.Cube;
  if (!outer) throw new Error("Unexpected ECB XML structure");
  const dayNodes = Array.isArray(outer) ? outer : [outer];
  const days: EcbDay[] = [];
  for (const d of dayNodes) {
    const date = d?.["@_time"];
    if (!date) continue;
    const cubes = d.Cube === undefined ? [] : Array.isArray(d.Cube) ? d.Cube : [d.Cube];
    const rates: Record<string, number> = { EUR: 1 };
    for (const c of cubes) {
      const cur = String(c?.["@_currency"] ?? "").toUpperCase();
      const rate = Number(c?.["@_rate"]);
      if (cur && Number.isFinite(rate) && rate > 0) rates[cur] = rate;
    }
    days.push({ date: String(date), rates });
  }
  days.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return days;
}

async function loadFeed(url: string, opts: EcbOptions): Promise<{ entry: CacheEntry; stale: boolean; fromCache: boolean; warning?: string }> {
  const now = (opts.now ?? Date.now)();
  const cached = cache.get(url);
  if (cached && now - cached.fetchedAt < ECB_CACHE_TTL_MS) return { entry: cached, stale: false, fromCache: true };
  const f = opts.fetchImpl ?? fetch;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    let xml: string;
    try {
      const res = await f(url, { signal: ctrl.signal, headers: { accept: "application/xml, text/xml" } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      xml = await res.text();
    } finally {
      clearTimeout(timer);
    }
    const days = parseEcbXml(xml);
    if (days.length === 0) throw new Error("No rates in ECB XML");
    const entry = { fetchedAt: now, days };
    cache.set(url, entry);
    return { entry, stale: false, fromCache: false };
  } catch (e) {
    if (cached) {
      return { entry: cached, stale: true, fromCache: true, warning: "ECB feed unreachable (" + (e instanceof Error ? e.message : String(e)) + "); returning cached rates fetched at " + new Date(cached.fetchedAt).toISOString() + "." };
    }
    throw new ApiError(503, "ecb_unavailable", "The official ECB exchange-rate feed is currently unreachable and no cached rates are available. Please retry later.", { url, reason: e instanceof Error ? e.message : String(e) });
  }
}

export interface EcbRatesInput {
  date?: string;
  base?: string;
  symbols?: string | string[];
  amount?: number | string;
}

function parseSymbols(symbols: string | string[] | undefined): string[] | null {
  if (symbols === undefined || symbols === null || symbols === "") return null;
  const list = (Array.isArray(symbols) ? symbols : String(symbols).split(","))
    .flatMap((s) => String(s).split(","))
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  for (const s of list) if (!/^[A-Z]{3}$/.test(s)) throw new ApiError(400, "invalid_currency", "Invalid currency code '" + s + "' (ISO 4217, 3 letters).");
  return list.length ? [...new Set(list)] : null;
}

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
}

export async function getEcbRates(input: EcbRatesInput, opts: EcbOptions = {}) {
  const base = (input.base ?? "EUR").trim().toUpperCase() || "EUR";
  if (!/^[A-Z]{3}$/.test(base)) throw new ApiError(400, "invalid_currency", "Invalid base currency '" + base + "'.");
  const symbols = parseSymbols(input.symbols);
  let amount = 1;
  if (input.amount !== undefined && input.amount !== "") {
    amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount < 0) throw new ApiError(400, "invalid_amount", "amount must be a non-negative number.");
  }
  const date = input.date?.trim() || undefined;
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + "T00:00:00Z"))) throw new ApiError(400, "invalid_date", "date must be YYYY-MM-DD.");
  }

  const warnings: string[] = [];
  let stale = false;
  let cached = false;
  let feed = "daily";
  let day: EcbDay | undefined;

  if (!date) {
    const r = await loadFeed(ECB_DAILY_URL, opts);
    day = r.entry.days[0];
    stale = r.stale; cached = r.fromCache;
    if (r.warning) warnings.push(r.warning);
  } else {
    // Try the 90-day history first, then the full history for older dates.
    let r = await loadFeed(ECB_HIST_90D_URL, opts);
    feed = "hist-90d";
    const oldest90 = r.entry.days[r.entry.days.length - 1]?.date ?? "9999";
    if (date < oldest90) {
      r = await loadFeed(ECB_HIST_FULL_URL, opts);
      feed = "hist-full";
    }
    stale = r.stale; cached = r.fromCache;
    if (r.warning) warnings.push(r.warning);
    const days = r.entry.days;
    const newest = days[0]!.date;
    const oldest = days[days.length - 1]!.date;
    if (date > newest) {
      throw new ApiError(400, "date_in_future", "No ECB reference rates published for " + date + " yet (latest available: " + newest + ").");
    }
    if (date < oldest) {
      throw new ApiError(404, "date_not_available", "ECB reference rates are not available for " + date + " (history starts " + oldest + ").");
    }
    // Rates are published on TARGET working days only: use the latest publication on or before the requested date.
    day = days.find((d) => d.date <= date);
    if (!day) throw new ApiError(404, "date_not_available", "No ECB reference rates on or before " + date + ".");
    if (day.date !== date) warnings.push("No ECB publication on " + date + " (weekend/holiday); using the latest previous publication date " + day.date + ".");
  }
  if (!day) throw new ApiError(503, "ecb_unavailable", "No ECB rates available.");

  const eur = day.rates;
  if (eur[base] === undefined) {
    throw new ApiError(400, "unsupported_currency", "Base currency " + base + " is not in the ECB reference rates for " + day.date + ".", { available: Object.keys(eur).sort() });
  }
  const wanted = symbols ?? Object.keys(eur).filter((c) => c !== base).sort();
  const missing = wanted.filter((s) => eur[s] === undefined);
  if (missing.length) {
    throw new ApiError(400, "unsupported_currency", "Currency not in the ECB reference rates for " + day.date + ": " + missing.join(", "), { available: Object.keys(eur).sort() });
  }
  const rates: Record<string, number> = {};
  const converted: Record<string, number> = {};
  for (const s of wanted) {
    const cross = eur[s]! / eur[base]!;
    rates[s] = round(cross, 8);
    converted[s] = round(cross * amount, 6);
  }

  return {
    source: "European Central Bank – euro foreign exchange reference rates",
    sourceUrl: feed === "daily" ? ECB_DAILY_URL : feed === "hist-90d" ? ECB_HIST_90D_URL : ECB_HIST_FULL_URL,
    disclaimer: "ECB reference rates are published for information purposes only; using them for transactions is strongly discouraged by the ECB.",
    date: day.date,
    ...(date ? { requestedDate: date } : {}),
    base,
    amount,
    rates,
    converted,
    eurRates: Object.fromEntries(wanted.concat(base === "EUR" ? [] : [base]).map((c) => [c, eur[c]])),
    cached,
    stale,
    ...(warnings.length ? { warnings } : {}),
  };
}

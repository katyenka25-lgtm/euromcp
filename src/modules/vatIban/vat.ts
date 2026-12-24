/**
 * EU VAT number format validation (27 member states) + optional live check
 * against the free official EU VIES REST API, with TTL cache and graceful degradation.
 */

export interface VatCountry {
  name: string;
  /** regex for the part after the country prefix */
  pattern: RegExp;
  example: string;
}

export const VAT_COUNTRIES: Record<string, VatCountry> = {
  AT: { name: "Austria", pattern: /^U\d{8}$/, example: "ATU12345678" },
  BE: { name: "Belgium", pattern: /^[01]\d{9}$/, example: "BE0123456789" },
  BG: { name: "Bulgaria", pattern: /^\d{9,10}$/, example: "BG123456789" },
  CY: { name: "Cyprus", pattern: /^\d{8}[A-Z]$/, example: "CY12345678X" },
  CZ: { name: "Czechia", pattern: /^\d{8,10}$/, example: "CZ12345678" },
  DE: { name: "Germany", pattern: /^\d{9}$/, example: "DE123456789" },
  DK: { name: "Denmark", pattern: /^\d{8}$/, example: "DK12345678" },
  EE: { name: "Estonia", pattern: /^\d{9}$/, example: "EE123456789" },
  EL: { name: "Greece", pattern: /^\d{9}$/, example: "EL123456789" },
  ES: { name: "Spain", pattern: /^[A-Z0-9]\d{7}[A-Z0-9]$/, example: "ESA12345674" },
  FI: { name: "Finland", pattern: /^\d{8}$/, example: "FI12345678" },
  FR: { name: "France", pattern: /^[A-HJ-NP-Z0-9]{2}\d{9}$/, example: "FR12345678901" },
  HR: { name: "Croatia", pattern: /^\d{11}$/, example: "HR12345678901" },
  HU: { name: "Hungary", pattern: /^\d{8}$/, example: "HU12345678" },
  IE: { name: "Ireland", pattern: /^(\d{7}[A-W][AHW]?|\d[A-Z+*]\d{5}[A-W][AHW]?)$/, example: "IE1234567T" },
  IT: { name: "Italy", pattern: /^\d{11}$/, example: "IT12345678901" },
  LT: { name: "Lithuania", pattern: /^(\d{9}|\d{12})$/, example: "LT123456789" },
  LU: { name: "Luxembourg", pattern: /^\d{8}$/, example: "LU12345678" },
  LV: { name: "Latvia", pattern: /^\d{11}$/, example: "LV12345678901" },
  MT: { name: "Malta", pattern: /^\d{8}$/, example: "MT12345678" },
  NL: { name: "Netherlands", pattern: /^\d{9}B\d{2}$/, example: "NL123456789B01" },
  PL: { name: "Poland", pattern: /^\d{10}$/, example: "PL1234567890" },
  PT: { name: "Portugal", pattern: /^\d{9}$/, example: "PT123456789" },
  RO: { name: "Romania", pattern: /^\d{2,10}$/, example: "RO1234567890" },
  SE: { name: "Sweden", pattern: /^\d{12}$/, example: "SE123456789001" },
  SI: { name: "Slovenia", pattern: /^\d{8}$/, example: "SI12345678" },
  SK: { name: "Slovakia", pattern: /^\d{10}$/, example: "SK1234567890" },
};

export interface VatFormatResult {
  input: string;
  vatNumber: string;
  countryCode: string | null;
  countryName: string | null;
  nationalNumber: string | null;
  formatValid: boolean;
  expectedFormat: string | null;
  errors: string[];
}

export function normalizeVat(input: string): string {
  return (input ?? "").replace(/[\s.\-\u00A0]/g, "").toUpperCase();
}

export function validateVatFormat(input: string, defaultCountry?: string): VatFormatResult {
  let vat = normalizeVat(input);
  const errors: string[] = [];
  let prefix = vat.slice(0, 2);
  // Greece: ISO code GR is sometimes used instead of the VAT prefix EL
  if (prefix === "GR" && /^GR\d{9}$/.test(vat)) { vat = "EL" + vat.slice(2); prefix = "EL"; }
  if (!/^[A-Z]{2}/.test(prefix) && defaultCountry) {
    prefix = defaultCountry.toUpperCase() === "GR" ? "EL" : defaultCountry.toUpperCase();
    vat = prefix + vat;
  }
  const country = VAT_COUNTRIES[prefix];
  if (!country) {
    errors.push("Unknown or non-EU VAT country prefix '" + prefix + "'. Supported: " + Object.keys(VAT_COUNTRIES).join(", "));
    return { input, vatNumber: vat, countryCode: /^[A-Z]{2}$/.test(prefix) ? prefix : null, countryName: null, nationalNumber: null, formatValid: false, expectedFormat: null, errors };
  }
  const national = vat.slice(2);
  const formatValid = country.pattern.test(national);
  if (!formatValid) errors.push(country.name + " VAT numbers must match " + country.example.replace(/\d/g, "9") + " pattern (" + country.pattern.source + ").");
  return {
    input, vatNumber: vat, countryCode: prefix, countryName: country.name, nationalNumber: national,
    formatValid, expectedFormat: country.example, errors,
  };
}

export interface ViesResult {
  status: "valid" | "invalid" | "unavailable" | "skipped";
  valid: boolean | null;
  name: string | null;
  address: string | null;
  requestDate: string | null;
  cached: boolean;
  error?: string;
  userError?: string;
}

export const VIES_URL = "https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number";

interface CacheEntry { expires: number; value: ViesResult }
const viesCache = new Map<string, CacheEntry>();
export const VIES_CACHE_TTL_MS = 10 * 60 * 1000;

export function clearViesCache(): void { viesCache.clear(); }

export interface ViesOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  ttlMs?: number;
  now?: () => number;
}

export async function checkVies(countryCode: string, nationalNumber: string, opts: ViesOptions = {}): Promise<ViesResult> {
  const key = countryCode + nationalNumber;
  const now = opts.now ?? Date.now;
  const hit = viesCache.get(key);
  if (hit && hit.expires > now()) return { ...hit.value, cached: true };

  const f = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);
  try {
    const res = await f(VIES_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ countryCode, vatNumber: nationalNumber }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { status: "unavailable", valid: null, name: null, address: null, requestDate: null, cached: false, error: "VIES HTTP " + res.status };
    }
    const data = (await res.json()) as Record<string, unknown>;
    const userError = typeof data.userError === "string" ? data.userError : undefined;
    if (typeof data.valid !== "boolean" || (userError && userError !== "VALID" && userError !== "INVALID")) {
      return { status: "unavailable", valid: null, name: null, address: null, requestDate: null, cached: false, error: "VIES service not available", userError };
    }
    const clean = (v: unknown) => (typeof v === "string" && v.trim() && v.trim() !== "---" ? v.trim() : null);
    const value: ViesResult = {
      status: data.valid ? "valid" : "invalid",
      valid: data.valid,
      name: clean(data.name),
      address: clean(data.address),
      requestDate: clean(data.requestDate),
      cached: false,
      ...(userError ? { userError } : {}),
    };
    viesCache.set(key, { expires: now() + (opts.ttlMs ?? VIES_CACHE_TTL_MS), value });
    return value;
  } catch (err) {
    const msg = err instanceof Error ? (err.name === "AbortError" ? "VIES request timed out" : err.message) : String(err);
    return { status: "unavailable", valid: null, name: null, address: null, requestDate: null, cached: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export interface ValidateVatInput {
  vatNumber: string;
  countryCode?: string;
  /** Perform live lookup in EU VIES (default false: format check only). */
  checkVies?: boolean;
}

export interface ValidateVatResult extends VatFormatResult {
  vies: ViesResult;
}

export async function validateVat(input: ValidateVatInput, opts: ViesOptions = {}): Promise<ValidateVatResult> {
  const fmt = validateVatFormat(input.vatNumber, input.countryCode);
  let vies: ViesResult = { status: "skipped", valid: null, name: null, address: null, requestDate: null, cached: false };
  if (input.checkVies) {
    if (!fmt.formatValid || !fmt.countryCode || !fmt.nationalNumber) {
      vies = { ...vies, error: "Live VIES check skipped because the format is invalid." };
    } else {
      vies = await checkVies(fmt.countryCode, fmt.nationalNumber, opts);
    }
  }
  return { ...fmt, vies };
}

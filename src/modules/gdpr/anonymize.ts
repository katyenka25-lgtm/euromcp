/**
 * GDPR / PII anonymizer for EU/DACH text: detects emails, IBANs, EU VAT IDs, phone numbers,
 * IP addresses, credit card numbers (Luhn), Austrian SVNR, German Steuer-ID and dates of birth
 * (context-aware), and replaces them by redaction, partial masking or deterministic pseudonyms.
 * Purely local processing – nothing is stored.
 */
import { createHash } from "node:crypto";
import { ApiError } from "../../core/errors.js";
import { validateIban } from "../vatIban/iban.js";
import { VAT_COUNTRIES } from "../vatIban/vat.js";

export const PII_ENTITY_TYPES = [
  "EMAIL", "IBAN", "VAT_ID", "CREDIT_CARD", "PHONE", "IP_ADDRESS", "AT_SVNR", "DE_STEUER_ID", "DATE_OF_BIRTH",
] as const;
export type PiiEntityType = (typeof PII_ENTITY_TYPES)[number];
export type AnonymizeMode = "redact" | "mask" | "pseudonymize";

export interface AnonymizeInput {
  text: string;
  mode?: AnonymizeMode;
  entityTypes?: PiiEntityType[];
  includeMapping?: boolean;
  salt?: string;
}

interface Match {
  start: number;
  end: number;
  type: PiiEntityType;
  value: string;
  priority: number;
}

export function luhnValid(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    alt = !alt;
  }
  return digits.length > 0 && sum % 10 === 0;
}

/** Austrian social security number: 3-digit serial + check digit + DDMMYY. */
export function austrianSvnrValid(d: string): boolean {
  if (!/^\d{10}$/.test(d) || d[0] === "0") return false;
  const w = [3, 7, 9, 0, 5, 8, 4, 2, 1, 6];
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (d.charCodeAt(i) - 48) * w[i]!;
  const check = sum % 11;
  if (check === 10) return false;
  const day = Number(d.slice(4, 6));
  const month = Number(d.slice(6, 8));
  return check === d.charCodeAt(3) - 48 && day >= 1 && day <= 31 && month >= 1 && month <= 12;
}

/** German tax identification number (Steuer-ID): 11 digits, ISO 7064 MOD 11,10 check digit. */
export function germanSteuerIdValid(d: string): boolean {
  if (!/^\d{11}$/.test(d) || d[0] === "0") return false;
  const first10 = d.slice(0, 10).split("").map(Number);
  const counts = new Map<number, number>();
  for (const x of first10) counts.set(x, (counts.get(x) ?? 0) + 1);
  const repeated = [...counts.values()].filter((c) => c > 1);
  if (repeated.length !== 1 || repeated[0]! > 3) return false;
  // A digit appearing twice/thrice must not appear in consecutive positions more than allowed: skip strict positional rule.
  let product = 10;
  for (const digit of first10) {
    let sum = (digit + product) % 10;
    if (sum === 0) sum = 10;
    product = (sum * 2) % 11;
  }
  let check = 11 - product;
  if (check === 10) check = 0;
  return check === Number(d[10]);
}

function ipv4Valid(s: string): boolean {
  const parts = s.split(".");
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255 && (p === "0" || !p.startsWith("0")));
}

function ipv6Valid(s: string): boolean {
  if (!s.includes(":")) return false;
  if ((s.match(/::/g) ?? []).length > 1) return false;
  const groups = s.split(":");
  if (!s.includes("::") && groups.length !== 8) return false;
  if (s.includes("::") && groups.length > 8) return false;
  return groups.every((g) => g === "" || /^[0-9a-fA-F]{1,4}$/.test(g)) && (s.includes("::") || groups.length === 8) && s.replace(/:/g, "").length >= 2;
}

const VAT_PREFIXES = Object.keys(VAT_COUNTRIES).concat(["GR"]);

function collect(text: string): Match[] {
  const out: Match[] = [];
  const add = (m: RegExpExecArray, type: PiiEntityType, priority: number, value = m[0], offset = 0) =>
    out.push({ start: m.index + offset, end: m.index + offset + value.length, type, value, priority });

  // Emails
  for (const m of text.matchAll(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g)) add(m as RegExpExecArray, "EMAIL", 1);

  // IBANs: 2 letters + 2 digits + 11-30 alphanumerics, optional spaces every 4 chars
  for (const m of text.matchAll(/(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:\s?[A-Za-z0-9]){11,30}(?![A-Za-z0-9])/g)) {
    const raw = m[0];
    // Trim trailing groups greedily: try the full match, then shrink by 4-char groups / chars until valid.
    let cand = raw;
    while (cand.replace(/\s/g, "").length >= 15) {
      if (validateIban(cand).valid) { add(m as RegExpExecArray, "IBAN", 2, cand); break; }
      cand = cand.slice(0, -1).trimEnd();
    }
  }

  // EU VAT IDs
  const vatRe = new RegExp("(?<![A-Za-z0-9])(" + VAT_PREFIXES.join("|") + ")\\s?[A-Z0-9+*]{2,12}(?![A-Za-z0-9])", "g");
  for (const m of text.matchAll(vatRe)) {
    const prefix = m[1] === "GR" ? "EL" : m[1]!;
    const national = m[0].slice(2).replace(/\s/g, "").toUpperCase();
    const c = VAT_COUNTRIES[prefix];
    if (c && c.pattern.test(national) && /\d/.test(national)) add(m as RegExpExecArray, "VAT_ID", 3);
  }

  // Credit cards (13-19 digits, spaces/dashes allowed), Luhn checked
  for (const m of text.matchAll(/(?<![\d+])(?:\d[ -]?){12,18}\d(?!\d)/g)) {
    const digits = m[0].replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19 && luhnValid(digits) && /^[3-6]/.test(digits)) add(m as RegExpExecArray, "CREDIT_CARD", 4);
  }

  // IP addresses
  for (const m of text.matchAll(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g)) {
    if (ipv4Valid(m[0])) add(m as RegExpExecArray, "IP_ADDRESS", 5);
  }
  for (const m of text.matchAll(/(?<![0-9A-Za-z:.])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![0-9A-Za-z:])(?!\.\d)/g)) {
    if (ipv6Valid(m[0]) && (m[0].includes("::") || m[0].split(":").length === 8)) add(m as RegExpExecArray, "IP_ADDRESS", 5);
  }

  // Austrian SVNR (10 digits, optional space after 4)
  for (const m of text.matchAll(/(?<![\dA-Za-z])\d{4}\s?\d{6}(?![\dA-Za-z])/g)) {
    if (austrianSvnrValid(m[0].replace(/\s/g, ""))) add(m as RegExpExecArray, "AT_SVNR", 6);
  }

  // German Steuer-ID (11 digits, optional spaces in groups)
  for (const m of text.matchAll(/(?<![\dA-Za-z])\d{2}\s?\d{3}\s?\d{3}\s?\d{3}(?![\dA-Za-z])/g)) {
    if (germanSteuerIdValid(m[0].replace(/\s/g, ""))) add(m as RegExpExecArray, "DE_STEUER_ID", 6);
  }

  // Phone numbers: international (+ / 00) or national AT/DE with leading 0; separators space, /, -, ., parentheses
  const phoneRe = /(?<![\w+\d])(?:\+|00)\d{1,3}(?:[\s./-]?\(?\d{1,5}\)?)(?:[\s./-]?\d{1,12}){1,5}(?!\d)|(?<![\w+\d./-])\(0\d{1,5}\)(?:[\s./-]?\d{1,12}){1,5}(?!\d)|(?<![\w+\d./-])0\d{1,5}(?:[\s./-]\(?\d{1,12}\)?){1,5}(?!\d)/g;
  const dateLike = /^(?:\d{1,2}[.\s/-]+\d{1,2}[.\s/-]+\d{2,4}|\d{4}-\d{2}-\d{2})\.?$/;
  for (const m of text.matchAll(phoneRe)) {
    const digits = m[0].replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15 && !dateLike.test(m[0].trim())) add(m as RegExpExecArray, "PHONE", 7);
  }

  // Dates of birth (context-aware): keyword within 40 chars before the date
  const dobKeyword = /(born|birth|birthday|dob|d\.o\.b\.?|date of birth|geboren|geb\.?|geburtsdatum|geburtstag|született|szül\.?|születési|né\(e\)|née|nato|nata|nacido|nacida)[^\d\n]{0,25}$/i;
  const dateRe = /(?<!\d)(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\s?\d{1,2}\.\s?\d{4}|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}-\d{1,2}-\d{4})(?!\d)/g;
  for (const m of text.matchAll(dateRe)) {
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    if (dobKeyword.test(before)) add(m as RegExpExecArray, "DATE_OF_BIRTH", 8);
  }
  return out;
}

function resolveOverlaps(matches: Match[]): Match[] {
  const sorted = [...matches].sort((a, b) => a.start - b.start || a.priority - b.priority || (b.end - b.start) - (a.end - a.start));
  const kept: Match[] = [];
  for (const m of sorted) {
    const last = kept[kept.length - 1];
    if (last && m.start < last.end) {
      // overlap: keep the one with higher priority (lower number), then longer
      const better = m.priority < last.priority || (m.priority === last.priority && m.end - m.start > last.end - last.start);
      if (better) kept[kept.length - 1] = m;
      continue;
    }
    kept.push(m);
  }
  return kept;
}

function normalizeForKey(type: PiiEntityType, v: string): string {
  if (type === "EMAIL") return v.toLowerCase();
  if (type === "IBAN" || type === "VAT_ID" || type === "CREDIT_CARD" || type === "AT_SVNR" || type === "DE_STEUER_ID") return v.replace(/[\s-]/g, "").toUpperCase();
  if (type === "PHONE") return v.replace(/\D/g, "").replace(/^00/, "");
  return v.toLowerCase();
}

function maskValue(type: PiiEntityType, v: string): string {
  switch (type) {
    case "EMAIL": {
      const [local, domain] = v.split("@");
      const l = local ?? "";
      const d = domain ?? "";
      const dot = d.lastIndexOf(".");
      const maskedLocal = l.length <= 1 ? "*" : l[0] + "*".repeat(Math.max(1, l.length - 1));
      const maskedDomain = dot > 0 ? d[0] + "*".repeat(Math.max(1, dot - 1)) + d.slice(dot) : "***";
      return maskedLocal + "@" + maskedDomain;
    }
    case "IBAN": {
      const c = v.replace(/\s/g, "").toUpperCase();
      return c.slice(0, 4) + " **** **** **** " + c.slice(-4);
    }
    case "CREDIT_CARD": {
      const d = v.replace(/\D/g, "");
      return "*".repeat(d.length - 4) + d.slice(-4);
    }
    case "PHONE": {
      const digitsIdx: number[] = [];
      for (let i = 0; i < v.length; i++) if (/\d/.test(v[i]!)) digitsIdx.push(i);
      const keepStart = v.startsWith("+") || v.startsWith("00") ? 2 : 1;
      const hide = new Set(digitsIdx.slice(keepStart, Math.max(keepStart, digitsIdx.length - 2)));
      return [...v].map((ch, i) => (hide.has(i) ? "*" : ch)).join("");
    }
    case "IP_ADDRESS": {
      if (v.includes(".")) { const p = v.split("."); return p[0] + "." + p[1] + ".*.*"; }
      const p = v.split(":"); return p.slice(0, 2).join(":") + ":*";
    }
    case "DATE_OF_BIRTH":
      return v.replace(/\d/g, "*");
    default: {
      const c = v.replace(/\s/g, "");
      if (c.length <= 4) return "*".repeat(c.length);
      return c.slice(0, 2) + "*".repeat(c.length - 4) + c.slice(-2);
    }
  }
}

export function anonymizePii(input: AnonymizeInput) {
  if (typeof input.text !== "string") throw new ApiError(400, "invalid_text", "text must be a string.");
  const mode: AnonymizeMode = input.mode ?? "redact";
  const filter = input.entityTypes && input.entityTypes.length ? new Set<string>(input.entityTypes) : null;
  const salt = input.salt ?? "euromcp-default-salt";

  let matches = resolveOverlaps(collect(input.text));
  if (filter) matches = matches.filter((m) => filter.has(m.type));

  const counters = new Map<PiiEntityType, number>();
  const assigned = new Map<string, string>(); // type|normalized -> placeholder
  const mapping: Record<string, string> = {};
  const summary: Record<string, number> = {};
  const entities: { type: PiiEntityType; replacement: string; start: number; end: number }[] = [];

  let out = "";
  let cursor = 0;
  for (const m of matches) {
    const key = m.type + "|" + normalizeForKey(m.type, m.value);
    let replacement = assigned.get(key);
    if (!replacement) {
      if (mode === "redact") {
        const n = (counters.get(m.type) ?? 0) + 1;
        counters.set(m.type, n);
        replacement = "[" + m.type + "_" + n + "]";
      } else if (mode === "mask") {
        replacement = maskValue(m.type, m.value);
      } else {
        const h = createHash("sha256").update(salt + "|" + m.type + "|" + normalizeForKey(m.type, m.value)).digest("hex").slice(0, 10);
        replacement = "[" + m.type + "_" + h + "]";
      }
      assigned.set(key, replacement);
    }
    summary[m.type] = (summary[m.type] ?? 0) + 1;
    if (input.includeMapping && mapping[replacement] === undefined) mapping[replacement] = m.value;
    out += input.text.slice(cursor, m.start) + replacement;
    entities.push({ type: m.type, replacement, start: m.start, end: m.end });
    cursor = m.end;
  }
  out += input.text.slice(cursor);

  return {
    mode,
    anonymizedText: out,
    totalDetected: matches.length,
    summary,
    entities,
    ...(input.includeMapping ? { mapping } : {}),
    ...(mode === "pseudonymize" ? { pseudonymization: { deterministic: true, salted: input.salt !== undefined, note: "Same value + same salt always yields the same pseudonym. Keep the salt secret; pseudonymised data remains personal data under the GDPR (Recital 26)." } } : {}),
    notice: "Rule-based detection of common EU/DACH identifiers; names and free-text identifiers are not detected. Review results before relying on anonymisation (GDPR Recital 26 requires that re-identification is no longer reasonably possible).",
  };
}

import { resolveMx, resolve4, resolve6 } from "node:dns/promises";
import { isDisposableDomain } from "./disposable.js";

export interface EmailValidateInput {
  email?: string;
  domain?: string;
  checkDns?: boolean;
}

export interface EmailValidateResult {
  input: string;
  kind: "email" | "domain";
  validSyntax: boolean;
  localPart: string | null;
  domain: string | null;
  asciiDomain: string | null;
  roleAddress: boolean;
  role: string | null;
  disposable: boolean;
  typoHint: { suggestedDomain: string; suggestedEmail: string | null; reason: string } | null;
  dns: {
    checked: boolean;
    mx: { exchange: string; priority: number }[];
    hasMx: boolean;
    hasAddress: boolean;
    error: string | null;
  };
  deliverableHint: "likely" | "unlikely" | "unknown";
  warnings: string[];
  notes: string[];
}

const ROLE_LOCALS = new Set([
  "admin", "administrator", "billing", "contact", "help", "info", "jobs", "marketing",
  "noreply", "no-reply", "office", "postmaster", "sales", "support", "webmaster",
  "abuse", "hostmaster", "privacy", "security", "team", "hello", "enquiries", "enquiry",
  "rechnung", "buchhaltung", "office", "kontakt", "datenschutz", "impressum",
]);

const DOMAIN_TYPOS: Record<string, string> = {
  "gmial.com": "gmail.com", "gmal.com": "gmail.com", "gamil.com": "gmail.com", "gnail.com": "gmail.com",
  "gmai.com": "gmail.com", "gmail.co": "gmail.com", "gmail.con": "gmail.com", "gmail.cm": "gmail.com",
  "gmaill.com": "gmail.com", "gmail.om": "gmail.com", "gmail.cim": "gmail.com",
  "hotmial.com": "hotmail.com", "hotmal.com": "hotmail.com", "hotmail.co": "hotmail.com", "hotmail.con": "hotmail.com",
  "outlok.com": "outlook.com", "outllok.com": "outlook.com", "outlook.co": "outlook.com",
  "yahooo.com": "yahoo.com", "yaho.com": "yahoo.com", "yahoo.co": "yahoo.com", "yahoo.con": "yahoo.com",
  "gmx.con": "gmx.net", "gmx.cm": "gmx.net", "web.de.com": "web.de",
};

const LOCAL_RE = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/i;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function toAsciiDomain(domain: string): string | null {
  try {
    const ascii = new URL("http://" + domain).hostname;
    return ascii || null;
  } catch {
    return null;
  }
}

function syntaxEmail(email: string): { ok: boolean; local: string | null; domain: string | null; warnings: string[] } {
  const warnings: string[] = [];
  const trimmed = email.trim();
  if (trimmed.length > 254) return { ok: false, local: null, domain: null, warnings: ["Email exceeds 254 characters"] };
  const at = trimmed.lastIndexOf("@");
  if (at < 1 || at === trimmed.length - 1) return { ok: false, local: null, domain: null, warnings: ["Missing local part or domain"] };
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (local.length > 64) warnings.push("Local part exceeds 64 characters");
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) warnings.push("Local part has invalid dots");
  const localOk = LOCAL_RE.test(local) && !local.startsWith(".") && !local.endsWith(".") && !local.includes("..") && local.length <= 64;
  const ascii = toAsciiDomain(domain);
  const labels = (ascii ?? domain).toLowerCase().split(".");
  const domainOk = !!ascii && labels.length >= 2 && labels.every((l) => DOMAIN_LABEL_RE.test(l)) && !domain.includes("..");
  if (!localOk) warnings.push("Local part failed syntax checks");
  if (!domainOk) warnings.push("Domain failed syntax checks");
  return { ok: localOk && domainOk && warnings.filter((w) => w.includes("failed") || w.includes("Missing") || w.includes("exceeds 254")).length === 0, local, domain, warnings };
}

function syntaxDomain(domain: string): { ok: boolean; ascii: string | null; warnings: string[] } {
  const warnings: string[] = [];
  const d = domain.trim().toLowerCase().replace(/\.$/, "");
  if (!d || d.includes("@") || d.includes("/") || d.includes(" ")) return { ok: false, ascii: null, warnings: ["Not a domain name"] };
  const ascii = toAsciiDomain(d);
  const labels = (ascii ?? d).split(".");
  const ok = !!ascii && labels.length >= 2 && labels.every((l) => DOMAIN_LABEL_RE.test(l));
  if (!ok) warnings.push("Domain failed syntax checks");
  return { ok, ascii, warnings };
}

export interface EmailDnsDeps {
  resolveMx?: typeof resolveMx;
  resolve4?: typeof resolve4;
  resolve6?: typeof resolve6;
}

async function lookupDns(domain: string, deps: EmailDnsDeps): Promise<EmailValidateResult["dns"]> {
  const mxFn = deps.resolveMx ?? resolveMx;
  const aFn = deps.resolve4 ?? resolve4;
  const aaaaFn = deps.resolve6 ?? resolve6;
  try {
    let mx: { exchange: string; priority: number }[] = [];
    try {
      mx = (await mxFn(domain)).map((r) => ({ exchange: r.exchange, priority: r.priority })).sort((a, b) => a.priority - b.priority);
    } catch (e: any) {
      if (e?.code !== "ENODATA" && e?.code !== "ENOTFOUND") throw e;
    }
    let hasAddress = false;
    try { hasAddress = (await aFn(domain)).length > 0; } catch { /* ignore */ }
    if (!hasAddress) {
      try { hasAddress = (await aaaaFn(domain)).length > 0; } catch { /* ignore */ }
    }
    return { checked: true, mx, hasMx: mx.length > 0, hasAddress, error: null };
  } catch (e) {
    return { checked: true, mx: [], hasMx: false, hasAddress: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function validateEmail(input: EmailValidateInput, deps: EmailDnsDeps = {}): Promise<EmailValidateResult> {
  const notes = [
    "No SMTP probe is performed (no RCPT TO / mailbox existence check).",
    "Disposable-domain detection uses a bundled static list and can miss new providers.",
    "DNS results reflect the resolver at request time and are not a delivery guarantee.",
  ];
  const warnings: string[] = [];
  const checkDns = input.checkDns !== false;

  if (input.email && input.domain) warnings.push("Both email and domain were given; email takes precedence.");

  if (input.email) {
    const syn = syntaxEmail(input.email);
    warnings.push(...syn.warnings);
    const ascii = syn.domain ? toAsciiDomain(syn.domain) : null;
    const domain = ascii ?? syn.domain?.toLowerCase() ?? null;
    const local = syn.local;
    const roleLocal = local ? local.split("+")[0]!.toLowerCase() : null;
    const roleAddress = !!(roleLocal && ROLE_LOCALS.has(roleLocal));
    const disposable = domain ? isDisposableDomain(domain) : false;
    let typoHint: EmailValidateResult["typoHint"] = null;
    if (domain && DOMAIN_TYPOS[domain]) {
      const suggestedDomain = DOMAIN_TYPOS[domain]!;
      typoHint = { suggestedDomain, suggestedEmail: local ? local + "@" + suggestedDomain : null, reason: "Common misspelling of a popular mailbox domain" };
    }
    const dns = checkDns && domain && syn.ok ? await lookupDns(domain, deps) : { checked: false, mx: [], hasMx: false, hasAddress: false, error: null };
    if (dns.checked && !dns.hasMx && dns.hasAddress) warnings.push("Domain has A/AAAA records but no MX; some servers still accept mail via the A record.");
    if (dns.checked && !dns.hasMx && !dns.hasAddress) warnings.push("Domain has neither MX nor address records.");
    if (disposable) warnings.push("Domain is on the bundled disposable-mailbox list.");
    if (roleAddress) warnings.push("Local part looks like a role address (info, office, noreply, ...), not a personal mailbox.");
    let deliverableHint: EmailValidateResult["deliverableHint"] = "unknown";
    if (!syn.ok) deliverableHint = "unlikely";
    else if (disposable) deliverableHint = "unlikely";
    else if (dns.checked && (dns.hasMx || dns.hasAddress) && !dns.error) deliverableHint = "likely";
    else if (dns.checked) deliverableHint = "unlikely";
    return {
      input: input.email, kind: "email", validSyntax: syn.ok, localPart: local, domain: syn.domain, asciiDomain: ascii,
      roleAddress, role: roleAddress ? roleLocal : null, disposable, typoHint, dns, deliverableHint, warnings, notes,
    };
  }

  if (input.domain) {
    const syn = syntaxDomain(input.domain);
    warnings.push(...syn.warnings);
    const domain = syn.ascii;
    const disposable = domain ? isDisposableDomain(domain) : false;
    let typoHint: EmailValidateResult["typoHint"] = null;
    if (domain && DOMAIN_TYPOS[domain]) {
      typoHint = { suggestedDomain: DOMAIN_TYPOS[domain]!, suggestedEmail: null, reason: "Common misspelling of a popular mailbox domain" };
    }
    const dns = checkDns && domain && syn.ok ? await lookupDns(domain, deps) : { checked: false, mx: [], hasMx: false, hasAddress: false, error: null };
    if (disposable) warnings.push("Domain is on the bundled disposable-mailbox list.");
    let deliverableHint: EmailValidateResult["deliverableHint"] = "unknown";
    if (!syn.ok || disposable) deliverableHint = "unlikely";
    else if (dns.checked && (dns.hasMx || dns.hasAddress) && !dns.error) deliverableHint = "likely";
    else if (dns.checked) deliverableHint = "unlikely";
    return {
      input: input.domain, kind: "domain", validSyntax: syn.ok, localPart: null, domain: input.domain.trim(), asciiDomain: domain,
      roleAddress: false, role: null, disposable, typoHint, dns, deliverableHint, warnings, notes,
    };
  }

  return {
    input: "", kind: "email", validSyntax: false, localPart: null, domain: null, asciiDomain: null,
    roleAddress: false, role: null, disposable: false, typoHint: null,
    dns: { checked: false, mx: [], hasMx: false, hasAddress: false, error: null },
    deliverableHint: "unknown", warnings: ["Provide 'email' or 'domain'."], notes,
  };
}

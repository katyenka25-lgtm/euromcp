import { ApiError } from "../../core/errors.js";
import { parseEinvoice } from "../einvoice/parser.js";
import { validateIban } from "../vatIban/iban.js";
import { VAT_COUNTRIES } from "../vatIban/vat.js";
import { extractPdfText } from "./pdfText.js";
import { listEmbeddedFiles, pickInvoiceXml, decodeXmlBytes } from "../einvoice/pdfAttachment.js";

export interface ExtractInvoiceInput {
  text?: string;
  pdfBase64?: string;
  xml?: string;
}

export interface FieldHit<T = string> {
  value: T | null;
  confidence: number;
  source: string | null;
}

export interface ExtractedParty {
  name: FieldHit;
  vatId: FieldHit;
  address: FieldHit;
}

export interface ExtractInvoiceResult {
  method: "embedded-xml" | "rules-pdf" | "rules-text";
  invoiceNumber: FieldHit;
  issueDate: FieldHit;
  dueDate: FieldHit;
  currency: FieldHit;
  seller: ExtractedParty;
  buyer: ExtractedParty;
  iban: FieldHit;
  totals: { net: FieldHit<number>; tax: FieldHit<number>; gross: FieldHit<number> };
  vatBreakdown: { rate: number | null; basis: number | null; tax: number | null; confidence: number }[];
  einvoice: unknown | null;
  warnings: string[];
  notes: string[];
  limitations: string[];
}

const LIMITATIONS = [
  "Deterministic rules only: no machine-learning model and no OCR.",
  "Scanned or image-only PDFs cannot be read; supply a text PDF, plain text, or an e-invoice with embedded XML.",
  "Party names and addresses are heuristic and may need human review.",
  "This is not tax, accounting or legal advice.",
];

function hit<T>(value: T | null, confidence: number, source: string | null): FieldHit<T> {
  return { value, confidence: value === null || value === undefined || value === "" ? 0 : confidence, source: value === null || value === undefined || value === "" ? null : source };
}

function parseAmount(raw: string): number | null {
  const s = raw.replace(/\s/g, "").replace(/[€$£]/g, "");
  if (!s) return null;
  let n: number;
  if (/,\d{2}$/.test(s) && s.includes(".")) n = Number(s.replace(/\./g, "").replace(",", "."));
  else if (/,\d{2}$/.test(s)) n = Number(s.replace(",", "."));
  else n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function isoDate(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return s;
  m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if (m) {
    const d = m[1]!.padStart(2, "0");
    const mo = m[2]!.padStart(2, "0");
    return m[3] + "-" + mo + "-" + d;
  }
  m = /^(\d{1,2})[./](\d{1,2})[./](\d{2})$/.exec(s);
  if (m) return "20" + m[3] + "-" + m[2]!.padStart(2, "0") + "-" + m[1]!.padStart(2, "0");
  return null;
}

const VAT_RE = /\b((?:ATU\d{8})|(?:DE\d{9})|(?:HU\d{8})|(?:BE[01]\d{9})|(?:NL\d{9}B\d{2})|(?:FR[A-HJ-NP-Z0-9]{2}\d{9})|(?:IT\d{11})|(?:ES[A-Z0-9]\d{7}[A-Z0-9])|(?:PL\d{10})|(?:CZ\d{8,10})|(?:SK\d{10})|(?:RO\d{2,10})|(?:XI\d{9})|(?:CHE\d{9}(?:MWST|TVA|IVA)?)|(?:[A-Z]{2}[A-Z0-9]{8,12}))\b/g;

function findVatIds(text: string): string[] {
  const out: string[] = [];
  const up = text.toUpperCase();
  let m: RegExpExecArray | null;
  const re = new RegExp(VAT_RE.source, "g");
  while ((m = re.exec(up))) {
    const v = m[1]!;
    const cc = v.slice(0, 2);
    if (VAT_COUNTRIES[cc] || cc === "AT" || cc === "DE" || cc === "HU") {
      if (!out.includes(v)) out.push(v);
    }
  }
  return out;
}

function findIbans(text: string): string[] {
  const out: string[] = [];
  const consider = (cand: string) => {
    const v = validateIban(cand);
    if (v.valid && !out.includes(v.iban)) out.push(v.iban);
  };
  const upper = text.toUpperCase();
  const spaced = upper.match(/\b[A-Z]{2}\d{2}(?:[ \t-]?[A-Z0-9]){11,30}\b/g) ?? [];
  for (const s of spaced) consider(s);
  for (const line of upper.split(/\n+/)) {
    const compact = line.replace(/[^A-Z0-9]/g, "");
    for (let i = 0; i < compact.length - 14; i++) {
      if (!/[A-Z]/.test(compact[i]!) || !/[A-Z]/.test(compact[i + 1]!) || !/\d/.test(compact[i + 2]!) || !/\d/.test(compact[i + 3]!)) continue;
      for (let len = 15; len <= 34 && i + len <= compact.length; len++) consider(compact.slice(i, i + len));
    }
  }
  return out;
}

function firstMatch(text: string, patterns: RegExp[]): { value: string; source: string } | null {
  for (const re of patterns) {
    const m = re.exec(text);
    if (m?.[1]) return { value: m[1].trim(), source: re.source };
  }
  return null;
}

function extractFromText(text: string, method: ExtractInvoiceResult["method"]): ExtractInvoiceResult {
  const warnings: string[] = [];
  const notes = ["Fields were extracted with deterministic regular expressions and checksums (IBAN mod-97, VAT format)."];
  const norm = text.replace(/\u00a0/g, " ");

  const inv = firstMatch(norm, [
    /(?:invoice\s*(?:no\.?|number|#)|rechnungs(?:nummer|nr\.?)|számlaszám|facture\s*n[°o.]?|fattura\s*n\.?|factura\s*n[ºo.]?)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-\/]{1,40})/i,
    /\b((?:INV|RE|RG)[- ]?\d{2,4}[-/]\d{2,6})\b/i,
  ]);
  const issue = firstMatch(norm, [
    /(?:invoice\s*date|rechnungsdatum|számla\s*kelte|date\s*de\s*facture|data\s*fattura|fecha\s*factura|issue\s*date)\s*[:.]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})/i,
  ]);
  const due = firstMatch(norm, [
    /(?:due\s*date|fälligkeitsdatum|zahlbar\s*bis|fizetési\s*határidő|date\s*d['’]échéance|scadenza|fecha\s*de\s*vencimiento)\s*[:.]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})/i,
  ]);
  const currencyHit = firstMatch(norm, [/\b(EUR|USD|HUF|CHF|GBP|CZK|PLN|RON)\b/, /([€])/]);
  let currency = currencyHit?.value === "€" ? "EUR" : currencyHit?.value ?? null;
  if (!currency && /€|eur/i.test(norm)) currency = "EUR";

  const vatIds = findVatIds(norm);
  const ibans = findIbans(norm);

  const netM = firstMatch(norm, [
    /(?:net(?:\s*amount)?|netto(?:betrag)?|nettő|total\s*ht|imponibile|base\s*imponible)\s*[:.]?\s*([0-9][0-9.\s]*[,.][0-9]{2}|[0-9]+)/i,
  ]);
  const taxM = firstMatch(norm, [
    /(?:vat(?:\s*amount)?|ust\.?|mwst\.?|áfa|tva|iva|tax)\s*(?:\d{1,2}\s*%)?\s*[:.]?\s*([0-9][0-9.\s]*[,.][0-9]{2}|[0-9]+)/i,
  ]);
  const grossM = firstMatch(norm, [
    /(?:gross(?:\s*amount)?|brutto(?:betrag)?|bruttó|total\s*(?:ttc|amount|due)?|gesamtbetrag|fizetendő|amount\s*due|zu\s*zahlen)\s*[:.]?\s*([0-9][0-9.\s]*[,.][0-9]{2}|[0-9]+)/i,
  ]);

  const vatBreakdown: ExtractInvoiceResult["vatBreakdown"] = [];
  const rateRe = /(?:vat|ust|mwst|áfa|tva|iva)\s*(\d{1,2}(?:[.,]\d+)?)\s*%/gi;
  let rm: RegExpExecArray | null;
  while ((rm = rateRe.exec(norm))) {
    const rate = Number(rm[1]!.replace(",", "."));
    if (Number.isFinite(rate) && !vatBreakdown.some((v) => v.rate === rate)) {
      vatBreakdown.push({ rate, basis: netM ? parseAmount(netM.value) : null, tax: taxM ? parseAmount(taxM.value) : null, confidence: 0.55 });
    }
  }

  const sellerVat = vatIds[0] ?? null;
  const buyerVat = vatIds[1] ?? null;
  if (vatIds.length > 2) warnings.push("More than two VAT-like identifiers were found; seller/buyer assignment may be wrong.");
  if (!inv) warnings.push("Invoice number was not confidently identified.");
  if (!grossM) warnings.push("Gross total was not confidently identified.");
  if (!ibans.length) warnings.push("No checksum-valid IBAN was found.");

  const issueIso = issue ? isoDate(issue.value) : null;
  const dueIso = due ? isoDate(due.value) : null;

  return {
    method,
    invoiceNumber: hit(inv?.value ?? null, 0.7, inv?.source ?? null),
    issueDate: hit(issueIso, issueIso ? 0.7 : 0, issue?.source ?? null),
    dueDate: hit(dueIso, dueIso ? 0.65 : 0, due?.source ?? null),
    currency: hit(currency, currency ? 0.75 : 0, currencyHit?.source ?? null),
    seller: {
      name: hit<string>(null, 0, null),
      vatId: hit(sellerVat, sellerVat ? 0.8 : 0, sellerVat ? "vat-format" : null),
      address: hit<string>(null, 0, null),
    },
    buyer: {
      name: hit<string>(null, 0, null),
      vatId: hit(buyerVat, buyerVat ? 0.7 : 0, buyerVat ? "vat-format" : null),
      address: hit<string>(null, 0, null),
    },
    iban: hit(ibans[0] ?? null, ibans[0] ? 0.9 : 0, ibans[0] ? "iban-mod97" : null),
    totals: {
      net: hit(netM ? parseAmount(netM.value) : null, netM ? 0.6 : 0, netM?.source ?? null),
      tax: hit(taxM ? parseAmount(taxM.value) : null, taxM ? 0.6 : 0, taxM?.source ?? null),
      gross: hit(grossM ? parseAmount(grossM.value) : null, grossM ? 0.65 : 0, grossM?.source ?? null),
    },
    vatBreakdown,
    einvoice: null,
    warnings,
    notes,
    limitations: LIMITATIONS,
  };
}

function fromEinvoice(parsed: Awaited<ReturnType<typeof parseEinvoice>>): ExtractInvoiceResult {
  const { xml: _x, ...rest } = parsed;
  void _x;
  return {
    method: "embedded-xml",
    invoiceNumber: hit(parsed.invoiceNumber, 0.98, "einvoice-xml"),
    issueDate: hit(parsed.issueDate, 0.98, "einvoice-xml"),
    dueDate: hit(parsed.dueDate, 0.95, "einvoice-xml"),
    currency: hit(parsed.currency, 0.98, "einvoice-xml"),
    seller: {
      name: hit(parsed.seller.name, 0.98, "einvoice-xml"),
      vatId: hit(parsed.seller.vatId, 0.98, "einvoice-xml"),
      address: hit([parsed.seller.street, parsed.seller.postalCode, parsed.seller.city, parsed.seller.country].filter(Boolean).join(", ") || null, 0.9, "einvoice-xml"),
    },
    buyer: {
      name: hit(parsed.buyer.name, 0.98, "einvoice-xml"),
      vatId: hit(parsed.buyer.vatId, 0.98, "einvoice-xml"),
      address: hit([parsed.buyer.street, parsed.buyer.postalCode, parsed.buyer.city, parsed.buyer.country].filter(Boolean).join(", ") || null, 0.9, "einvoice-xml"),
    },
    iban: hit(parsed.payment.iban, parsed.payment.iban ? 0.98 : 0, parsed.payment.iban ? "einvoice-xml" : null),
    totals: {
      net: hit(parsed.totals.net, parsed.totals.net !== null ? 0.98 : 0, "einvoice-xml"),
      tax: hit(parsed.totals.tax, parsed.totals.tax !== null ? 0.98 : 0, "einvoice-xml"),
      gross: hit(parsed.totals.gross, parsed.totals.gross !== null ? 0.98 : 0, "einvoice-xml"),
    },
    vatBreakdown: parsed.taxBreakdown.map((t) => ({ rate: t.rate, basis: t.basis, tax: t.tax, confidence: 0.98 })),
    einvoice: rest,
    warnings: [],
    notes: ["Embedded e-invoice XML was found and parsed with the existing EuroMCP e-invoice parser."],
    limitations: LIMITATIONS,
  };
}

export async function extractInvoice(input: ExtractInvoiceInput): Promise<ExtractInvoiceResult> {
  if (input.xml && input.xml.trim()) {
    const parsed = await parseEinvoice({ xml: input.xml });
    return fromEinvoice(parsed);
  }

  if (input.pdfBase64) {
    const b64 = input.pdfBase64.replace(/^data:[^,]*,/, "").replace(/\s/g, "");
    const bytes = new Uint8Array(Buffer.from(b64, "base64"));
    if (bytes.length < 5 || String.fromCharCode(...bytes.subarray(0, 4)) !== "%PDF") {
      throw new ApiError(422, "invalid_pdf", "pdfBase64 is not a PDF file");
    }
    try {
      const files = await listEmbeddedFiles(bytes);
      const xmlFile = pickInvoiceXml(files);
      if (xmlFile) {
        const parsed = await parseEinvoice({ xml: decodeXmlBytes(xmlFile.bytes) });
        return fromEinvoice(parsed);
      }
    } catch {
      /* fall through to text extraction */
    }
    const extracted = extractPdfText(bytes);
    const result = extractFromText(extracted.text || "", "rules-pdf");
    result.warnings.push(...extracted.warnings);
    if (!extracted.text) result.warnings.push("PDF text extraction returned empty content.");
    return result;
  }

  if (input.text && input.text.trim()) {
    if (input.text.trimStart().startsWith("<")) {
      try {
        const parsed = await parseEinvoice({ xml: input.text });
        return fromEinvoice(parsed);
      } catch {
        /* treat as plain text */
      }
    }
    return extractFromText(input.text, "rules-text");
  }

  throw new ApiError(400, "missing_input", "Provide 'text', 'pdfBase64' or 'xml'");
}

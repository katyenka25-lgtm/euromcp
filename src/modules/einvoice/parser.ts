import { XMLParser } from "fast-xml-parser";
import { ApiError } from "../../core/errors.js";
import { listEmbeddedFiles, pickInvoiceXml, decodeXmlBytes } from "./pdfAttachment.js";

export type EinvoiceStandard = "zugferd-cii" | "ebinterface" | "ubl";

export interface ParsedParty { name: string | null; vatId: string | null; street: string | null; postalCode: string | null; city: string | null; country: string | null; email: string | null }
export interface ParsedInvoice {
  standard: EinvoiceStandard;
  profile: string | null;
  invoiceNumber: string | null;
  typeCode: string | null;
  issueDate: string | null;
  dueDate: string | null;
  currency: string | null;
  seller: ParsedParty;
  buyer: ParsedParty;
  items: { lineId: string | null; description: string | null; quantity: number | null; unit: string | null; unitPrice: number | null; vatRate: number | null; taxCategory: string | null; lineTotal: number | null }[];
  taxBreakdown: { category: string | null; rate: number | null; basis: number | null; tax: number | null }[];
  totals: { net: number | null; tax: number | null; gross: number | null; due: number | null };
  payment: { iban: string | null; bic: string | null; reference: string | null };
  notes: string[];
  source: { kind: "xml" | "pdf"; attachmentName?: string; attachments?: string[] };
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (_name, jpath) => {
    const p = String(jpath);
    return /IncludedSupplyChainTradeLineItem$|ApplicableTradeTax$|IncludedNote$|InvoiceLine$|CreditNoteLine$|TaxSubtotal$|ItemList\.ListLineItem$|(^|\.)Tax\.VAT$|VAT\.Item$|UniversalBankTransaction$|BeneficiaryAccount$|PaymentMeans$|PayeeFinancialAccount$|Note$|TaxTotal$|PartyTaxScheme$/.test(p);
  },
});

type N = any;
const arr = (x: N): N[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
function txt(x: N): string | null {
  if (x === undefined || x === null) return null;
  if (typeof x === "object") {
    if ("#text" in x) return String(x["#text"]);
    return null;
  }
  const s = String(x).trim();
  return s === "" ? null : s;
}
function num(x: N): number | null {
  const s = txt(x);
  if (s === null) return null;
  const n = Number(s.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
function attr(x: N, name: string): string | null {
  if (x && typeof x === "object" && x["@_" + name] !== undefined) return String(x["@_" + name]);
  return null;
}
const r2 = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);

function isoFromCii(x: N): string | null {
  const s = txt(x?.DateTimeString ?? x);
  if (!s) return null;
  if (/^\d{8}$/.test(s)) return s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8);
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1]! : s;
}
function isoDate(x: N): string | null {
  const s = txt(x);
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1]! : s;
}

function ciiParty(p: N): ParsedParty {
  p = p ?? {};
  const a = p.PostalTradeAddress ?? {};
  const regs = arr(p.SpecifiedTaxRegistration);
  const vat = regs.map((r) => r?.ID).find((id) => !attr(id, "schemeID") || attr(id, "schemeID") === "VA") ?? regs[0]?.ID;
  return {
    name: txt(p.Name) ?? txt(p.SpecifiedLegalOrganization?.TradingBusinessName),
    vatId: txt(vat),
    street: [txt(a.LineOne), txt(a.LineTwo)].filter(Boolean).join(", ") || null,
    postalCode: txt(a.PostcodeCode),
    city: txt(a.CityName),
    country: txt(a.CountryID),
    email: txt(p.URIUniversalCommunication?.URIID) ?? txt(arr(p.DefinedTradeContact)[0]?.EmailURIUniversalCommunication?.URIID),
  };
}

function parseCii(root: N): ParsedInvoice {
  const doc = root.ExchangedDocument ?? {};
  const tx = root.SupplyChainTradeTransaction ?? {};
  const agr = tx.ApplicableHeaderTradeAgreement ?? {};
  const del = tx.ApplicableHeaderTradeDelivery ?? {};
  const set = tx.ApplicableHeaderTradeSettlement ?? {};
  const sum = set.SpecifiedTradeSettlementHeaderMonetarySummation ?? {};
  const pm = arr(set.SpecifiedTradeSettlementPaymentMeans)[0] ?? {};
  const acct = pm.PayeePartyCreditorFinancialAccount ?? {};
  const guideline = txt(root.ExchangedDocumentContext?.GuidelineSpecifiedDocumentContextParameter?.ID);
  let profile: string | null = guideline;
  if (guideline) {
    const g = guideline.toLowerCase();
    profile = g.includes("en16931") ? "EN 16931" : g.endsWith(":basic") ? "BASIC" : g.endsWith(":basicwl") ? "BASIC WL" : g.endsWith(":minimum") ? "MINIMUM" : g.endsWith(":extended") ? "EXTENDED" : g.includes("xrechnung") ? "XRECHNUNG" : guideline;
  }
  const items = arr(tx.IncludedSupplyChainTradeLineItem).map((li) => {
    const st = li.SpecifiedLineTradeSettlement ?? {};
    const tax = arr(st.ApplicableTradeTax)[0] ?? {};
    const q = li.SpecifiedLineTradeDelivery?.BilledQuantity;
    return {
      lineId: txt(li.AssociatedDocumentLineDocument?.LineID),
      description: txt(li.SpecifiedTradeProduct?.Name),
      quantity: num(q),
      unit: attr(q, "unitCode"),
      unitPrice: num(li.SpecifiedLineTradeAgreement?.NetPriceProductTradePrice?.ChargeAmount) ?? num(li.SpecifiedLineTradeAgreement?.GrossPriceProductTradePrice?.ChargeAmount),
      vatRate: num(tax.RateApplicablePercent),
      taxCategory: txt(tax.CategoryCode),
      lineTotal: num(st.SpecifiedTradeSettlementLineMonetarySummation?.LineTotalAmount),
    };
  });
  return {
    standard: "zugferd-cii",
    profile,
    invoiceNumber: txt(doc.ID),
    typeCode: txt(doc.TypeCode),
    issueDate: isoFromCii(doc.IssueDateTime),
    dueDate: isoFromCii(arr(set.SpecifiedTradePaymentTerms)[0]?.DueDateDateTime),
    currency: txt(set.InvoiceCurrencyCode),
    seller: ciiParty(agr.SellerTradeParty),
    buyer: ciiParty(agr.BuyerTradeParty),
    items,
    taxBreakdown: arr(set.ApplicableTradeTax).map((t) => ({ category: txt(t.CategoryCode), rate: num(t.RateApplicablePercent), basis: num(t.BasisAmount), tax: num(t.CalculatedAmount) })),
    totals: { net: num(sum.TaxBasisTotalAmount) ?? num(sum.LineTotalAmount), tax: num(sum.TaxTotalAmount), gross: num(sum.GrandTotalAmount), due: num(sum.DuePayableAmount) },
    payment: { iban: txt(acct.IBANID) ?? txt(acct.ProprietaryID), bic: txt(pm.PayeeSpecifiedCreditorFinancialInstitution?.BICID), reference: txt(set.PaymentReference) },
    notes: arr(doc.IncludedNote).map((n) => txt(n?.Content)).filter((s): s is string => !!s),
    source: { kind: "xml" },
  };
}

function ebiParty(p: N): ParsedParty {
  p = p ?? {};
  const a = p.Address ?? {};
  return {
    name: txt(a.Name),
    vatId: txt(p.VATIdentificationNumber),
    street: txt(a.Street),
    postalCode: txt(a.ZIP),
    city: txt(a.Town),
    country: attr(a.Country, "CountryCode") ?? txt(a.Country),
    email: txt(a.Email),
  };
}

function parseEbi(root: N): ParsedInvoice {
  const items: ParsedInvoice["items"] = [];
  for (const list of arr(root.Details?.ItemList)) {
    for (const li of arr(list?.ListLineItem)) {
      const tax = arr(li.TaxItem)[0] ?? {};
      items.push({
        lineId: txt(li.PositionNumber),
        description: txt(li.Description),
        quantity: num(li.Quantity),
        unit: attr(li.Quantity, "Unit"),
        unitPrice: num(li.UnitPrice),
        vatRate: num(tax.TaxPercent),
        taxCategory: attr(tax.TaxPercent, "TaxCategoryCode"),
        lineTotal: num(li.LineItemAmount),
      });
    }
  }
  const taxes: ParsedInvoice["taxBreakdown"] = [];
  for (const v of arr(root.Tax?.VAT)) {
    for (const it of arr(v?.Item)) {
      taxes.push({ category: attr(it.TaxPercent, "TaxCategoryCode"), rate: num(it.TaxPercent), basis: num(it.TaxableAmount), tax: num(it.Amount) });
    }
  }
  const gross = num(root.TotalGrossAmount);
  const net = taxes.length ? r2(taxes.reduce((s, t) => s + (t.basis ?? 0), 0)) : r2(items.reduce((s, it) => s + (it.lineTotal ?? 0), 0));
  const tax = taxes.length ? r2(taxes.reduce((s, t) => s + (t.tax ?? 0), 0)) : gross !== null && net !== null ? r2(gross - net) : null;
  let iban: string | null = null, bic: string | null = null;
  for (const ubt of arr(root.PaymentMethod?.UniversalBankTransaction)) {
    for (const ba of arr(ubt?.BeneficiaryAccount)) {
      iban = iban ?? txt(ba?.IBAN);
      bic = bic ?? txt(ba?.BIC);
    }
  }
  return {
    standard: "ebinterface",
    profile: "ebInterface",
    invoiceNumber: txt(root.InvoiceNumber),
    typeCode: attr(root, "DocumentType"),
    issueDate: isoDate(root.InvoiceDate),
    dueDate: isoDate(arr(root.PaymentConditions)[0]?.DueDate),
    currency: attr(root, "InvoiceCurrency"),
    seller: ebiParty(root.Biller),
    buyer: ebiParty(root.InvoiceRecipient),
    items,
    taxBreakdown: taxes,
    totals: { net, tax, gross, due: num(root.PayableAmount) ?? gross },
    payment: { iban, bic, reference: txt(root.PaymentReference) ?? txt(arr(root.PaymentConditions)[0]?.Comment) },
    notes: [txt(root.Comment), txt(root.TaxExemption)].filter((s): s is string => !!s),
    source: { kind: "xml" },
  };
}

function ublParty(p: N): ParsedParty {
  const party = p?.Party ?? {};
  const a = party.PostalAddress ?? {};
  const pts = arr(party.PartyTaxScheme);
  const vat = pts.map((t) => txt(t?.CompanyID)).find(Boolean) ?? null;
  return {
    name: txt(arr(party.PartyLegalEntity)[0]?.RegistrationName) ?? txt(arr(party.PartyName)[0]?.Name),
    vatId: vat,
    street: [txt(a.StreetName), txt(a.AdditionalStreetName)].filter(Boolean).join(", ") || null,
    postalCode: txt(a.PostalZone),
    city: txt(a.CityName),
    country: txt(a.Country?.IdentificationCode),
    email: txt(party.Contact?.ElectronicMail),
  };
}

function parseUbl(root: N, credit: boolean): ParsedInvoice {
  const lines = arr(credit ? root.CreditNoteLine : root.InvoiceLine);
  const mt = root.LegalMonetaryTotal ?? {};
  const pay = arr(root.PaymentMeans)[0] ?? {};
  const taxes: ParsedInvoice["taxBreakdown"] = [];
  for (const tt of arr(root.TaxTotal)) {
    for (const st of arr(tt?.TaxSubtotal)) {
      taxes.push({ category: txt(st?.TaxCategory?.ID), rate: num(st?.TaxCategory?.Percent), basis: num(st?.TaxableAmount), tax: num(st?.TaxAmount) });
    }
  }
  const taxTotal = arr(root.TaxTotal).map((t) => num(t?.TaxAmount)).find((n) => n !== null) ?? null;
  const cust = txt(root.CustomizationID);
  return {
    standard: "ubl",
    profile: cust ? (cust.toLowerCase().includes("xrechnung") ? "XRECHNUNG" : cust.toLowerCase().includes("en16931") ? "EN 16931" : cust) : null,
    invoiceNumber: txt(root.ID),
    typeCode: txt(credit ? root.CreditNoteTypeCode : root.InvoiceTypeCode),
    issueDate: isoDate(root.IssueDate),
    dueDate: isoDate(root.DueDate) ?? isoDate(arr(root.PaymentTerms)[0]?.PaymentDueDate),
    currency: txt(root.DocumentCurrencyCode),
    seller: ublParty(root.AccountingSupplierParty),
    buyer: ublParty(root.AccountingCustomerParty),
    items: lines.map((li) => {
      const q = credit ? li.CreditedQuantity : li.InvoicedQuantity;
      const cls = arr(li.Item?.ClassifiedTaxCategory)[0] ?? {};
      return {
        lineId: txt(li.ID),
        description: txt(li.Item?.Name) ?? txt(li.Item?.Description),
        quantity: num(q),
        unit: attr(q, "unitCode"),
        unitPrice: num(li.Price?.PriceAmount),
        vatRate: num(cls.Percent),
        taxCategory: txt(cls.ID),
        lineTotal: num(li.LineExtensionAmount),
      };
    }),
    taxBreakdown: taxes,
    totals: { net: num(mt.TaxExclusiveAmount) ?? num(mt.LineExtensionAmount), tax: taxTotal, gross: num(mt.TaxInclusiveAmount), due: num(mt.PayableAmount) },
    payment: { iban: txt(arr(pay.PayeeFinancialAccount)[0]?.ID), bic: txt(arr(arr(pay.PayeeFinancialAccount)[0]?.FinancialInstitutionBranch)[0]?.ID), reference: txt(pay.PaymentID) ?? txt(root.BuyerReference) },
    notes: arr(root.Note).map((n) => txt(n)).filter((s): s is string => !!s),
    source: { kind: "xml" },
  };
}

export function parseInvoiceXml(xml: string): ParsedInvoice {
  const r = parseInvoiceXmlInner(xml);
  if (r.standard === "ebinterface") {
    const m = /ebinterface\.at\/schema\/(\d+)p(\d+)/.exec(xml);
    r.profile = "ebInterface " + (m ? m[1] + "." + m[2] : "?");
  }
  return r;
}

function parseInvoiceXmlInner(xml: string): ParsedInvoice {
  let doc: N;
  try {
    doc = parser.parse(xml.replace(/^\uFEFF/, ""));
  } catch {
    throw new ApiError(422, "invalid_xml", "The XML could not be parsed");
  }
  if (doc?.CrossIndustryInvoice) return parseCii(doc.CrossIndustryInvoice);
  if (doc?.CrossIndustryDocument) {
    throw new ApiError(422, "unsupported_standard", "ZUGFeRD 1.0 (CrossIndustryDocument) is not supported; use ZUGFeRD 2.x / Factur-X");
  }
  if (doc?.Invoice && (doc.Invoice.Biller || doc.Invoice.InvoiceRecipient || Object.keys(doc.Invoice).some((k) => k.startsWith("@_xmlns") && String(doc.Invoice[k]).includes("ebinterface")))) return parseEbi(doc.Invoice);
  if (doc?.Invoice) {
    // UBL Invoice has Invoice root too; distinguish by UBL namespaces / AccountingSupplierParty
    if (doc.Invoice.AccountingSupplierParty || doc.Invoice.LegalMonetaryTotal) return parseUbl(doc.Invoice, false);
  }
  if (doc?.CreditNote) return parseUbl(doc.CreditNote, true);
  throw new ApiError(422, "unknown_einvoice_standard", "Could not detect an e-invoice standard (expected ZUGFeRD/Factur-X CII, ebInterface or UBL)");
}

export interface ParseEinvoiceInput { xml?: string; pdfBase64?: string }

export async function parseEinvoice(input: ParseEinvoiceInput): Promise<ParsedInvoice & { xml: string }> {
  let xml: string;
  let source: ParsedInvoice["source"];
  if (input.pdfBase64) {
    const b64 = input.pdfBase64.replace(/^data:[^,]*,/, "").replace(/\s/g, "");
    const bytes = new Uint8Array(Buffer.from(b64, "base64"));
    if (bytes.length < 5 || String.fromCharCode(...bytes.subarray(0, 4)) !== "%PDF") {
      // maybe the base64 actually contains XML
      const asText = decodeXmlBytes(bytes).trimStart();
      if (asText.startsWith("<")) { const p = parseInvoiceXml(asText); return { ...p, xml: asText }; }
      throw new ApiError(422, "invalid_pdf", "pdfBase64 is not a PDF file");
    }
    let files;
    try {
      files = await listEmbeddedFiles(bytes);
    } catch (e) {
      throw new ApiError(422, "invalid_pdf", "The PDF could not be read: " + (e instanceof Error ? e.message : String(e)));
    }
    const hit = pickInvoiceXml(files);
    if (!hit) throw new ApiError(422, "no_embedded_xml", "No embedded XML invoice found in the PDF", { attachments: files.map((f) => f.name) });
    xml = decodeXmlBytes(hit.bytes);
    source = { kind: "pdf", attachmentName: hit.name, attachments: files.map((f) => f.name) };
  } else if (typeof input.xml === "string" && input.xml.trim()) {
    let s = input.xml;
    if (!s.trimStart().startsWith("<")) {
      const dec = decodeXmlBytes(new Uint8Array(Buffer.from(s.replace(/\s/g, ""), "base64")));
      if (dec.trimStart().startsWith("<")) s = dec;
    }
    xml = s;
    source = { kind: "xml" };
  } else {
    throw new ApiError(400, "missing_input", "Provide either 'xml' or 'pdfBase64'");
  }
  const parsed = parseInvoiceXml(xml);
  return { ...parsed, source, xml };
}

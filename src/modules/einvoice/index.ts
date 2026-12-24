import { ApiError } from "../../core/errors.js";
import { buildModel, money, type GenerateEinvoiceInput, type EinvoiceFormat } from "./model.js";
import { buildCiiXml, buildEbInterfaceXml } from "./xml.js";
import { renderInvoicePdf } from "./pdf.js";
import { embedFacturX, FACTURX_FILENAME } from "./pdfAttachment.js";

export { parseEinvoice } from "./parser.js";
export type { ParsedInvoice } from "./parser.js";

export interface GenerateEinvoiceResult {
  format: EinvoiceFormat;
  filename: string;
  contentType: string;
  profile: string;
  standard: "zugferd-cii" | "ebinterface";
  invoiceNumber: string;
  locale: string;
  currency: string;
  totals: { net: number; tax: number; gross: number };
  taxBreakdown: { category: string; rate: number; basis: number; tax: number }[];
  embeddedXmlFilename?: string;
  pageCount?: number;
  sizeBytes: number;
  xml: string;
  pdfBase64?: string;
  bytes?: Uint8Array;
}

const n = (c: number) => Number(money(c));

export async function generateEinvoice(input: GenerateEinvoiceInput): Promise<GenerateEinvoiceResult> {
  const format: EinvoiceFormat = input.format ?? "zugferd-pdf";
  if (!["zugferd-pdf", "zugferd-xml", "ebinterface-xml"].includes(format)) throw new ApiError(400, "invalid_format", "format must be zugferd-pdf, zugferd-xml or ebinterface-xml");
  const m = buildModel(input);
  const base = (input.filename ?? "invoice-" + m.invoiceNumber).replace(/[^\w.\-]+/g, "_");
  const common = {
    format,
    invoiceNumber: m.invoiceNumber,
    locale: m.locale,
    currency: m.currency,
    totals: { net: n(m.netCents), tax: n(m.taxCents), gross: n(m.grossCents) },
    taxBreakdown: m.taxes.map((t) => ({ category: t.category, rate: t.rate, basis: n(t.basisCents), tax: n(t.taxCents) })),
  };
  if (format === "ebinterface-xml") {
    const xml = buildEbInterfaceXml(m);
    const bytes = new TextEncoder().encode(xml);
    return { ...common, standard: "ebinterface", profile: "ebInterface 6.1", filename: base + ".xml", contentType: "application/xml", sizeBytes: bytes.length, xml, bytes };
  }
  const xml = buildCiiXml(m);
  if (format === "zugferd-xml") {
    const bytes = new TextEncoder().encode(xml);
    return { ...common, standard: "zugferd-cii", profile: "ZUGFeRD 2.x / Factur-X EN 16931 (Comfort)", filename: base + ".xml", contentType: "application/xml", sizeBytes: bytes.length, xml, bytes };
  }
  const plain = await renderInvoicePdf(m);
  const bytes = await embedFacturX(plain.bytes, xml, { invoiceNumber: m.invoiceNumber, seller: m.seller.name, locale: m.locale });
  return {
    ...common,
    standard: "zugferd-cii",
    profile: "ZUGFeRD 2.x / Factur-X EN 16931 (Comfort), PDF with embedded factur-x.xml",
    filename: base + ".pdf",
    contentType: "application/pdf",
    embeddedXmlFilename: FACTURX_FILENAME,
    pageCount: plain.pageCount,
    sizeBytes: bytes.length,
    xml,
    pdfBase64: Buffer.from(bytes).toString("base64"),
    bytes,
  };
}

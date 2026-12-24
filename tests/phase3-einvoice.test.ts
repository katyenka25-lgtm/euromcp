import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { KEYS, makeApp, rest, mcp, mcpToolResult, savePdf, pdfText, pdfFonts } from "./helpers.js";
import { generateEinvoice } from "../src/modules/einvoice/index.js";
import { parseEinvoice } from "../src/modules/einvoice/parser.js";
import { lineCents } from "../src/modules/einvoice/model.js";

const base: any = {
  invoiceNumber: "RE-2026-0042",
  issueDate: "2026-12-23",
  dueDate: "2027-01-06",
  seller: { name: "REM Rein e.U.", street: "Musterstraße 1", postalCode: "1010", city: "Wien", country: "AT", vatId: "ATU12345678" },
  buyer: { name: "Müller & Söhne Größe GmbH", street: "Königsallee 5", postalCode: "40212", city: "Düsseldorf", country: "DE", vatId: "DE123456789" },
  items: [
    { description: "Büroreinigung", quantity: 12, unit: "h", unitPrice: 38.5, vatRate: 20 },
    { description: "Material", quantity: 3, unit: "pcs", unitPrice: 14.9, vatRate: 10 },
  ],
  payment: { iban: "AT61 1904 3002 3457 3201", bic: "BKAUATWW" },
};

function expectRoundTrip(p: any, g: any) {
  expect(p.invoiceNumber).toBe(base.invoiceNumber);
  expect(p.issueDate).toBe(base.issueDate);
  expect(p.dueDate).toBe(base.dueDate);
  expect(p.currency).toBe("EUR");
  expect(p.seller.vatId).toBe("ATU12345678");
  expect(p.buyer.vatId).toBe("DE123456789");
  expect(p.seller.name).toBe(base.seller.name);
  expect(p.buyer.name).toBe(base.buyer.name);
  expect(p.payment.iban).toBe("AT611904300234573201");
  expect(p.payment.bic).toBe("BKAUATWW");
  expect(p.totals.net).toBe(g.totals.net);
  expect(p.totals.tax).toBe(g.totals.tax);
  expect(p.totals.gross).toBe(g.totals.gross);
  expect(p.items.length).toBe(base.items.length);
  p.items.forEach((it: any, i: number) => {
    expect(it.description).toBe(base.items[i].description);
    expect(it.quantity).toBe(base.items[i].quantity);
    expect(it.unitPrice).toBe(base.items[i].unitPrice);
    expect(it.vatRate).toBe(base.items[i].vatRate);
  });
}

describe("Module 5 – e-invoice generation & parsing", () => {
  it("computes totals exactly in cents with mixed VAT 20% + 10%", async () => {
    const g = await generateEinvoice({ ...base, format: "zugferd-xml" });
    // 12*38.5 = 462; 3*14.9 = 44.70; VAT 92.40 + 4.47
    expect(g.totals).toEqual({ net: 506.7, tax: 96.87, gross: 603.57 });
    expect(g.taxBreakdown).toEqual([
      { category: "S", rate: 20, basis: 462, tax: 92.4 },
      { category: "S", rate: 10, basis: 44.7, tax: 4.47 },
    ]);
    expect(lineCents(3, 0.1)).toBe(30);
    expect(lineCents(1, 0.335)).toBe(34);
    const drift = await generateEinvoice({ ...base, format: "zugferd-xml", items: [{ description: "x", quantity: 3, unitPrice: 0.1, vatRate: 20 }] });
    expect(drift.totals).toEqual({ net: 0.3, tax: 0.06, gross: 0.36 });
  });

  it("ZUGFeRD PDF embeds factur-x.xml with AFRelationship Alternative and PDF/A-3 XMP; round trip", async () => {
    const g = await generateEinvoice({ ...base, format: "zugferd-pdf", locale: "de" });
    expect(g.pdfBase64).toBeTruthy();
    const bytes = Buffer.from(g.pdfBase64!, "base64");
    expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
    const raw = bytes.toString("latin1");
    expect(raw).toMatch(/AFRelationship\s*\/Alternative/);
    expect(raw).toContain("/Subtype /text#2Fxml");
    expect(raw).toContain("fx:ConformanceLevel>EN 16931");
    expect(raw).toContain("pdfaid:part>3");
    const file = savePdf("zugferd.pdf", bytes);
    expect(execFileSync("pdfdetach", ["-list", file], { encoding: "utf8" })).toContain("factur-x.xml");
    const p = await parseEinvoice({ pdfBase64: g.pdfBase64 });
    expect(p.standard).toBe("zugferd-cii");
    expect(p.profile).toBe("EN 16931");
    expect(p.source).toMatchObject({ kind: "pdf", attachmentName: "factur-x.xml" });
    expectRoundTrip(p, g);
    expect(p.taxBreakdown.map((t) => [t.rate, t.basis, t.tax])).toEqual([[20, 462, 92.4], [10, 44.7, 4.47]]);
  });

  it("ZUGFeRD XML round trip", async () => {
    const g = await generateEinvoice({ ...base, format: "zugferd-xml" });
    expect(g.xml).toContain("CrossIndustryInvoice");
    expect(g.xml).toContain("urn:cen.eu:en16931:2017");
    const p = await parseEinvoice({ xml: g.xml });
    expect(p.standard).toBe("zugferd-cii");
    expectRoundTrip(p, g);
  });

  it("Austrian ebInterface 6.1 XML structure and round trip", async () => {
    const g = await generateEinvoice({ ...base, format: "ebinterface-xml" });
    for (const tag of ["<eb:Invoice ", "<eb:Biller>", "<eb:InvoiceRecipient>", "<eb:Details>", "<eb:ItemList>", "<eb:Tax>", "<eb:VAT>", "<eb:PaymentMethod>", "<eb:UniversalBankTransaction>", "<eb:IBAN>AT611904300234573201</eb:IBAN>", "<eb:BIC>BKAUATWW</eb:BIC>", "<eb:TotalGrossAmount>603.57</eb:TotalGrossAmount>", "http://www.ebinterface.at/schema/6p1/"]) {
      expect(g.xml).toContain(tag);
    }
    const p = await parseEinvoice({ xml: g.xml });
    expect(p.standard).toBe("ebinterface");
    expect(p.profile).toBe("ebInterface 6.1");
    expectRoundTrip(p, g);
  });

  it("reverse charge 0% uses category AE", async () => {
    const input = { ...base, reverseCharge: true, items: [{ description: "Bauleistung", quantity: 1, unitPrice: 1000, vatRate: 0 }] };
    for (const format of ["zugferd-xml", "ebinterface-xml", "zugferd-pdf"] as const) {
      const g = await generateEinvoice({ ...input, format });
      expect(g.totals).toEqual({ net: 1000, tax: 0, gross: 1000 });
      expect(g.taxBreakdown[0]!.category).toBe("AE");
      const p = format === "zugferd-pdf" ? await parseEinvoice({ pdfBase64: g.pdfBase64 }) : await parseEinvoice({ xml: g.xml });
      expect(p.taxBreakdown[0]!.category).toBe("AE");
      expect(p.items[0]!.taxCategory).toBe("AE");
      expect(p.totals.gross).toBe(1000);
      expect(p.notes.join(" ")).toContain("Reverse charge");
    }
  });

  it("German, Hungarian and Romanian accents survive in XML and PDF", async () => {
    const texts = ["Größe äöüß", "Takarítás őű ŐŰ", "curățenie ăâîșț șț"];
    for (const locale of ["de", "hu", "ro"] as const) {
      const input = { ...base, locale, seller: { ...base.seller, name: "Müller Größe Kft. őű șț" }, items: texts.map((d) => ({ description: d, quantity: 1, unitPrice: 10, vatRate: 20 })) };
      const g = await generateEinvoice({ ...input, format: "zugferd-pdf" });
      for (const t of texts) expect(g.xml).toContain(t);
      const p = await parseEinvoice({ pdfBase64: g.pdfBase64 });
      expect(p.items.map((i) => i.description)).toEqual(texts);
      expect(p.seller.name).toBe("Müller Größe Kft. őű șț");
      const file = savePdf("zugferd-" + locale + ".pdf", Buffer.from(g.pdfBase64!, "base64"));
      const txt = pdfText(file);
      for (const t of texts) expect(txt).toContain(t);
      expect(pdfFonts(file)).toContain("DejaVu");
      const e = await generateEinvoice({ ...input, format: "ebinterface-xml" });
      const pe = await parseEinvoice({ xml: e.xml });
      expect(pe.items.map((i) => i.description)).toEqual(texts);
    }
  });

  it("detects UBL invoices", async () => {
    const ubl = '<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:CustomizationID>urn:cen.eu:en16931:2017</cbc:CustomizationID><cbc:ID>UBL-1</cbc:ID><cbc:IssueDate>2026-12-01</cbc:IssueDate><cbc:DueDate>2026-12-31</cbc:DueDate><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cac:AccountingSupplierParty><cac:Party><cac:PostalAddress><cbc:StreetName>A 1</cbc:StreetName><cbc:CityName>Wien</cbc:CityName><cac:Country><cbc:IdentificationCode>AT</cbc:IdentificationCode></cac:Country></cac:PostalAddress><cac:PartyTaxScheme><cbc:CompanyID>ATU12345678</cbc:CompanyID></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>Seller GmbH</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty><cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Buyer SRL</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty><cac:PaymentMeans><cac:PayeeFinancialAccount><cbc:ID>AT611904300234573201</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans><cac:TaxTotal><cbc:TaxAmount>20.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount>100.00</cbc:TaxableAmount><cbc:TaxAmount>20.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>20</cbc:Percent></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount>120.00</cbc:TaxInclusiveAmount><cbc:PayableAmount>120.00</cbc:PayableAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="HUR">2</cbc:InvoicedQuantity><cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount><cac:Item><cbc:Name>Cleaning</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>20</cbc:Percent></cac:ClassifiedTaxCategory></cac:Item><cac:Price><cbc:PriceAmount>50.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine></Invoice>';
    const p = await parseEinvoice({ xml: ubl });
    expect(p.standard).toBe("ubl");
    expect(p.invoiceNumber).toBe("UBL-1");
    expect(p.seller.vatId).toBe("ATU12345678");
    expect(p.buyer.name).toBe("Buyer SRL");
    expect(p.totals).toMatchObject({ net: 100, tax: 20, gross: 120 });
    expect(p.items[0]).toMatchObject({ description: "Cleaning", quantity: 2, unitPrice: 50, vatRate: 20 });
    expect(p.payment.iban).toBe("AT611904300234573201");
  });

  it("parse errors are clean", async () => {
    await expect(parseEinvoice({})).rejects.toMatchObject({ status: 400 });
    await expect(parseEinvoice({ xml: "<foo/>" })).rejects.toMatchObject({ status: 422 });
    await expect(parseEinvoice({ pdfBase64: Buffer.from("%PDF-1.4 broken").toString("base64") })).rejects.toMatchObject({ status: 422 });
  });
});

describe("Module 5 – REST & MCP", () => {
  it("REST generate (json, ?format=pdf, ?format=xml) and parse round trip", async () => {
    const { call } = await makeApp();
    const r = await rest(call, "/api/v1/einvoice/generate", base, KEYS.pro);
    expect(r.status).toBe(200);
    const g = await r.json();
    expect(g.format).toBe("zugferd-pdf");
    expect(g.bytes).toBeUndefined();

    const raw = await rest(call, "/api/v1/einvoice/generate?format=pdf", base, KEYS.pro);
    expect(raw.headers.get("content-type")).toBe("application/pdf");
    const xml = await rest(call, "/api/v1/einvoice/generate?format=xml", { ...base, format: "ebinterface-xml" }, KEYS.pro);
    expect(xml.headers.get("content-type")).toContain("application/xml");
    expect(await xml.text()).toContain("eb:Invoice");

    const p = await rest(call, "/api/v1/einvoice/parse", { pdfBase64: g.pdfBase64 }, KEYS.pro);
    expect(p.status).toBe(200);
    const pj = await p.json();
    expect(pj.totals.gross).toBe(g.totals.gross);
    expect(pj.xml).toBeUndefined();

    const e = await (await rest(call, "/api/v1/einvoice/generate", { ...base, format: "ebinterface-xml" }, KEYS.pro)).json();
    const pe = await (await rest(call, "/api/v1/einvoice/parse", { xml: e.xml }, KEYS.pro)).json();
    expect(pe.standard).toBe("ebinterface");
    expect(pe.payment.iban).toBe("AT611904300234573201");

    expect((await rest(call, "/api/v1/einvoice/generate", base)).status).toBe(401);
    expect((await rest(call, "/api/v1/einvoice/generate", { ...base, items: [] }, KEYS.pro)).status).toBe(400);
  });

  it("MCP generate_einvoice + parse_einvoice round trip", async () => {
    const { call } = await makeApp();
    const g = mcpToolResult(await (await mcp(call, "tools/call", { name: "generate_einvoice", arguments: { ...base, locale: "hu" } }, KEYS.pro)).json());
    expect(g.pdfBase64).toBeTruthy();
    const p = mcpToolResult(await (await mcp(call, "tools/call", { name: "parse_einvoice", arguments: { pdfBase64: g.pdfBase64 } }, KEYS.pro)).json());
    expect(p.standard).toBe("zugferd-cii");
    expect(p.totals.gross).toBe(603.57);
    const e = mcpToolResult(await (await mcp(call, "tools/call", { name: "generate_einvoice", arguments: { ...base, format: "ebinterface-xml" } }, KEYS.pro)).json());
    const pe = mcpToolResult(await (await mcp(call, "tools/call", { name: "parse_einvoice", arguments: { xml: e.xml } }, KEYS.pro)).json());
    expect(pe.standard).toBe("ebinterface");
    expect(pe.totals).toMatchObject({ net: 506.7, tax: 96.87, gross: 603.57 });
  });

  it("OpenAPI lists all new endpoints", async () => {
    const { call } = await makeApp();
    const spec = await (await call("/api/v1/openapi.json")).json();
    for (const p of ["/api/v1/approvals/create", "/api/v1/approvals/get", "/api/v1/approvals/list", "/api/v1/approvals/cancel", "/api/v1/einvoice/generate", "/api/v1/einvoice/parse"]) {
      expect(spec.paths[p], p).toBeTruthy();
    }
    const health = await (await call("/api/v1/health")).json();
    expect(health.operations.length).toBe(15);
  });
});

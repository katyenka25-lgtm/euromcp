import { z } from "zod";
import { LOCALES } from "./locales.js";
import { ApiError } from "./errors.js";
import { validateIban, IBAN_COUNTRIES } from "../modules/vatIban/iban.js";
import { validateVat, VAT_COUNTRIES } from "../modules/vatIban/vat.js";
import { listHolidays, SUPPORTED_COUNTRIES } from "../modules/deadlines/holidays.js";
import { addBusinessDays, businessDaysBetween, isBusinessDay } from "../modules/deadlines/businessDays.js";
import { calculateNoticePeriod } from "../modules/deadlines/noticePeriod.js";
import { generatePdf } from "../modules/pdfGenerator/index.js";
import { cancelApproval, createApproval, getApproval, listApprovals, type ApprovalDeps } from "../modules/approvals/index.js";
import { generateEinvoice } from "../modules/einvoice/index.js";
import { parseEinvoice } from "../modules/einvoice/parser.js";
import { generateSepaQr } from "../modules/sepaQr/index.js";
import { getEcbRates } from "../modules/ecbVat/rates.js";
import { calculateEuVat, EU_MEMBER_STATES } from "../modules/ecbVat/vatCalc.js";
import { anonymizePii, PII_ENTITY_TYPES } from "../modules/gdpr/anonymize.js";
import { validateEmail } from "../modules/email/validate.js";
import { cleanWebpage } from "../modules/webpage/clean.js";
import { extractInvoice } from "../modules/invoiceExtract/extract.js";

/**
 * Single operation registry consumed by BOTH the REST API and the MCP server,
 * so validation, behaviour and documentation stay identical.
 */
export interface OperationDef<S extends z.ZodObject<any> = z.ZodObject<any>> {
  /** MCP tool name */
  name: string;
  title: string;
  module: "vatIban" | "deadlines" | "pdf" | "account" | "approvals" | "einvoice" | "sepaQr" | "ecbVat" | "gdpr" | "email" | "webpage" | "invoiceExtract";
  /** REST HTTP method (default POST; GET operations take their input from query parameters). */
  restMethod?: "GET" | "POST";
  /** REST path under /api/v1 */
  restPath: string;
  description: string;
  schema: S;
  handler: (input: any, ctx: OperationContext) => Promise<unknown> | unknown;
  readOnly?: boolean;
}

export interface OperationContext {
  auth?: { keyId: string; plan: string; used: number; limit: number; remaining: number; period: string };
  /** Request origin, used to build public approval URLs. */
  origin?: string;
  /** Approval store + email config (module 4). */
  approvals?: ApprovalDeps;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD").describe("Date in YYYY-MM-DD format");
const country = z.string().min(2).max(2).describe("Country code: " + SUPPORTED_COUNTRIES.map((c) => c.code).join(", "));
const region = z.string().max(40).optional().describe("Region/Bundesland code, e.g. AT: W, NÖ, OÖ, ST, K, S, T, V, B; DE: BY, BW, NW, SN ... (optional)");

const party = z.object({
  name: z.string().min(1),
  addressLines: z.array(z.string()).optional(),
  vatId: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  iban: z.string().optional(),
  bic: z.string().optional(),
});

const einvoiceParty = z.object({
  name: z.string().min(1).max(300),
  street: z.string().max(300).optional(),
  addressLines: z.array(z.string().max(300)).max(5).optional(),
  postalCode: z.string().max(20).optional(),
  city: z.string().max(120).optional(),
  country: z.string().length(2).optional().describe("ISO 3166-1 alpha-2 country code, e.g. AT, DE, HU (default AT)"),
  vatId: z.string().max(32).optional().describe("VAT ID / UID, e.g. ATU12345678"),
  email: z.string().max(200).optional(),
});

export const operations: OperationDef[] = [
  {
    name: "validate_iban",
    title: "Validate IBAN",
    module: "vatIban",
    restPath: "/vat-iban/validate-iban",
    description: "Validate an IBAN (EU/EEA + CH/UK) offline: ISO 13616 structure, country-specific length and BBAN format, ISO 7064 mod-97 checksum. Returns formatted IBAN and extracted bank/branch codes (e.g. AT Bankleitzahl, DE BLZ, HU bank+branch).",
    schema: z.object({ iban: z.string().min(1).max(64).describe("IBAN, spaces allowed, e.g. 'AT61 1904 3002 3457 3201'") }),
    handler: ({ iban }) => validateIban(iban),
    readOnly: true,
  },
  {
    name: "validate_vat",
    title: "Validate EU VAT number (VIES/UID)",
    module: "vatIban",
    restPath: "/vat-iban/validate-vat",
    description: "Validate an EU VAT number (UID) format for all 27 EU member states (AT 'ATU'+8 digits, DE 9 digits, HU 8 digits, ...). Optionally performs a live lookup in the free official EU VIES service (checkVies=true) returning registered name/address when disclosed; if VIES is unavailable the result degrades gracefully to the format check.",
    schema: z.object({
      vatNumber: z.string().min(2).max(32).describe("VAT number incl. country prefix, e.g. ATU12345678, DE123456789, HU12345678"),
      countryCode: z.string().length(2).optional().describe("Country code if the VAT number has no prefix"),
      checkVies: z.boolean().optional().describe("Also query the live EU VIES service (default false)"),
    }),
    handler: (input) => validateVat(input),
    readOnly: true,
  },
  {
    name: "list_holidays",
    title: "List public holidays",
    module: "deadlines",
    restPath: "/deadlines/holidays",
    description: "List public holidays for a year in AT (national + 9 Bundesländer), DE (national + 16 Bundesländer), HU, FR, IT, NL, ES, PL, CZ, SK. With a region, regional holidays are included; without a region, national holidays plus a separate list of regional holidays are returned.",
    schema: z.object({
      country,
      year: z.number().int().min(1583).max(4099),
      region,
    }),
    handler: ({ country, year, region }) => listHolidays(country, year, region),
    readOnly: true,
  },
  {
    name: "is_business_day",
    title: "Check business day",
    module: "deadlines",
    restPath: "/deadlines/is-business-day",
    description: "Check whether a date is a business day (not weekend, not public holiday) in a country/region, and return the holiday names if any.",
    schema: z.object({
      date: isoDate,
      country,
      region,
      saturdayIsBusinessDay: z.boolean().optional(),
    }),
    handler: ({ date, country, region, saturdayIsBusinessDay }) => isBusinessDay(date, country, region, { saturdayIsBusinessDay }),
    readOnly: true,
  },
  {
    name: "add_business_days",
    title: "Add business days",
    module: "deadlines",
    restPath: "/deadlines/add-business-days",
    description: "Add (or subtract if negative) N business days to a start date, skipping weekends and public holidays of the given country/region. The start date itself is not counted.",
    schema: z.object({
      startDate: isoDate,
      businessDays: z.number().int().min(-3660).max(3660),
      country,
      region,
      saturdayIsBusinessDay: z.boolean().optional(),
    }),
    handler: ({ startDate, businessDays, country, region, saturdayIsBusinessDay }) =>
      addBusinessDays(startDate, businessDays, country, region, { saturdayIsBusinessDay }),
    readOnly: true,
  },
  {
    name: "business_days_between",
    title: "Count business days between dates",
    module: "deadlines",
    restPath: "/deadlines/business-days-between",
    description: "Count business days between two dates (exclusive of start, inclusive of end by default) for a country/region.",
    schema: z.object({
      startDate: isoDate,
      endDate: isoDate,
      country,
      region,
      inclusive: z.boolean().optional(),
    }),
    handler: ({ startDate, endDate, country, region, inclusive }) => businessDaysBetween(startDate, endDate, country, region, inclusive ?? false),
    readOnly: true,
  },
  {
    name: "calculate_notice_period",
    title: "Calculate notice period / payment deadline",
    module: "deadlines",
    restPath: "/deadlines/notice-period",
    description: "Calculate termination dates and notice deadlines: Austrian AngG (employer by years of service, quarter/month end; employee resignation), ABGB workers, AT/DACH B2B end of month/quarter, German § 622 BGB (employer by tenure, employee 4 weeks to 15th/month end, probation), payment deadlines. Returns target date, earliest period end, last possible send/receipt date (optionally moved to previous business day) and a human-readable explanation (en/de/hu).",
    schema: z.object({
      rule: z.enum([
        "at_angg_employer", "at_angg_employee", "at_abgb", "at_b2b_end_of_month", "at_b2b_end_of_quarter",
        "de_bgb_622_employer", "de_bgb_622_employee", "de_end_of_month", "de_15th_or_end_of_month", "payment_deadline", "custom",
      ]),
      noticeDate: isoDate.describe("Date the notice was received (Zugang); for payment_deadline the invoice date"),
      yearsOfService: z.number().min(0).optional().describe("Completed years of service (employment rules)"),
      probation: z.boolean().optional(),
      noticePeriod: z.object({ value: z.number().int().min(0), unit: z.enum(["days", "weeks", "months"]) }).optional()
        .describe("Agreed notice length; required for B2B, custom and payment_deadline rules"),
      anchor: z.enum(["none", "end_of_month", "end_of_quarter", "fifteenth_or_end_of_month"]).optional(),
      country: country.optional(),
      region,
      adjustToBusinessDay: z.boolean().optional(),
      rollDueDateForward: z.boolean().optional(),
      language: z.enum(LOCALES).optional(),
      locale: z.enum(LOCALES).optional().describe("Language of the explanation: any of the 24 official EU languages (default en)"),
    }),
    handler: (input) => calculateNoticePeriod(input),
    readOnly: true,
  },
  {
    name: "generate_pdf",
    title: "Generate PDF (quote, certificate, document)",
    module: "pdf",
    restPath: "/pdf/generate",
    description: "Generate a professional PDF from JSON using templates: 'quote' (árajánlat/Angebot with line items, discounts, VAT 20/19/0% or reverse charge, totals, validity), 'certificate' (oklevél/Zertifikat, landscape A4) and 'document' (generic B2B letter/summary). Full Unicode support for Hungarian (őű) and German (äöüß) characters. Returns base64 PDF + metadata; REST can also return the raw PDF (responseFormat='pdf' or Accept: application/pdf).",
    schema: z.object({
      template: z.enum(["quote", "certificate", "document"]),
      language: z.enum(LOCALES).optional().describe("Label language: any of the 24 official EU languages (default de)"),
      filename: z.string().max(120).optional(),
      accentColor: z.string().regex(/^#?[0-9a-fA-F]{6}$/).optional(),
      data: z.object({
        // quote
        number: z.string().optional(),
        date: z.string().optional(),
        validUntil: z.string().optional(),
        issuer: z.union([party, z.string()]).optional().describe("Issuer party object (quote/document) or issuer name (certificate)"),
        client: party.optional(),
        items: z.array(z.object({
          description: z.string(),
          quantity: z.number(),
          unit: z.string().optional(),
          unitPrice: z.number(),
          discountPercent: z.number().min(0).max(100).optional(),
        })).optional(),
        currency: z.string().length(3).optional(),
        vatRate: z.number().min(0).max(100).optional(),
        reverseCharge: z.boolean().optional(),
        pricesIncludeVat: z.boolean().optional(),
        intro: z.string().optional(),
        notes: z.string().optional(),
        paymentTerms: z.string().optional(),
        title: z.string().optional(),
        // certificate
        recipient: z.union([z.string(), party]).optional(),
        achievement: z.string().optional(),
        subtitle: z.string().optional(),
        place: z.string().optional(),
        issuerSubtitle: z.string().optional(),
        signatory: z.string().optional(),
        signatoryRole: z.string().optional(),
        secondSignatory: z.string().optional(),
        secondSignatoryRole: z.string().optional(),
        description: z.string().optional(),
        certificateNumber: z.string().optional(),
        // document
        reference: z.string().optional(),
        salutation: z.string().optional(),
        paragraphs: z.array(z.string()).optional(),
        sections: z.array(z.object({ heading: z.string().optional(), paragraphs: z.array(z.string()).optional(), bullets: z.array(z.string()).optional() })).optional(),
        closing: z.string().optional(),
        signatureName: z.string().optional(),
        footer: z.string().optional(),
      }).passthrough(),
    }),
    handler: async (input) => {
      const r = await generatePdf(input);
      const { bytes: _b, ...rest } = r;
      void _b;
      return rest;
    },
  },
  {
    name: "get_usage",
    title: "Get API usage / plan",
    module: "account",
    restPath: "/account/usage",
    description: "Return the current API key's plan, monthly quota, used and remaining calls.",
    schema: z.object({}),
    handler: (_input, ctx) => ctx.auth ?? {},
    readOnly: true,
  },

  // ---------------- Module 4: Human-in-the-Loop approvals ----------------
  {
    name: "create_approval",
    title: "Create approval request (Human-in-the-Loop)",
    module: "approvals",
    restPath: "/approvals/create",
    description: "Create a Human-in-the-Loop approval request before an AI agent performs a sensitive action (payment, sending, deletion...). Returns a unique unguessable approvalUrl for a mobile-friendly 1-click Approve/Reject page (localized in all 24 official EU languages). Optionally emails the approver (if email delivery is configured). Poll get_approval or supply callbackUrl (public https webhook) to receive the decision.",
    schema: z.object({
      title: z.string().min(1).max(200).describe("Short title of the action to approve"),
      summary: z.string().min(1).max(4000).describe("Human-readable explanation of what will happen if approved"),
      details: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional().describe("Structured details shown to the approver, e.g. { amount: '1,250.00 EUR', recipient: '...' }"),
      locale: z.enum(LOCALES).optional().describe("Language of the approval page: any of the 24 official EU languages (default en)"),
      expiresInMinutes: z.number().int().min(1).max(43200).optional().describe("Validity in minutes (default 1440 = 24 h, max 30 days)"),
      callbackUrl: z.string().max(2000).optional().describe("Optional public https webhook that receives a JSON POST when the human decides (localhost/private IPs rejected)"),
      approverEmail: z.string().email().max(200).optional().describe("Optional email address of the human approver"),
    }),
    handler: (input, ctx) => createApproval(input, { origin: ctx.origin, ownerKeyHash: ctx.auth?.keyId, approvals: ctx.approvals }),
  },
  {
    name: "get_approval",
    title: "Get approval status",
    module: "approvals",
    restPath: "/approvals/get",
    description: "Get the current status (pending, approved, rejected, canceled, expired) of an approval created with this API key, including the human's decision note and timestamps. Pending approvals past expiresAt are reported as expired. Also available as GET /api/v1/approvals/{id}.",
    schema: z.object({ id: z.string().min(1).max(80).describe("Approval id returned by create_approval") }),
    handler: (input, ctx) => getApproval(input, { origin: ctx.origin, ownerKeyHash: ctx.auth?.keyId, approvals: ctx.approvals }),
    readOnly: true,
  },
  {
    name: "list_approvals",
    title: "List approvals",
    module: "approvals",
    restPath: "/approvals/list",
    description: "List recent approval requests created with this API key (newest first), optionally filtered by status.",
    schema: z.object({
      status: z.enum(["pending", "approved", "rejected", "canceled", "expired"]).optional(),
      limit: z.number().int().min(1).max(200).optional().describe("Max results (default 50)"),
    }),
    handler: (input, ctx) => listApprovals(input, { origin: ctx.origin, ownerKeyHash: ctx.auth?.keyId, approvals: ctx.approvals }),
    readOnly: true,
  },
  {
    name: "cancel_approval",
    title: "Cancel approval",
    module: "approvals",
    restPath: "/approvals/cancel",
    description: "Cancel a pending approval request created with this API key. The public approval link then shows the request as canceled.",
    schema: z.object({ id: z.string().min(1).max(80) }),
    handler: (input, ctx) => cancelApproval(input, { origin: ctx.origin, ownerKeyHash: ctx.auth?.keyId, approvals: ctx.approvals }),
  },
  // ---------------- Module 5: EU/DACH e-invoices ----------------
  {
    name: "generate_einvoice",
    title: "Generate EU/DACH e-invoice (ZUGFeRD/Factur-X PDF, ZUGFeRD XML, ebInterface 6.1)",
    module: "einvoice",
    restPath: "/einvoice/generate",
    description: "Generate an EU/DACH e-invoice from JSON. format 'zugferd-pdf' (default): human-readable invoice PDF in any of the 24 official EU languages with the EN 16931 Cross Industry Invoice XML (ZUGFeRD 2.x / Factur-X, profile EN 16931/Comfort) embedded as factur-x.xml plus PDF/A-3 XMP metadata; 'zugferd-xml': the CII XML only; 'ebinterface-xml': Austrian ebInterface 6.1 XML. Computes line totals, VAT breakdown per rate (20/19/10/7/0 %, reverse charge category AE, zero Z, exempt E) and totals exactly in cents. Returns base64 PDF + XML + metadata; REST can return the raw PDF/XML with ?format=pdf or ?format=xml.",
    schema: z.object({
      format: z.enum(["zugferd-pdf", "zugferd-xml", "ebinterface-xml"]).optional().describe("Output format (default zugferd-pdf)"),
      locale: z.enum(LOCALES).optional().describe("Language of the PDF layout: any of the 24 official EU languages (default de)"),
      invoiceNumber: z.string().min(1).max(60),
      issueDate: isoDate,
      dueDate: isoDate.optional(),
      deliveryDate: isoDate.optional(),
      currency: z.string().length(3).optional().describe("ISO 4217, default EUR"),
      seller: einvoiceParty,
      buyer: einvoiceParty,
      items: z.array(z.object({
        description: z.string().min(1).max(1000),
        quantity: z.number(),
        unit: z.string().max(20).optional().describe("Unit label, e.g. h, pcs, kg, m2"),
        unitPrice: z.number().describe("Net unit price"),
        vatRate: z.number().min(0).max(100).optional().describe("VAT rate in % (default 20, or 0 when reverseCharge)"),
        taxCategory: z.enum(["S", "AE", "Z", "E"]).optional().describe("EN 16931 VAT category: S standard, AE reverse charge, Z zero rated, E exempt"),
      })).min(1).max(500),
      reverseCharge: z.boolean().optional().describe("Treat 0 % lines as reverse charge (AE)"),
      payment: z.object({
        iban: z.string().max(42).optional(),
        bic: z.string().max(11).optional(),
        reference: z.string().max(140).optional(),
        accountHolder: z.string().max(200).optional(),
      }).optional(),
      buyerReference: z.string().max(140).optional().describe("Buyer reference / Leitweg-ID"),
      note: z.string().max(2000).optional(),
      filename: z.string().max(120).optional(),
      responseFormat: z.enum(["json", "pdf", "xml"]).optional().describe("REST only: 'pdf' or 'xml' returns the raw file"),
    }),
    handler: async (input) => {
      const { bytes: _b, ...meta } = await generateEinvoice(input);
      void _b;
      return meta;
    },
  },
  {
    name: "parse_einvoice",
    title: "Parse e-invoice (ZUGFeRD/Factur-X PDF or XML, ebInterface, UBL)",
    module: "einvoice",
    restPath: "/einvoice/parse",
    description: "Parse an e-invoice into unified structured JSON. Accepts raw XML (xml) or a PDF with an embedded XML invoice (pdfBase64; extracts factur-x.xml, zugferd-invoice.xml, xrechnung.xml or any embedded .xml). Detects ZUGFeRD/Factur-X (UN/CEFACT CII), Austrian ebInterface and UBL (incl. XRechnung UBL) automatically and returns standard, profile, invoice number, dates, currency, seller, buyer, line items, VAT breakdown, totals and payment (IBAN/BIC).",
    schema: z.object({
      xml: z.string().max(5_000_000).optional().describe("Raw e-invoice XML (or base64-encoded XML)"),
      pdfBase64: z.string().max(15_000_000).optional().describe("Base64-encoded PDF containing an embedded XML invoice"),
      includeXml: z.boolean().optional().describe("Include the extracted/raw XML in the response (default false for PDFs, true for XML input)"),
    }),
    handler: async (input) => {
      const r = await parseEinvoice(input);
      const include = input.includeXml ?? !input.pdfBase64;
      if (!include) { const { xml: _x, ...rest } = r; void _x; return rest; }
      return r;
    },
    readOnly: true,
  },
  // ---------------- v2 module 6: EPC / SEPA payment QR ----------------
  {
    name: "generate_sepa_qr",
    title: "Generate EPC / SEPA payment QR code (GiroCode)",
    module: "sepaQr",
    restPath: "/sepa-qr",
    description: "Generate a standard EPC069-12 (version 002, UTF-8, SCT) SEPA Credit Transfer QR code ('GiroCode' / EPC QR) that banking apps can scan to pre-fill a transfer. Validates the beneficiary IBAN (ISO 13616 / mod-97), optional BIC, beneficiary name (max 70 chars), optional EUR amount (0.01-999999999.99), structured ISO 11649 creditor reference (RF...) OR unstructured remittance text (max 140 chars), optional 4-char purpose code. Returns the EPC payload string plus the QR code as SVG and PNG base64 data URL.",
    schema: z.object({
      iban: z.string().min(5).max(64).describe("Beneficiary IBAN, spaces allowed, e.g. 'AT61 1904 3002 3457 3201'"),
      bic: z.string().max(16).optional().describe("Beneficiary BIC (8 or 11 chars), optional in EPC version 002"),
      beneficiaryName: z.string().min(1).max(70).describe("Name of the beneficiary (max 70 characters)"),
      amount: z.number().min(0.01).max(999999999.99).optional().describe("Amount in EUR, 0.01 to 999999999.99, max 2 decimals (optional)"),
      creditorReference: z.string().max(40).optional().describe("Structured ISO 11649 creditor reference, e.g. RF18539007547034 (mutually exclusive with remittanceText)"),
      remittanceText: z.string().max(140).optional().describe("Unstructured remittance information, max 140 characters (e.g. invoice number)"),
      purposeCode: z.string().max(4).optional().describe("ISO 20022 purpose code, 4 characters, e.g. GDDS, SALA"),
      beneficiaryToOriginatorInfo: z.string().max(70).optional().describe("Beneficiary to originator information, max 70 characters"),
      includePng: z.boolean().optional().describe("Include PNG data URL (default true)"),
      includeSvg: z.boolean().optional().describe("Include SVG markup (default true)"),
      size: z.number().int().min(64).max(2048).optional().describe("QR image width in pixels (default 512)"),
    }),
    handler: (input) => generateSepaQr(input),
    readOnly: true,
  },
  // ---------------- v2 module 7: ECB rates & EU VAT calculator ----------------
  {
    name: "get_ecb_exchange_rates",
    title: "Get official ECB euro reference exchange rates",
    module: "ecbVat",
    restPath: "/ecb-rates",
    restMethod: "GET",
    description: "Official euro foreign exchange reference rates published by the European Central Bank (daily feed, 90-day history, full history for older dates). Optional date (YYYY-MM-DD; weekends/holidays fall back to the latest previous publication), base currency (default EUR) and symbols. Supports cross rates between any two ECB currencies (e.g. USD -> HUF) and converts an optional amount. In-memory caching (1 h); if the ECB is unreachable, cached rates are returned with a warning, otherwise a clear 503 error. REST: GET /api/v1/ecb-rates?date=YYYY-MM-DD&base=EUR&symbols=USD,CHF,HUF,GBP.",
    schema: z.object({
      date: isoDate.optional().describe("Reference date YYYY-MM-DD (default: latest publication)"),
      base: z.string().length(3).optional().describe("Base currency, ISO 4217 (default EUR)"),
      symbols: z.union([z.string().max(400), z.array(z.string().length(3)).max(50)]).optional().describe("Target currencies, comma-separated string (REST query) or array, e.g. 'USD,CHF,HUF,GBP' (default: all)"),
      amount: z.union([z.number().min(0), z.string().max(30)]).optional().describe("Amount in the base currency to convert (default 1)"),
    }),
    handler: (input) => getEcbRates(input),
    readOnly: true,
  },
  {
    name: "calculate_eu_vat",
    title: "Calculate EU/DACH VAT & reverse charge",
    module: "ecbVat",
    restPath: "/eu-vat-calc",
    description: "Deterministic EU/DACH VAT and reverse-charge calculator for all 27 EU member states (2026 standard and reduced rates). Converts net <-> gross and determines the VAT treatment from seller country, buyer country, B2B/B2C and optional buyer VAT ID: domestic VAT, intra-EU B2B reverse charge (Art. 196 services / Art. 138 exempt intra-Community supply of goods), export of goods (0 %, Art. 146), services to non-EU customers, or B2C destination VAT via OSS. Returns net, VAT, gross, applied rate, invoice note and the legal basis. Indicative, not tax advice.",
    schema: z.object({
      amount: z.number().min(0).describe("Amount to calculate with"),
      amountType: z.enum(["net", "gross"]).optional().describe("Whether amount is net (default) or gross (incl. VAT)"),
      sellerCountry: z.string().length(2).describe("Seller country, EU member state ISO code, e.g. AT, DE, HU"),
      buyerCountry: z.string().length(2).describe("Buyer country ISO code (EU or non-EU), e.g. DE, CH, US"),
      customerType: z.enum(["B2B", "B2C"]).optional().describe("Default: B2B if buyerVatId is given, otherwise B2C"),
      buyerVatId: z.string().max(32).optional().describe("Buyer EU VAT ID incl. country prefix, e.g. DE123456789 (format-checked)"),
      supplyType: z.enum(["goods", "services", "digital_services"]).optional().describe("goods, services (default) or digital_services (TBE services to consumers)"),
      rateType: z.enum(["standard", "reduced", "reduced2", "super_reduced"]).optional().describe("Rate category of the applicable country (default standard)"),
      vatRate: z.number().min(0).max(30).optional().describe("Explicit VAT rate in %; must be a 2026 rate of the applicable country"),
      ossRegistered: z.boolean().optional().describe("Seller applies destination VAT for intra-EU B2C supplies (OSS / above EUR 10,000 threshold)"),
    }),
    handler: (input) => calculateEuVat(input),
    readOnly: true,
  },
  // ---------------- v2 module 8: GDPR / PII anonymizer ----------------
  {
    name: "anonymize_pii",
    title: "Anonymize personal data (GDPR / PII)",
    module: "gdpr",
    restPath: "/gdpr/anonymize",
    description: "Detect and anonymize common EU/DACH personal data in text: email addresses, IBANs (checksum-validated), EU VAT/UID numbers, phone numbers (AT/DE/EU formats), IPv4/IPv6 addresses, credit card numbers (Luhn-checked), Austrian social security numbers (SVNR, checksum), German tax IDs (Steuer-ID, checksum) and dates of birth (only when a birth-related keyword precedes the date). Modes: 'redact' (numbered placeholders like [EMAIL_1]), 'mask' (partial masking like m***@e******.com), 'pseudonymize' (deterministic salted placeholders). Optional entityTypes filter and includeMapping (replacement -> original, for reversible workflows). Returns a summary count per entity type. Processed locally, nothing stored.",
    schema: z.object({
      text: z.string().max(500_000).describe("Input text to anonymize"),
      mode: z.enum(["redact", "mask", "pseudonymize"]).optional().describe("Anonymization mode (default redact)"),
      entityTypes: z.array(z.enum(PII_ENTITY_TYPES)).max(20).optional().describe("Only anonymize these entity types (default: all)"),
      includeMapping: z.boolean().optional().describe("Include mapping of replacement -> original value (default false)"),
      salt: z.string().max(200).optional().describe("Secret salt for pseudonymize mode (same value + salt => same pseudonym)"),
    }),
    handler: (input) => anonymizePii(input),
    readOnly: true,
  },
  // ---------------- module 9: email & domain validator ----------------
  {
    name: "validate_email",
    title: "Validate email address or domain",
    module: "email",
    restPath: "/email/validate",
    description: "Validate an email address or domain: syntax, optional DNS MX/A/AAAA lookup, disposable-mailbox detection from a bundled static list, role-address detection (info@, office@, noreply@, ...) and common domain typo hints (gmial.com -> gmail.com). No SMTP probing and no mailbox-existence check. Provide email or domain. checkDns defaults to true.",
    schema: z.object({
      email: z.string().min(1).max(254).optional().describe("Email address to validate"),
      domain: z.string().min(1).max(253).optional().describe("Domain to validate when no email is given"),
      checkDns: z.boolean().optional().describe("Look up MX/A/AAAA records (default true)"),
    }),
    handler: (input) => validateEmail(input),
    readOnly: true,
  },
  // ---------------- module 10: AI-friendly webpage cleaner ----------------
  {
    name: "clean_webpage",
    title: "Clean a public webpage to Markdown / text",
    module: "webpage",
    restPath: "/web/clean",
    description: "Fetch a public http(s) URL or accept raw HTML and return the main content as Markdown and/or plain text plus title, description, language and canonical URL. Scripts, styles, nav, footer and aside are stripped. SSRF protections block private, loopback, link-local and metadata addresses, including after redirects and DNS resolution. Timeouts (8 s), size limits (1.5 MB) and a redirect cap apply. JavaScript is not executed.",
    schema: z.object({
      url: z.string().max(2000).optional().describe("Public http(s) URL to fetch"),
      html: z.string().max(1_500_000).optional().describe("Raw HTML to clean without fetching"),
      format: z.enum(["markdown", "text"]).optional().describe("Preferred output (default markdown; text is always included)"),
      includeLinks: z.boolean().optional().describe("Keep hyperlinks in Markdown (default true)"),
    }),
    handler: (input) => cleanWebpage(input),
    readOnly: true,
  },
  // ---------------- module 11: invoice / document to JSON ----------------
  {
    name: "extract_invoice",
    title: "Extract invoice fields to JSON",
    module: "invoiceExtract",
    restPath: "/invoice/extract",
    description: "Extract structured invoice fields (parties, VAT IDs, IBAN, invoice number, dates, totals, currency, VAT breakdown) from ordinary PDF or text documents using deterministic rules. If the PDF contains embedded e-invoice XML (ZUGFeRD/Factur-X, ebInterface, UBL), the existing e-invoice parser is reused. Returns per-field confidence and warnings. No OCR: scanned or image-only PDFs cannot be read. Not tax or accounting advice.",
    schema: z.object({
      text: z.string().max(500_000).optional().describe("Plain invoice text, or raw e-invoice XML"),
      pdfBase64: z.string().max(15_000_000).optional().describe("Base64-encoded PDF (text PDF or e-invoice PDF with embedded XML)"),
      xml: z.string().max(5_000_000).optional().describe("Raw e-invoice XML"),
    }),
    handler: (input) => extractInvoice(input),
    readOnly: true,
  },
];

export function findOperation(name: string): OperationDef | undefined {
  return operations.find((o) => o.name === name);
}

export function findOperationByPath(path: string): OperationDef | undefined {
  return operations.find((o) => o.restPath === path);
}

export function parseInput<T = any>(op: OperationDef, raw: unknown): T {
  const res = op.schema.safeParse(raw ?? {});
  if (!res.success) {
    throw new ApiError(400, "validation_error", "Invalid input for " + op.name, res.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  }
  return res.data as T;
}

export const catalog = { ibanCountries: Object.keys(IBAN_COUNTRIES), vatCountries: Object.keys(VAT_COUNTRIES), holidayCountries: SUPPORTED_COUNTRIES, euVatCountries: EU_MEMBER_STATES };

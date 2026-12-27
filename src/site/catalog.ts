import { operations } from "../core/operations.js";

export const SITE_ORIGIN = "https://euromcp.com";

export interface ToolPage {
  slug: string;
  operation: string;
  module: string;
  restPath: string;
  restMethod: "GET" | "POST";
  example: Record<string, unknown>;
}

export interface ModulePage {
  slug: string;
  module: string;
  tools: string[];
}

export const MODULE_PAGES: ModulePage[] = [
  { slug: "vat-iban", module: "vatIban", tools: ["validate_iban", "validate_vat"] },
  { slug: "e-invoices", module: "einvoice", tools: ["generate_einvoice", "parse_einvoice"] },
  { slug: "pdf", module: "pdf", tools: ["generate_pdf"] },
  { slug: "approvals", module: "approvals", tools: ["create_approval", "get_approval", "list_approvals", "cancel_approval"] },
  { slug: "deadlines", module: "deadlines", tools: ["list_holidays", "is_business_day", "add_business_days", "business_days_between", "calculate_notice_period"] },
  { slug: "sepa-qr", module: "sepaQr", tools: ["generate_sepa_qr"] },
  { slug: "ecb-vat", module: "ecbVat", tools: ["get_ecb_exchange_rates", "calculate_eu_vat"] },
  { slug: "gdpr", module: "gdpr", tools: ["anonymize_pii"] },
  { slug: "email", module: "email", tools: ["validate_email"] },
  { slug: "webpage", module: "webpage", tools: ["clean_webpage"] },
  { slug: "invoice-extract", module: "invoiceExtract", tools: ["extract_invoice"] },
];

const EXAMPLES: Record<string, Record<string, unknown>> = {
  validate_iban: { iban: "AT61 1904 3002 3457 3201" },
  validate_vat: { vatNumber: "ATU12345678", checkVies: false },
  list_holidays: { country: "AT", year: 2026, region: "W" },
  is_business_day: { date: "2026-12-24", country: "AT", region: "W" },
  add_business_days: { startDate: "2026-12-23", businessDays: 5, country: "AT" },
  business_days_between: { startDate: "2026-12-21", endDate: "2026-12-28", country: "HU" },
  calculate_notice_period: { rule: "at_angg_employer", noticeDate: "2026-02-10", yearsOfService: 1, locale: "en" },
  generate_pdf: { template: "quote", language: "de", data: { number: "Q-1", issuer: { name: "Example GmbH" }, client: { name: "Kunde AG" }, items: [{ description: "Service", quantity: 1, unitPrice: 100 }], vatRate: 20 } },
  get_usage: {},
  create_approval: { title: "Approve payment", summary: "Pay invoice RE-2026-0042", locale: "en" },
  get_approval: { id: "apr_example" },
  list_approvals: { status: "pending", limit: 20 },
  cancel_approval: { id: "apr_example" },
  generate_einvoice: { invoiceNumber: "RE-2026-0042", issueDate: "2026-12-23", seller: { name: "Example e.U.", country: "AT" }, buyer: { name: "Buyer GmbH", country: "DE" }, items: [{ description: "Service", quantity: 1, unitPrice: 100, vatRate: 20 }] },
  parse_einvoice: { xml: "<Invoice>...</Invoice>" },
  generate_sepa_qr: { iban: "AT61 1904 3002 3457 3201", beneficiaryName: "Example e.U.", amount: 49.9, remittanceText: "Invoice 2026-001" },
  get_ecb_exchange_rates: { base: "EUR", symbols: "USD,CHF,HUF" },
  calculate_eu_vat: { amount: 100, sellerCountry: "AT", buyerCountry: "DE", customerType: "B2B", buyerVatId: "DE123456789" },
  anonymize_pii: { text: "Contact max@example.com, IBAN AT61 1904 3002 3457 3201", mode: "redact" },
  validate_email: { email: "office@example.com", checkDns: true },
  clean_webpage: { url: "https://euromcp.com/llms.txt", format: "markdown" },
  extract_invoice: { text: "Invoice number: RE-2026-0042\nInvoice date: 2026-12-23\nVAT ID: ATU12345678\nIBAN: AT61 1904 3002 3457 3201\nNet: 100.00\nVAT 20%: 20.00\nGross: 120.00 EUR" },
};

export function toolSlug(name: string): string {
  return name.replace(/_/g, "-");
}

export const TOOL_PAGES: ToolPage[] = operations.map((op) => ({
  slug: toolSlug(op.name),
  operation: op.name,
  module: op.module,
  restPath: "/api/v1" + op.restPath,
  restMethod: op.name === "get_usage" || op.restMethod === "GET" ? "GET" : "POST",
  example: EXAMPLES[op.name] ?? {},
}));

export function findToolPage(slug: string): ToolPage | undefined {
  return TOOL_PAGES.find((t) => t.slug === slug);
}

export function findModulePage(slug: string): ModulePage | undefined {
  return MODULE_PAGES.find((m) => m.slug === slug);
}

export function moduleSlugFor(module: string): string {
  return MODULE_PAGES.find((m) => m.module === module)?.slug ?? module;
}

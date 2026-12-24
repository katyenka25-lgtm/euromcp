import { ApiError } from "../../core/errors.js";
import { isLocale, type Locale } from "../../core/locales.js";

export type TaxCategory = "S" | "AE" | "Z" | "E";
export type EinvoiceFormat = "zugferd-pdf" | "zugferd-xml" | "ebinterface-xml";

export interface InvoicePartyInput {
  name: string;
  street?: string;
  addressLines?: string[];
  postalCode?: string;
  city?: string;
  country?: string;
  vatId?: string;
  email?: string;
  taxNumber?: string;
}

export interface InvoiceItemInput {
  description: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  vatRate?: number;
  /** EN 16931 VAT category: S standard, AE reverse charge, Z zero rated, E exempt. Default: S if rate > 0, else AE when reverseCharge, else Z. */
  taxCategory?: TaxCategory;
}

export interface GenerateEinvoiceInput {
  format?: EinvoiceFormat;
  locale?: Locale;
  invoiceNumber: string;
  issueDate: string;
  dueDate?: string;
  deliveryDate?: string;
  currency?: string;
  seller: InvoicePartyInput;
  buyer: InvoicePartyInput;
  items: InvoiceItemInput[];
  reverseCharge?: boolean;
  payment?: { iban?: string; bic?: string; reference?: string; accountHolder?: string };
  note?: string;
  buyerReference?: string;
  filename?: string;
}

export interface Party {
  name: string;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  country: string;
  vatId: string | null;
  email: string | null;
}

export interface CalcItem {
  lineId: number;
  description: string;
  quantity: number;
  unit: string;
  unitCode: string;
  unitPrice: number;
  vatRate: number;
  taxCategory: TaxCategory;
  lineTotalCents: number;
}

export interface TaxLine { category: TaxCategory; rate: number; basisCents: number; taxCents: number }

export interface InvoiceModel {
  invoiceNumber: string;
  issueDate: string;
  dueDate: string | null;
  deliveryDate: string | null;
  currency: string;
  seller: Party;
  buyer: Party;
  items: CalcItem[];
  taxes: TaxLine[];
  netCents: number;
  taxCents: number;
  grossCents: number;
  payment: { iban: string | null; bic: string | null; reference: string | null; accountHolder: string | null };
  note: string | null;
  buyerReference: string | null;
  reverseCharge: boolean;
  locale: Locale;
}

// integer arithmetic in 1/10000 units to avoid float drift
function scaled(n: number): number {
  return Math.round(n * 10000);
}
/** quantity * unitPrice -> cents, rounded half away from zero. */
export function lineCents(quantity: number, unitPrice: number): number {
  const prod = scaled(quantity) * scaled(unitPrice); // 1e-8
  const cents = prod / 1e6;
  return Math.sign(cents) * Math.round(Math.abs(cents) + 1e-9);
}
export function taxCentsOf(basisCents: number, rate: number): number {
  const v = (basisCents * scaled(rate)) / 100 / 10000;
  return Math.sign(v) * Math.round(Math.abs(v) + 1e-9);
}
export const money = (cents: number) => (cents / 100).toFixed(2);
export const dec = (n: number, digits = 4) => {
  const s = n.toFixed(digits);
  return s.replace(/\.?0+$/, "") || "0";
};

const UNIT_CODES: Record<string, string> = {
  h: "HUR", hr: "HUR", std: "HUR", stunde: "HUR", stunden: "HUR", hour: "HUR", hours: "HUR", óra: "HUR", ore: "HUR",
  day: "DAY", days: "DAY", tag: "DAY", nap: "DAY",
  pcs: "C62", pc: "C62", db: "C62", stk: "C62", stück: "C62", piece: "C62", buc: "C62",
  kg: "KGM", m: "MTR", m2: "MTK", "m²": "MTK", l: "LTR", month: "MON", monat: "MON", hó: "MON",
};
export function unitCode(unit?: string): string {
  if (!unit) return "C62";
  return UNIT_CODES[unit.trim().toLowerCase()] ?? "C62";
}

function normParty(p: InvoicePartyInput, role: string): Party {
  if (!p?.name) throw new ApiError(400, "invalid_invoice", role + ".name is required");
  const street = p.street ?? (p.addressLines?.length ? p.addressLines.join(", ") : null);
  return {
    name: p.name,
    street: street ?? null,
    postalCode: p.postalCode ?? null,
    city: p.city ?? null,
    country: (p.country ?? "AT").toUpperCase(),
    vatId: p.vatId ? p.vatId.replace(/\s/g, "").toUpperCase() : null,
    email: p.email ?? null,
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function buildModel(input: GenerateEinvoiceInput): InvoiceModel {
  if (!input.invoiceNumber) throw new ApiError(400, "invalid_invoice", "invoiceNumber is required");
  if (!DATE_RE.test(input.issueDate ?? "")) throw new ApiError(400, "invalid_invoice", "issueDate must be YYYY-MM-DD");
  if (input.dueDate && !DATE_RE.test(input.dueDate)) throw new ApiError(400, "invalid_invoice", "dueDate must be YYYY-MM-DD");
  if (!Array.isArray(input.items) || input.items.length === 0) throw new ApiError(400, "invalid_invoice", "at least one item is required");
  const reverseCharge = !!input.reverseCharge;

  const items: CalcItem[] = input.items.map((it, i) => {
    if (!it || typeof it.description !== "string" || !Number.isFinite(it.quantity) || !Number.isFinite(it.unitPrice)) {
      throw new ApiError(400, "invalid_invoice", "items[" + i + "] needs description, quantity and unitPrice");
    }
    let rate = it.vatRate ?? (reverseCharge ? 0 : 20);
    let cat: TaxCategory = it.taxCategory ?? (rate > 0 ? "S" : reverseCharge ? "AE" : "Z");
    if (cat !== "S") rate = 0;
    if (cat === "S" && rate <= 0) cat = reverseCharge ? "AE" : "Z";
    return {
      lineId: i + 1,
      description: it.description,
      quantity: it.quantity,
      unit: it.unit ?? "",
      unitCode: unitCode(it.unit),
      unitPrice: it.unitPrice,
      vatRate: rate,
      taxCategory: cat,
      lineTotalCents: lineCents(it.quantity, it.unitPrice),
    };
  });

  const groups = new Map<string, TaxLine>();
  for (const it of items) {
    const k = it.taxCategory + ":" + it.vatRate;
    const g = groups.get(k) ?? { category: it.taxCategory, rate: it.vatRate, basisCents: 0, taxCents: 0 };
    g.basisCents += it.lineTotalCents;
    groups.set(k, g);
  }
  const taxes = [...groups.values()].sort((a, b) => b.rate - a.rate);
  for (const t of taxes) t.taxCents = taxCentsOf(t.basisCents, t.rate);
  const netCents = items.reduce((s, it) => s + it.lineTotalCents, 0);
  const taxCents = taxes.reduce((s, t) => s + t.taxCents, 0);

  return {
    invoiceNumber: input.invoiceNumber,
    issueDate: input.issueDate,
    dueDate: input.dueDate ?? null,
    deliveryDate: input.deliveryDate ?? null,
    currency: (input.currency ?? "EUR").toUpperCase(),
    seller: normParty(input.seller, "seller"),
    buyer: normParty(input.buyer, "buyer"),
    items,
    taxes,
    netCents,
    taxCents,
    grossCents: netCents + taxCents,
    payment: {
      iban: input.payment?.iban ? input.payment.iban.replace(/\s/g, "").toUpperCase() : null,
      bic: input.payment?.bic ? input.payment.bic.replace(/\s/g, "").toUpperCase() : null,
      reference: input.payment?.reference ?? null,
      accountHolder: input.payment?.accountHolder ?? null,
    },
    note: input.note ?? null,
    buyerReference: input.buyerReference ?? null,
    reverseCharge: reverseCharge || taxes.some((t) => t.category === "AE"),
    locale: isLocale(input.locale) ? input.locale : "de",
  };
}

/**
 * Deterministic EU/DACH VAT & reverse-charge calculator (all 27 EU member states, 2026 rates).
 * Indicative calculation aid for invoicing software / AI agents – not tax advice.
 */
import { ApiError } from "../../core/errors.js";
import { validateVatFormat } from "../vatIban/vat.js";

export interface EuVatRates {
  name: string;
  standard: number;
  reduced: number[];
  note?: string;
}

/** VAT rates in force in 2026 (standard + reduced/super-reduced/parking rates). */
export const EU_VAT_RATES: Record<string, EuVatRates> = {
  AT: { name: "Austria", standard: 20, reduced: [13, 10, 4.9], note: "4.9 % reduced rate on certain staple foods since 1 July 2026." },
  BE: { name: "Belgium", standard: 21, reduced: [12, 6] },
  BG: { name: "Bulgaria", standard: 20, reduced: [9] },
  CY: { name: "Cyprus", standard: 19, reduced: [9, 5, 3] },
  CZ: { name: "Czechia", standard: 21, reduced: [12] },
  DE: { name: "Germany", standard: 19, reduced: [7] },
  DK: { name: "Denmark", standard: 25, reduced: [] },
  EE: { name: "Estonia", standard: 24, reduced: [13, 9] },
  EL: { name: "Greece", standard: 24, reduced: [13, 6], note: "Reduced rates apply on certain Aegean islands." },
  ES: { name: "Spain", standard: 21, reduced: [10, 4] },
  FI: { name: "Finland", standard: 25.5, reduced: [13.5, 10], note: "13.5 % reduced rate since 1 January 2026 (previously 14 %)." },
  FR: { name: "France", standard: 20, reduced: [10, 5.5, 2.1] },
  HR: { name: "Croatia", standard: 25, reduced: [13, 5] },
  HU: { name: "Hungary", standard: 27, reduced: [18, 5] },
  IE: { name: "Ireland", standard: 23, reduced: [13.5, 9, 4.8] },
  IT: { name: "Italy", standard: 22, reduced: [10, 5, 4] },
  LT: { name: "Lithuania", standard: 21, reduced: [12, 5] },
  LU: { name: "Luxembourg", standard: 17, reduced: [14, 8, 3] },
  LV: { name: "Latvia", standard: 21, reduced: [12, 5] },
  MT: { name: "Malta", standard: 18, reduced: [7, 5] },
  NL: { name: "Netherlands", standard: 21, reduced: [9] },
  PL: { name: "Poland", standard: 23, reduced: [8, 5] },
  PT: { name: "Portugal", standard: 23, reduced: [13, 6], note: "Madeira and Azores apply lower regional rates." },
  RO: { name: "Romania", standard: 21, reduced: [11], note: "21 % standard / 11 % reduced since 1 August 2025." },
  SE: { name: "Sweden", standard: 25, reduced: [12, 6], note: "6 % temporary reduced rate on foodstuffs 1 April 2026 – 31 December 2027." },
  SI: { name: "Slovenia", standard: 22, reduced: [9.5, 5] },
  SK: { name: "Slovakia", standard: 23, reduced: [19, 5] },
};

export const EU_MEMBER_STATES = Object.keys(EU_VAT_RATES);

export interface EuVatCalcInput {
  amount: number;
  amountType?: "net" | "gross";
  sellerCountry: string;
  buyerCountry: string;
  customerType?: "B2B" | "B2C";
  buyerVatId?: string;
  supplyType?: "goods" | "services" | "digital_services";
  rateType?: "standard" | "reduced" | "reduced2" | "super_reduced";
  vatRate?: number;
  /** Seller charges destination VAT for intra-EU B2C supplies (OSS / above EUR 10,000 distance-selling threshold). */
  ossRegistered?: boolean;
}

function normCountry(c: string, field: string): string {
  let x = (c ?? "").trim().toUpperCase();
  if (x === "GR") x = "EL";
  if (!/^[A-Z]{2}$/.test(x)) throw new ApiError(400, "invalid_country", field + " must be an ISO 3166-1 alpha-2 country code.");
  return x;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON * Math.sign(n || 1) * 100) * 100) / 100;
}

function ratesOf(country: string): number[] {
  const r = EU_VAT_RATES[country]!;
  return [r.standard, ...r.reduced];
}

function pickRate(country: string, input: EuVatCalcInput): { rate: number; category: string } {
  const r = EU_VAT_RATES[country]!;
  if (input.vatRate !== undefined) {
    if (!ratesOf(country).includes(input.vatRate) && input.vatRate !== 0) {
      throw new ApiError(400, "invalid_vat_rate", "vatRate " + input.vatRate + " % is not a VAT rate of " + r.name + " in 2026.", { allowed: ratesOf(country) });
    }
    return { rate: input.vatRate, category: input.vatRate === r.standard ? "standard" : input.vatRate === 0 ? "zero" : "reduced" };
  }
  const t = input.rateType ?? "standard";
  if (t === "standard") return { rate: r.standard, category: "standard" };
  const idx = t === "reduced" ? 0 : t === "reduced2" ? 1 : 2;
  const rate = r.reduced[idx];
  if (rate === undefined) {
    throw new ApiError(400, "invalid_rate_type", r.name + " has no '" + t + "' reduced rate in 2026.", { reducedRates: r.reduced });
  }
  return { rate, category: t };
}

export function calculateEuVat(input: EuVatCalcInput) {
  if (typeof input.amount !== "number" || !Number.isFinite(input.amount) || input.amount < 0) {
    throw new ApiError(400, "invalid_amount", "amount must be a non-negative number.");
  }
  const seller = normCountry(input.sellerCountry, "sellerCountry");
  const buyer = normCountry(input.buyerCountry, "buyerCountry");
  const sellerEu = !!EU_VAT_RATES[seller];
  const buyerEu = !!EU_VAT_RATES[buyer];
  if (!sellerEu) throw new ApiError(400, "unsupported_seller_country", "sellerCountry must be one of the 27 EU member states.", { supported: EU_MEMBER_STATES });

  const amountType = input.amountType ?? "net";
  const supplyType = input.supplyType ?? "services";

  // Buyer VAT ID
  let buyerVat: { vatId: string; formatValid: boolean; countryCode: string | null; errors: string[] } | null = null;
  if (input.buyerVatId && input.buyerVatId.trim()) {
    const v = validateVatFormat(input.buyerVatId, buyer === "GR" ? "EL" : buyer);
    buyerVat = { vatId: v.vatNumber ?? input.buyerVatId, formatValid: v.formatValid, countryCode: v.countryCode ?? null, errors: v.errors ?? [] };
    if (!v.formatValid) throw new ApiError(400, "invalid_buyer_vat_id", "buyerVatId has an invalid EU VAT number format.", { errors: v.errors });
    const vc = buyerVat.countryCode === "GR" ? "EL" : buyerVat.countryCode;
    if (vc && buyerEu && vc !== buyer) {
      throw new ApiError(400, "buyer_vat_id_country_mismatch", "buyerVatId country prefix " + vc + " does not match buyerCountry " + buyer + ".");
    }
  }
  const customerType = input.customerType ?? (buyerVat ? "B2B" : "B2C");

  type Treatment = "domestic" | "intra_eu_b2b_reverse_charge" | "intra_eu_b2b_no_vat_id" | "intra_eu_b2c_origin" | "intra_eu_b2c_oss_destination" | "export_goods" | "services_outside_eu";
  let treatment: Treatment;
  let taxCountry: string | null; // country whose VAT applies (null = no VAT charged)
  let legalBasis: string;
  let invoiceNote: string;
  const notes: string[] = [];

  if (seller === buyer) {
    treatment = "domestic";
    taxCountry = seller;
    legalBasis = "Art. 31 (goods) / Art. 43–45 (services) Directive 2006/112/EC: domestic supply, VAT of " + EU_VAT_RATES[seller]!.name + " applies.";
    invoiceNote = "";
  } else if (!buyerEu) {
    if (supplyType === "goods") {
      treatment = "export_goods";
      taxCountry = null;
      legalBasis = "Art. 146(1)(a) Directive 2006/112/EC: export of goods to a third country/territory is exempt (0 %).";
      invoiceNote = "Export – exempt from VAT (Art. 146 Directive 2006/112/EC).";
    } else {
      treatment = "services_outside_eu";
      taxCountry = null;
      legalBasis = customerType === "B2B"
        ? "Art. 44 Directive 2006/112/EC: B2B services are taxed where the customer is established (outside the EU) – not subject to EU VAT."
        : "Art. 45 Directive 2006/112/EC (general rule): B2C services taxed where the supplier is established; exceptions (Art. 58, 59) may apply – check the specific service.";
      invoiceNote = "Not subject to EU VAT – place of supply outside the EU.";
      if (customerType === "B2C") { taxCountry = seller; treatment = "domestic"; legalBasis = "Art. 45 Directive 2006/112/EC: B2C services are generally taxed where the supplier is established (" + EU_VAT_RATES[seller]!.name + "). Exceptions for certain services supplied to non-EU customers (Art. 59) may apply."; invoiceNote = ""; }
    }
  } else if (customerType === "B2B") {
    if (buyerVat) {
      treatment = "intra_eu_b2b_reverse_charge";
      taxCountry = null;
      if (supplyType === "goods") {
        legalBasis = "Art. 138(1) Directive 2006/112/EC: intra-Community supply of goods to a taxable person identified for VAT in another member state is exempt (0 %); the buyer accounts for VAT on the intra-Community acquisition (Art. 2(1)(b), Art. 200).";
        invoiceNote = "Intra-Community supply – exempt from VAT (Art. 138 Directive 2006/112/EC).";
      } else {
        legalBasis = "Art. 196 Directive 2006/112/EC: reverse charge – for B2B services under Art. 44 supplied to a taxable person in another member state, the customer is liable for VAT.";
        invoiceNote = "Reverse charge – VAT to be accounted for by the recipient (Art. 196 Directive 2006/112/EC).";
      }
      notes.push("The supplier should verify the buyer's VAT ID in VIES and keep proof of transport for goods. Both parties' VAT IDs must appear on the invoice, and the supply must be reported in the EC Sales List (Zusammenfassende Meldung).");
    } else {
      treatment = "intra_eu_b2b_no_vat_id";
      taxCountry = seller;
      legalBasis = "B2B customer without a valid VAT ID of another member state: the intra-EU exemption / reverse charge cannot be applied on this basis, so the seller's domestic VAT (" + EU_VAT_RATES[seller]!.name + ") is charged. Provide buyerVatId to apply reverse charge.";
      invoiceNote = "";
    }
  } else {
    const destination = supplyType === "digital_services" || input.ossRegistered === true;
    if (destination) {
      treatment = "intra_eu_b2c_oss_destination";
      taxCountry = buyer;
      legalBasis = supplyType === "digital_services"
        ? "Art. 58 Directive 2006/112/EC: telecommunications, broadcasting and electronically supplied services to non-taxable persons are taxed in the consumer's member state (reportable via the One-Stop Shop, Art. 369a ff.)."
        : "Art. 33(a) Directive 2006/112/EC: intra-Community distance sales of goods (and certain services) are taxed in the destination member state once the EU-wide EUR 10,000 threshold is exceeded or the seller opts in (OSS).";
      invoiceNote = "";
    } else {
      treatment = "intra_eu_b2c_origin";
      taxCountry = seller;
      legalBasis = "B2C supply to a consumer in another member state: VAT of the seller's member state (" + EU_VAT_RATES[seller]!.name + ") applies, unless the EU-wide EUR 10,000 threshold for distance sales / TBE services is exceeded or OSS is used (then destination VAT; set ossRegistered=true).";
      invoiceNote = "";
    }
  }

  let appliedRate = 0;
  let rateCategory = "zero";
  if (taxCountry) {
    const p = pickRate(taxCountry, input);
    appliedRate = p.rate;
    rateCategory = p.category;
  }

  let net: number, vat: number, gross: number;
  if (amountType === "gross") {
    gross = round2(input.amount);
    net = round2(gross / (1 + appliedRate / 100));
    vat = round2(gross - net);
  } else {
    net = round2(input.amount);
    vat = round2(net * appliedRate / 100);
    gross = round2(net + vat);
  }

  // Informational: VAT the buyer self-assesses under reverse charge / acquisition.
  let buyerSelfAssessment: { country: string; rate: number; vat: number } | null = null;
  if (treatment === "intra_eu_b2b_reverse_charge") {
    const p = pickRate(buyer, input);
    buyerSelfAssessment = { country: buyer, rate: p.rate, vat: round2(net * p.rate / 100) };
  }

  const tc = taxCountry ? EU_VAT_RATES[taxCountry]! : null;
  return {
    treatment,
    sellerCountry: seller,
    buyerCountry: buyer,
    customerType,
    supplyType,
    buyerVatId: buyerVat,
    taxCountry,
    vatRate: appliedRate,
    rateCategory,
    currency: "EUR",
    amountType,
    net,
    vat,
    gross,
    reverseCharge: treatment === "intra_eu_b2b_reverse_charge",
    buyerSelfAssessment,
    invoiceNote: invoiceNote || null,
    legalBasis,
    notes,
    rates: tc ? { country: taxCountry, standard: tc.standard, reduced: tc.reduced, ...(tc.note ? { note: tc.note } : {}) } : null,
    ratesYear: 2026,
    disclaimer: "Indicative calculation based on 2026 standard/reduced VAT rates and the general place-of-supply rules of Directive 2006/112/EC. Special rules (e.g. immovable property, events, passenger transport, exemptions, small-business schemes) are not covered. Not tax advice.",
  };
}

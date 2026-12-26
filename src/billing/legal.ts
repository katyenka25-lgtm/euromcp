import { ApiError } from "../core/errors.js";

/** Versions of the legal texts accepted via the confirmation checkbox (AGB 3.1/3.2, AVV 1.2). */
export const TERMS_VERSION = "2.1";
export const DPA_VERSION = "1.1";

export function isAccepted(v: unknown): boolean {
  return v === true || v === "true" || v === "on" || v === 1;
}

/** Throws 400 unless the customer actively ticked the AGB + AVV confirmation box. */
export function requireAcceptance(body: any): void {
  if (!isAccepted(body?.acceptedTerms)) {
    throw new ApiError(400, "terms_not_accepted", "Please accept the Terms of Service (AGB 2.1) and the Data Processing Agreement (AVV 1.1) by ticking the confirmation box ('acceptedTerms': true).", {
      terms: "https://euromcp.com/terms", privacy: "https://euromcp.com/privacy", dpa: "https://euromcp.com/dpa", termsVersion: TERMS_VERSION, dpaVersion: DPA_VERSION,
    });
  }
}

export function parseCompanyName(v: unknown): string {
  const s = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (s.length < 2 || s.length > 200) throw new ApiError(400, "company_name_required", "Paid plans require 'companyName' (2-200 characters).");
  return s;
}

/** EU VAT ID: 2-letter country prefix (incl. XI, EL) followed by 2-13 letters/digits. */
export function parseVatId(v: unknown): string {
  const s = typeof v === "string" ? v.toUpperCase().replace(/[\s.\-]/g, "") : "";
  if (!/^[A-Z]{2}[A-Z0-9]{2,13}$/.test(s)) throw new ApiError(400, "vat_id_required", "Paid plans require a valid 'vatId' (EU VAT / UID number, e.g. ATU12345678).");
  return s;
}

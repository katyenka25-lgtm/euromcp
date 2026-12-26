/**
 * EPC / SEPA payment QR (EPC069-12 "Quick Response Code – Guidelines to Enable the
 * Data Capture for the Initiation of a SEPA Credit Transfer", version 002, UTF-8, SCT),
 * also known as GiroCode. Builds the payload and renders it as SVG and PNG data URL.
 */
import QRCode from "qrcode";
import { ApiError } from "../../core/errors.js";
import { validateIban } from "../vatIban/iban.js";

export interface SepaQrInput {
  iban: string;
  bic?: string;
  beneficiaryName: string;
  amount?: number;
  creditorReference?: string;
  remittanceText?: string;
  purposeCode?: string;
  beneficiaryToOriginatorInfo?: string;
  /** Include PNG output (default true). */
  includePng?: boolean;
  /** Include SVG output (default true). */
  includeSvg?: boolean;
  /** QR pixel width for PNG (default 512). */
  size?: number;
}

/** ISO 11649 creditor reference: RF + 2 check digits + up to 21 alphanumerics, mod-97 == 1. */
export function isValidCreditorReference(ref: string): boolean {
  const r = ref.replace(/\s+/g, "").toUpperCase();
  if (!/^RF\d{2}[A-Z0-9]{1,21}$/.test(r)) return false;
  const rearranged = r.slice(4) + r.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) rem = (rem * 10 + (code - 48)) % 97;
    else rem = (rem * 100 + (code - 55)) % 97;
  }
  return rem === 1;
}

const BIC_RE = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
const PURPOSE_RE = /^[A-Z0-9]{1,4}$/;

function clean(s: string): string {
  return s.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

function byteLen(s: string): number {
  return new TextEncoder().encode(s).length;
}

export function buildEpcPayload(input: SepaQrInput): { payload: string; iban: string; bic: string; name: string; amount: number | null; creditorReference: string | null; remittanceText: string | null; purposeCode: string | null; info: string | null } {
  const ibanRes = validateIban(input.iban ?? "");
  if (!ibanRes.valid) {
    throw new ApiError(400, "invalid_iban", "Invalid beneficiary IBAN.", { iban: ibanRes.iban, errors: ibanRes.errors });
  }
  const bic = (input.bic ?? "").replace(/\s+/g, "").toUpperCase();
  if (bic && !BIC_RE.test(bic)) throw new ApiError(400, "invalid_bic", "BIC must be 8 or 11 characters (ISO 9362), e.g. BKAUATWW or BKAUATWWXXX.");

  const name = clean(input.beneficiaryName ?? "");
  if (!name) throw new ApiError(400, "invalid_beneficiary", "beneficiaryName is required.");
  if ([...name].length > 70) throw new ApiError(400, "invalid_beneficiary", "beneficiaryName must be at most 70 characters.");

  let amount: number | null = null;
  if (input.amount !== undefined && input.amount !== null) {
    const a = input.amount;
    if (typeof a !== "number" || !Number.isFinite(a) || a < 0.01 || a > 999999999.99) {
      throw new ApiError(400, "invalid_amount", "amount must be between 0.01 and 999999999.99 EUR.");
    }
    if (Math.abs(a * 100 - Math.round(a * 100)) > 1e-6) throw new ApiError(400, "invalid_amount", "amount must have at most 2 decimal places.");
    amount = Math.round(a * 100) / 100;
  }

  let creditorReference: string | null = null;
  if (input.creditorReference !== undefined && input.creditorReference !== "") {
    creditorReference = input.creditorReference.replace(/\s+/g, "").toUpperCase();
    if (!isValidCreditorReference(creditorReference)) {
      throw new ApiError(400, "invalid_creditor_reference", "creditorReference must be a valid ISO 11649 reference: 'RF' + 2 check digits + up to 21 letters/digits (mod-97 check).");
    }
  }
  let remittanceText: string | null = null;
  if (input.remittanceText !== undefined && input.remittanceText !== "") {
    remittanceText = clean(input.remittanceText);
    if ([...remittanceText].length > 140) throw new ApiError(400, "invalid_remittance", "remittanceText must be at most 140 characters.");
  }
  if (creditorReference && remittanceText) {
    throw new ApiError(400, "remittance_conflict", "Use either creditorReference (structured) or remittanceText (unstructured), not both (EPC069-12).");
  }

  let purposeCode: string | null = null;
  if (input.purposeCode) {
    purposeCode = input.purposeCode.trim().toUpperCase();
    if (!PURPOSE_RE.test(purposeCode)) throw new ApiError(400, "invalid_purpose_code", "purposeCode must be 1-4 letters/digits (ISO 20022 external purpose code, e.g. GDDS, SALA, INTC).");
  }
  let info: string | null = null;
  if (input.beneficiaryToOriginatorInfo) {
    info = clean(input.beneficiaryToOriginatorInfo);
    if ([...info].length > 70) throw new ApiError(400, "invalid_info", "beneficiaryToOriginatorInfo must be at most 70 characters.");
  }

  const lines = [
    "BCD",
    "002",
    "1",
    "SCT",
    bic,
    name,
    ibanRes.iban,
    amount === null ? "" : "EUR" + amount.toFixed(2),
    purposeCode ?? "",
    creditorReference ?? "",
    remittanceText ?? "",
    info ?? "",
  ];
  // Trailing empty elements may be omitted.
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const payload = lines.join("\n");
  if (byteLen(payload) > 331) throw new ApiError(400, "payload_too_long", "EPC payload exceeds 331 bytes.");
  return { payload, iban: ibanRes.iban, bic, name, amount, creditorReference, remittanceText, purposeCode, info };
}

export async function generateSepaQr(input: SepaQrInput) {
  const p = buildEpcPayload(input);
  const size = input.size ?? 512;
  const opts = { errorCorrectionLevel: "M" as const, margin: 4 };
  const includeSvg = input.includeSvg ?? true;
  const includePng = input.includePng ?? true;
  const svg = includeSvg ? await QRCode.toString(p.payload, { ...opts, type: "svg", width: size }) : undefined;
  const pngDataUrl = includePng ? await QRCode.toDataURL(p.payload, { ...opts, width: size }) : undefined;
  return {
    standard: "EPC069-12",
    version: "002",
    characterSet: "UTF-8",
    identification: "SCT",
    payload: p.payload,
    payloadBytes: byteLen(p.payload),
    beneficiaryName: p.name,
    iban: p.iban,
    bic: p.bic || null,
    amount: p.amount,
    currency: "EUR",
    creditorReference: p.creditorReference,
    remittanceText: p.remittanceText,
    purposeCode: p.purposeCode,
    beneficiaryToOriginatorInfo: p.info,
    errorCorrectionLevel: "M",
    ...(svg !== undefined ? { svg } : {}),
    ...(pngDataUrl !== undefined ? { pngDataUrl } : {}),
  };
}

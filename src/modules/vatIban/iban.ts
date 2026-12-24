/**
 * IBAN validation: ISO 13616 structure + ISO 7064 mod-97-10 checksum,
 * country-specific lengths for EU/EEA + CH/UK, bank/branch extraction.
 */

interface IbanCountry {
  name: string;
  length: number;
  /** BBAN structure in SWIFT registry notation, e.g. "5!n11!n" */
  bban: string;
  /** [start, length] of bank code within BBAN (0-based), if standard */
  bank?: [number, number];
  /** [start, length] of branch code within BBAN, if standard */
  branch?: [number, number];
  group: "EU" | "EEA" | "OTHER";
}

export const IBAN_COUNTRIES: Record<string, IbanCountry> = {
  AT: { name: "Austria", length: 20, bban: "5!n11!n", bank: [0, 5], group: "EU" },
  BE: { name: "Belgium", length: 16, bban: "3!n7!n2!n", bank: [0, 3], group: "EU" },
  BG: { name: "Bulgaria", length: 22, bban: "4!a4!n2!n8!c", bank: [0, 4], branch: [4, 4], group: "EU" },
  HR: { name: "Croatia", length: 21, bban: "7!n10!n", bank: [0, 7], group: "EU" },
  CY: { name: "Cyprus", length: 28, bban: "3!n5!n16!c", bank: [0, 3], branch: [3, 5], group: "EU" },
  CZ: { name: "Czechia", length: 24, bban: "4!n6!n10!n", bank: [0, 4], group: "EU" },
  DK: { name: "Denmark", length: 18, bban: "4!n9!n1!n", bank: [0, 4], group: "EU" },
  EE: { name: "Estonia", length: 20, bban: "2!n2!n11!n1!n", bank: [0, 2], group: "EU" },
  FI: { name: "Finland", length: 18, bban: "3!n11!n", bank: [0, 3], group: "EU" },
  FR: { name: "France", length: 27, bban: "5!n5!n11!c2!n", bank: [0, 5], branch: [5, 5], group: "EU" },
  DE: { name: "Germany", length: 22, bban: "8!n10!n", bank: [0, 8], group: "EU" },
  GR: { name: "Greece", length: 27, bban: "3!n4!n16!c", bank: [0, 3], branch: [3, 4], group: "EU" },
  HU: { name: "Hungary", length: 28, bban: "3!n4!n1!n15!n1!n", bank: [0, 3], branch: [3, 4], group: "EU" },
  IE: { name: "Ireland", length: 22, bban: "4!a6!n8!n", bank: [0, 4], branch: [4, 6], group: "EU" },
  IT: { name: "Italy", length: 27, bban: "1!a5!n5!n12!c", bank: [1, 5], branch: [6, 5], group: "EU" },
  LV: { name: "Latvia", length: 21, bban: "4!a13!c", bank: [0, 4], group: "EU" },
  LT: { name: "Lithuania", length: 20, bban: "5!n11!n", bank: [0, 5], group: "EU" },
  LU: { name: "Luxembourg", length: 20, bban: "3!n13!c", bank: [0, 3], group: "EU" },
  MT: { name: "Malta", length: 31, bban: "4!a5!n18!c", bank: [0, 4], branch: [4, 5], group: "EU" },
  NL: { name: "Netherlands", length: 18, bban: "4!a10!n", bank: [0, 4], group: "EU" },
  PL: { name: "Poland", length: 28, bban: "8!n16!n", bank: [0, 3], branch: [3, 4], group: "EU" },
  PT: { name: "Portugal", length: 25, bban: "4!n4!n11!n2!n", bank: [0, 4], branch: [4, 4], group: "EU" },
  RO: { name: "Romania", length: 24, bban: "4!a16!c", bank: [0, 4], group: "EU" },
  SK: { name: "Slovakia", length: 24, bban: "4!n6!n10!n", bank: [0, 4], group: "EU" },
  SI: { name: "Slovenia", length: 19, bban: "5!n8!n2!n", bank: [0, 2], branch: [2, 3], group: "EU" },
  ES: { name: "Spain", length: 24, bban: "4!n4!n1!n1!n10!n", bank: [0, 4], branch: [4, 4], group: "EU" },
  SE: { name: "Sweden", length: 24, bban: "3!n16!n1!n", bank: [0, 3], group: "EU" },
  IS: { name: "Iceland", length: 26, bban: "4!n2!n6!n10!n", bank: [0, 4], branch: [4, 2], group: "EEA" },
  LI: { name: "Liechtenstein", length: 21, bban: "5!n12!c", bank: [0, 5], group: "EEA" },
  NO: { name: "Norway", length: 15, bban: "4!n6!n1!n", bank: [0, 4], group: "EEA" },
  CH: { name: "Switzerland", length: 21, bban: "5!n12!c", bank: [0, 5], group: "OTHER" },
  GB: { name: "United Kingdom", length: 22, bban: "4!a6!n8!n", bank: [0, 4], branch: [4, 6], group: "OTHER" },
};

export interface IbanValidationResult {
  input: string;
  iban: string;
  formatted: string;
  valid: boolean;
  countryCode: string | null;
  countryName: string | null;
  checkDigits: string | null;
  bban: string | null;
  bankCode: string | null;
  branchCode: string | null;
  accountNumber: string | null;
  checks: {
    structure: boolean;
    countrySupported: boolean;
    length: boolean;
    checksum: boolean;
    bbanFormat: boolean;
  };
  errors: string[];
}

export function normalizeIban(input: string): string {
  return (input ?? "").replace(/[\s\u00A0-]+/g, "").toUpperCase();
}

export function formatIban(iban: string): string {
  return iban.replace(/(.{4})/g, "$1 ").trim();
}

/** ISO 7064 mod-97-10: returns true if rearranged IBAN mod 97 == 1. */
export function ibanMod97Valid(iban: string): boolean {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      remainder = (remainder * 100 + (code - 55)) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

/** Expand SWIFT BBAN notation into a regex. */
function bbanRegex(notation: string): RegExp {
  let re = "";
  const part = /(\d+)(!?)([nac])/g;
  let m: RegExpExecArray | null;
  while ((m = part.exec(notation))) {
    const len = m[1]!;
    const fixed = m[2] === "!";
    const type = m[3]!;
    const cls = type === "n" ? "\\d" : type === "a" ? "[A-Z]" : "[A-Z0-9]";
    re += cls + (fixed ? "{" + len + "}" : "{1," + len + "}");
  }
  return new RegExp("^" + re + "$");
}

export function validateIban(input: string): IbanValidationResult {
  const iban = normalizeIban(input);
  const errors: string[] = [];
  const checks = { structure: false, countrySupported: false, length: false, checksum: false, bbanFormat: false };

  checks.structure = /^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban) && iban.length >= 5 && iban.length <= 34;
  if (!checks.structure) errors.push("IBAN must start with a 2-letter country code and 2 check digits, followed by letters/digits (max 34 chars).");

  const countryCode = /^[A-Z]{2}/.test(iban) ? iban.slice(0, 2) : null;
  const country = countryCode ? IBAN_COUNTRIES[countryCode] : undefined;
  checks.countrySupported = !!country;
  if (checks.structure && !country) errors.push("Country code " + countryCode + " is not in the supported EU/EEA + CH/UK list.");

  if (country) {
    checks.length = iban.length === country.length;
    if (!checks.length) errors.push(country.name + " IBANs must be " + country.length + " characters long (got " + iban.length + ").");
    const bban = iban.slice(4);
    checks.bbanFormat = bbanRegex(country.bban).test(bban);
    if (!checks.bbanFormat && checks.length) errors.push("BBAN does not match the " + country.name + " structure " + country.bban + ".");
  }

  if (checks.structure) {
    checks.checksum = ibanMod97Valid(iban);
    if (!checks.checksum) errors.push("Checksum invalid (mod-97 check failed).");
  }

  const valid = checks.structure && checks.countrySupported && checks.length && checks.checksum && checks.bbanFormat;
  const bban = checks.structure ? iban.slice(4) : null;
  const slice = (range?: [number, number]) => (bban && range && valid ? bban.slice(range[0], range[0] + range[1]) : null);

  let accountNumber: string | null = null;
  if (valid && bban && country) {
    const cuts = [country.bank, country.branch].filter(Boolean) as [number, number][];
    const end = cuts.reduce((acc, [s, l]) => Math.max(acc, s + l), 0);
    accountNumber = bban.slice(end) || null;
  }

  return {
    input,
    iban,
    formatted: formatIban(iban),
    valid,
    countryCode,
    countryName: country?.name ?? null,
    checkDigits: checks.structure ? iban.slice(2, 4) : null,
    bban,
    bankCode: slice(country?.bank),
    branchCode: slice(country?.branch),
    accountNumber,
    checks,
    errors,
  };
}

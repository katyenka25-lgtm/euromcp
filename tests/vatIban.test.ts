import { describe, expect, it } from "vitest";
import { validateIban, IBAN_COUNTRIES } from "../src/modules/vatIban/iban.js";
import { validateVat, validateVatFormat, clearViesCache, VAT_COUNTRIES } from "../src/modules/vatIban/vat.js";

describe("IBAN validation", () => {
  it("validates official example IBANs for AT, DE, HU", () => {
    const at = validateIban("AT61 1904 3002 3457 3201");
    expect(at.valid).toBe(true);
    expect(at.formatted).toBe("AT61 1904 3002 3457 3201");
    expect(at.bankCode).toBe("19043");
    expect(at.countryName).toBe("Austria");

    const de = validateIban("DE89370400440532013000");
    expect(de.valid).toBe(true);
    expect(de.bankCode).toBe("37040044");
    expect(de.accountNumber).toBe("0532013000");

    const hu = validateIban("HU42117730161111101800000000");
    expect(hu.valid).toBe(true);
    expect(hu.bankCode).toBe("117");
    expect(hu.branchCode).toBe("7301");
  });

  it("validates other EU/EEA/CH/UK examples", () => {
    for (const iban of ["GB82 WEST 1234 5698 7654 32", "FR14 2004 1010 0505 0001 3M02 606", "NL91 ABNA 0417 1643 00", "CH93 0076 2011 6238 5295 7", "NO93 8601 1117 947", "BE68 5390 0754 7034", "IT60 X054 2811 1010 0000 0123 456", "ES91 2100 0418 4502 0005 1332"]) {
      expect(validateIban(iban).valid, iban).toBe(true);
    }
  });

  it("covers all 27 EU states + EEA + CH/UK", () => {
    const eu = ["AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE"];
    for (const c of eu) expect(IBAN_COUNTRIES[c], c).toBeDefined();
    for (const c of ["IS", "LI", "NO", "CH", "GB"]) expect(IBAN_COUNTRIES[c], c).toBeDefined();
    expect(eu.length).toBe(27);
  });

  it("rejects invalid checksum", () => {
    const r = validateIban("AT61 1904 3002 3457 3202");
    expect(r.valid).toBe(false);
    expect(r.checks.checksum).toBe(false);
    expect(r.errors.join(" ")).toMatch(/mod-97/);
  });

  it("rejects wrong length, bad characters and unsupported country", () => {
    expect(validateIban("DE89 3704 0044 0532 0130").checks.length).toBe(false);
    expect(validateIban("DE89 3704 0044 0532 0130").valid).toBe(false);
    expect(validateIban("1234").valid).toBe(false);
    expect(validateIban("XX00 1234").checks.countrySupported).toBe(false);
    expect(validateIban("").valid).toBe(false);
    // BBAN structure: NL requires 4 letters bank code
    expect(validateIban("NL91 1234 0417 1643 00").checks.bbanFormat).toBe(false);
  });

  it("normalizes lowercase, dashes and NBSP", () => {
    const r = validateIban("de89-3704\u00a00044 0532 0130 00".replace("\\u00a0", "\u00a0"));
    expect(r.iban).toBe("DE89370400440532013000");
    expect(r.valid).toBe(true);
  });
});

describe("VAT format validation", () => {
  it("covers all 27 EU member states", () => {
    expect(Object.keys(VAT_COUNTRIES).length).toBe(27);
  });

  const valid: Record<string, string> = {
    AT: "ATU12345678", BE: "BE0123456789", BG: "BG123456789", CY: "CY12345678L", CZ: "CZ12345678",
    DE: "DE123456789", DK: "DK12345678", EE: "EE123456789", EL: "EL123456789", ES: "ESA12345674",
    FI: "FI12345678", FR: "FR12345678901", HR: "HR12345678901", HU: "HU12345678", IE: "IE1234567T",
    IT: "IT12345678901", LT: "LT123456789", LU: "LU12345678", LV: "LV12345678901", MT: "MT12345678",
    NL: "NL123456789B01", PL: "PL1234567890", PT: "PT123456789", RO: "RO1234567890", SE: "SE123456789001",
    SI: "SI12345678", SK: "SK1234567890",
  };
  it("accepts valid formats for every member state", () => {
    for (const [c, v] of Object.entries(valid)) expect(validateVatFormat(v).formatValid, c + " " + v).toBe(true);
  });

  it("rejects invalid formats", () => {
    for (const v of ["AT12345678", "ATU1234567", "DE12345678", "DE1234567890", "HU1234567", "HU123456789", "NL123456789", "XX123", "FR1234"]) {
      expect(validateVatFormat(v).formatValid, v).toBe(false);
    }
  });

  it("normalizes spaces, dots, dashes and GR -> EL", () => {
    expect(validateVatFormat("at u1234 5678").vatNumber).toBe("ATU12345678");
    expect(validateVatFormat("DE 123.456.789").formatValid).toBe(true);
    const gr = validateVatFormat("GR123456789");
    expect(gr.countryCode).toBe("EL");
    expect(gr.formatValid).toBe(true);
  });

  it("accepts countryCode when prefix missing", () => {
    const r = validateVatFormat("12345678", "HU");
    expect(r.vatNumber).toBe("HU12345678");
    expect(r.formatValid).toBe(true);
  });
});

describe("VIES live check (mocked)", () => {
  function mockFetch(body: unknown, status = 200, calls = { n: 0 }): typeof fetch {
    return (async () => { calls.n++; return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }); }) as unknown as typeof fetch;
  }

  it("returns valid result with name/address", async () => {
    clearViesCache();
    const r = await validateVat({ vatNumber: "DE811907980", checkVies: true }, { fetchImpl: mockFetch({ valid: true, name: "Example GmbH", address: "Musterstr. 1", requestDate: "2026-12-23", userError: "VALID" }) });
    expect(r.formatValid).toBe(true);
    expect(r.vies.status).toBe("valid");
    expect(r.vies.name).toBe("Example GmbH");
  });

  it("caches results within TTL", async () => {
    clearViesCache();
    const calls = { n: 0 };
    const f = mockFetch({ valid: false, userError: "INVALID" }, 200, calls);
    const a = await validateVat({ vatNumber: "ATU00000001", checkVies: true }, { fetchImpl: f });
    const b = await validateVat({ vatNumber: "ATU00000001", checkVies: true }, { fetchImpl: f });
    expect(a.vies.status).toBe("invalid");
    expect(b.vies.cached).toBe(true);
    expect(calls.n).toBe(1);
  });

  it("degrades gracefully when VIES is unavailable (network error, 503, MS_UNAVAILABLE)", async () => {
    clearViesCache();
    const netErr = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    const r1 = await validateVat({ vatNumber: "HU12345678", checkVies: true }, { fetchImpl: netErr });
    expect(r1.formatValid).toBe(true);
    expect(r1.vies.status).toBe("unavailable");

    const r2 = await validateVat({ vatNumber: "HU12345678", checkVies: true }, { fetchImpl: mockFetch({}, 503) });
    expect(r2.vies.status).toBe("unavailable");

    const r3 = await validateVat({ vatNumber: "HU12345678", checkVies: true }, { fetchImpl: mockFetch({ valid: false, userError: "MS_UNAVAILABLE" }) });
    expect(r3.vies.status).toBe("unavailable");
    expect(r3.vies.valid).toBeNull();
  });

  it("skips live check for invalid format and when not requested", async () => {
    const calls = { n: 0 };
    const f = mockFetch({ valid: true }, 200, calls);
    const r = await validateVat({ vatNumber: "DE123", checkVies: true }, { fetchImpl: f });
    expect(r.vies.status).toBe("skipped");
    const r2 = await validateVat({ vatNumber: "DE123456789" }, { fetchImpl: f });
    expect(r2.vies.status).toBe("skipped");
    expect(calls.n).toBe(0);
  });
});

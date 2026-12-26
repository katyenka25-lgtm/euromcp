import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { makeApp, rest, mcp, mcpToolResult, KEYS } from "./helpers.js";
import { buildEpcPayload, isValidCreditorReference } from "../src/modules/sepaQr/index.js";
import { parseEcbXml, clearEcbCache, getEcbRates } from "../src/modules/ecbVat/rates.js";
import { calculateEuVat, EU_VAT_RATES } from "../src/modules/ecbVat/vatCalc.js";
import { anonymizePii, luhnValid, austrianSvnrValid, germanSteuerIdValid } from "../src/modules/gdpr/anonymize.js";

const AT_IBAN = "AT611904300234573201";
const DE_IBAN = "DE89370400440532013000";

// ---------------------------------------------------------------- SEPA QR
describe("v2 – EPC / SEPA payment QR", () => {
  it("builds the EPC069-12 v002 payload in the specified line order", () => {
    const p = buildEpcPayload({ iban: "AT61 1904 3002 3457 3201", bic: "BKAUATWW", beneficiaryName: "REM Rein e.U.", amount: 123.4, remittanceText: "Rechnung 2026-001" });
    expect(p.payload.split("\n")).toEqual(["BCD", "002", "1", "SCT", "BKAUATWW", "REM Rein e.U.", AT_IBAN, "EUR123.40", "", "", "Rechnung 2026-001"]);
  });

  it("omits trailing empty elements and leaves BIC empty in version 002", () => {
    const p = buildEpcPayload({ iban: DE_IBAN, beneficiaryName: "Beispiel GmbH" });
    expect(p.payload).toBe(["BCD", "002", "1", "SCT", "", "Beispiel GmbH", DE_IBAN].join("\n"));
  });

  it("accepts a valid ISO 11649 creditor reference and rejects invalid ones", () => {
    expect(isValidCreditorReference("RF18 5390 0754 7034")).toBe(true);
    expect(isValidCreditorReference("RF19 5390 0754 7034")).toBe(false);
    const p = buildEpcPayload({ iban: DE_IBAN, beneficiaryName: "X", creditorReference: "RF18539007547034" });
    expect(p.payload.split("\n")[9]).toBe("RF18539007547034");
    expect(() => buildEpcPayload({ iban: DE_IBAN, beneficiaryName: "X", creditorReference: "RF19539007547034" })).toThrow(/creditorReference/);
  });

  it("rejects invalid IBAN, BIC, long names, bad amounts and conflicting remittance", () => {
    expect(() => buildEpcPayload({ iban: "AT611904300234573202", beneficiaryName: "X" })).toThrow(/IBAN/);
    expect(() => buildEpcPayload({ iban: DE_IBAN, bic: "BAD", beneficiaryName: "X" })).toThrow(/BIC/);
    expect(() => buildEpcPayload({ iban: DE_IBAN, beneficiaryName: "N".repeat(71) })).toThrow(/70/);
    expect(() => buildEpcPayload({ iban: DE_IBAN, beneficiaryName: "X", amount: 0 })).toThrow(/amount/);
    expect(() => buildEpcPayload({ iban: DE_IBAN, beneficiaryName: "X", amount: 1.234 })).toThrow(/decimal/);
    expect(() => buildEpcPayload({ iban: DE_IBAN, beneficiaryName: "X", remittanceText: "a".repeat(141) })).toThrow(/140/);
    expect(() => buildEpcPayload({ iban: DE_IBAN, beneficiaryName: "X", creditorReference: "RF18539007547034", remittanceText: "x" })).toThrow(/not both/);
    expect(() => buildEpcPayload({ iban: DE_IBAN, beneficiaryName: "X", purposeCode: "TOOLONG" })).toThrow(/purposeCode/);
  });

  it("REST POST /api/v1/sepa-qr returns payload, SVG and PNG data URL", async () => {
    const { call } = await makeApp();
    const res = await rest(call, "/api/v1/sepa-qr", { iban: AT_IBAN, beneficiaryName: "REM Rein e.U.", amount: 49.9, remittanceText: "Rechnung 1", purposeCode: "GDDS" }, KEYS.free);
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.standard).toBe("EPC069-12");
    expect(j.payload.startsWith("BCD\n002\n1\nSCT\n")).toBe(true);
    expect(j.svg).toContain("<svg");
    expect(j.pngDataUrl.startsWith("data:image/png;base64,")).toBe(true);
    const png = Buffer.from(j.pngDataUrl.split(",")[1], "base64");
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(j.purposeCode).toBe("GDDS");
  });

  it("REST returns 400 for invalid input and 401 without key", async () => {
    const { call } = await makeApp();
    const bad = await rest(call, "/api/v1/sepa-qr", { iban: "AT611904300234573202", beneficiaryName: "X" }, KEYS.free);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("invalid_iban");
    const noKey = await rest(call, "/api/v1/sepa-qr", { iban: AT_IBAN, beneficiaryName: "X" });
    expect(noKey.status).toBe(401);
  });

  it("MCP generate_sepa_qr works", async () => {
    const { call } = await makeApp();
    const res = await mcp(call, "tools/call", { name: "generate_sepa_qr", arguments: { iban: DE_IBAN, beneficiaryName: "Beispiel GmbH", amount: 10, includePng: false } }, KEYS.starter);
    const j = mcpToolResult(await res.json());
    expect(j.iban).toBe(DE_IBAN);
    expect(j.svg).toContain("<svg");
    expect(j.pngDataUrl).toBeUndefined();
  });
});

// ---------------------------------------------------------------- ECB
const dailyXml = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <Cube><Cube time='2026-12-24'>
    <Cube currency='USD' rate='1.1000'/>
    <Cube currency='HUF' rate='400.00'/>
    <Cube currency='CHF' rate='0.9300'/>
    <Cube currency='GBP' rate='0.8500'/>
  </Cube></Cube>
</gesmes:Envelope>`;
const histXml = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <Cube>
    <Cube time="2026-12-24"><Cube currency="USD" rate="1.1000"/><Cube currency="HUF" rate="400.00"/></Cube>
    <Cube time="2026-12-23"><Cube currency="USD" rate="1.0900"/><Cube currency="HUF" rate="398.00"/></Cube>
    <Cube time="2026-12-18"><Cube currency="USD" rate="1.0800"/><Cube currency="HUF" rate="395.00"/></Cube>
  </Cube>
</gesmes:Envelope>`;

function mockFetch(handler: (url: string) => { status?: number; body?: string } | Error) {
  return vi.fn(async (url: any) => {
    const r = handler(String(url));
    if (r instanceof Error) throw r;
    return new Response(r.body ?? "", { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
}

describe("v2 – ECB exchange rates", () => {
  beforeEach(() => clearEcbCache());
  afterEach(() => vi.unstubAllGlobals());

  it("parses ECB XML (single quotes and double quotes)", () => {
    expect(parseEcbXml(dailyXml)[0]).toEqual({ date: "2026-12-24", rates: { EUR: 1, USD: 1.1, HUF: 400, CHF: 0.93, GBP: 0.85 } });
    expect(parseEcbXml(histXml).map((d) => d.date)).toEqual(["2026-12-24", "2026-12-23", "2026-12-18"]);
  });

  it("returns latest rates, filters symbols and converts amounts", async () => {
    const f = mockFetch(() => ({ body: dailyXml }));
    const r = await getEcbRates({ symbols: "USD,HUF", amount: 10 }, { fetchImpl: f });
    expect(r.date).toBe("2026-12-24");
    expect(r.base).toBe("EUR");
    expect(r.rates).toEqual({ USD: 1.1, HUF: 400 });
    expect(r.converted).toEqual({ USD: 11, HUF: 4000 });
  });

  it("computes cross rates with a non-EUR base", async () => {
    const f = mockFetch(() => ({ body: dailyXml }));
    const r = await getEcbRates({ base: "usd", symbols: ["HUF", "EUR"] }, { fetchImpl: f });
    expect(r.rates.HUF).toBeCloseTo(400 / 1.1, 6);
    expect(r.rates.EUR).toBeCloseTo(1 / 1.1, 6);
  });

  it("uses the 90-day history for a date and falls back to the previous publication on weekends", async () => {
    const f = mockFetch((u) => ({ body: u.includes("hist-90d") ? histXml : dailyXml }));
    const r = await getEcbRates({ date: "2026-12-23", symbols: "USD" }, { fetchImpl: f });
    expect(r.date).toBe("2026-12-23");
    expect(r.rates.USD).toBe(1.09);
    const wk = await getEcbRates({ date: "2026-12-20", symbols: "USD" }, { fetchImpl: f });
    expect(wk.date).toBe("2026-12-18");
    expect(wk.warnings?.[0]).toMatch(/weekend/);
    await expect(getEcbRates({ date: "2026-12-25" }, { fetchImpl: f })).rejects.toMatchObject({ code: "date_in_future" });
  });

  it("caches responses and serves stale cache when ECB is unreachable", async () => {
    let fail = false;
    const f = mockFetch(() => (fail ? new Error("network down") : { body: dailyXml }));
    let t = 1_000_000;
    const now = () => t;
    const a = await getEcbRates({}, { fetchImpl: f, now });
    expect(a.cached).toBe(false);
    const b = await getEcbRates({}, { fetchImpl: f, now });
    expect(b.cached).toBe(true);
    expect((f as any).mock.calls.length).toBe(1);
    t += 2 * 60 * 60 * 1000;
    fail = true;
    const c = await getEcbRates({}, { fetchImpl: f, now });
    expect(c.stale).toBe(true);
    expect(c.warnings?.[0]).toMatch(/unreachable/);
  });

  it("returns a clear 503 when ECB is unreachable and nothing is cached", async () => {
    const f = mockFetch(() => new Error("offline"));
    await expect(getEcbRates({}, { fetchImpl: f })).rejects.toMatchObject({ status: 503, code: "ecb_unavailable" });
  });

  it("rejects unknown currencies", async () => {
    const f = mockFetch(() => ({ body: dailyXml }));
    await expect(getEcbRates({ symbols: "XXX" }, { fetchImpl: f })).rejects.toMatchObject({ code: "unsupported_currency" });
    await expect(getEcbRates({ base: "ZZZ" }, { fetchImpl: f })).rejects.toMatchObject({ code: "unsupported_currency" });
  });

  it("REST GET /api/v1/ecb-rates with query params, auth-gated; POST is 405", async () => {
    vi.stubGlobal("fetch", mockFetch((u) => ({ body: u.includes("hist") ? histXml : dailyXml })));
    const { call } = await makeApp();
    const noKey = await call("/api/v1/ecb-rates?symbols=USD");
    expect(noKey.status).toBe(401);
    const res = await call("/api/v1/ecb-rates?base=USD&symbols=HUF,EUR&amount=2", { headers: { authorization: "Bearer " + KEYS.free } });
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.base).toBe("USD");
    expect(j.converted.HUF).toBeCloseTo((400 / 1.1) * 2, 4);
    const post = await rest(call, "/api/v1/ecb-rates", {}, KEYS.free);
    expect(post.status).toBe(405);
    const bad = await call("/api/v1/ecb-rates?date=24-12-2026", { headers: { authorization: "Bearer " + KEYS.free } });
    expect(bad.status).toBe(400);
  });

  it("MCP get_ecb_exchange_rates works", async () => {
    vi.stubGlobal("fetch", mockFetch(() => ({ body: dailyXml })));
    const { call } = await makeApp();
    const res = await mcp(call, "tools/call", { name: "get_ecb_exchange_rates", arguments: { symbols: ["CHF"] } }, KEYS.pro);
    const j = mcpToolResult(await res.json());
    expect(j.rates).toEqual({ CHF: 0.93 });
  });
});

// ---------------------------------------------------------------- VAT calc
describe("v2 – EU VAT / reverse-charge calculator", () => {
  it("covers all 27 EU member states", () => {
    expect(Object.keys(EU_VAT_RATES).length).toBe(27);
    expect(EU_VAT_RATES.HU!.standard).toBe(27);
    expect(EU_VAT_RATES.FI!.standard).toBe(25.5);
    expect(EU_VAT_RATES.EE!.standard).toBe(24);
  });

  it("domestic AT net -> gross and gross -> net", () => {
    const a = calculateEuVat({ amount: 100, sellerCountry: "AT", buyerCountry: "AT" });
    expect(a.treatment).toBe("domestic");
    expect(a.vatRate).toBe(20);
    expect(a.vat).toBe(20);
    expect(a.gross).toBe(120);
    const b = calculateEuVat({ amount: 119, amountType: "gross", sellerCountry: "DE", buyerCountry: "DE" });
    expect(b.net).toBe(100);
    expect(b.vat).toBe(19);
    expect(b.gross).toBe(119);
  });

  it("reduced rates", () => {
    const r = calculateEuVat({ amount: 100, sellerCountry: "DE", buyerCountry: "DE", rateType: "reduced" });
    expect(r.vatRate).toBe(7);
    expect(r.vat).toBe(7);
    expect(() => calculateEuVat({ amount: 100, sellerCountry: "DK", buyerCountry: "DK", rateType: "reduced" })).toThrow(/reduced/);
    expect(() => calculateEuVat({ amount: 100, sellerCountry: "AT", buyerCountry: "AT", vatRate: 15 })).toThrow(/not a VAT rate/);
  });

  it("intra-EU B2B services with VAT ID -> reverse charge Art. 196", () => {
    const r = calculateEuVat({ amount: 200, sellerCountry: "AT", buyerCountry: "DE", customerType: "B2B", buyerVatId: "DE123456789" });
    expect(r.treatment).toBe("intra_eu_b2b_reverse_charge");
    expect(r.reverseCharge).toBe(true);
    expect(r.vat).toBe(0);
    expect(r.gross).toBe(200);
    expect(r.legalBasis).toContain("Art. 196");
    expect(r.invoiceNote).toMatch(/Reverse charge/);
    expect(r.buyerSelfAssessment).toEqual({ country: "DE", rate: 19, vat: 38 });
  });

  it("intra-EU B2B goods with VAT ID -> Art. 138 exemption", () => {
    const r = calculateEuVat({ amount: 200, sellerCountry: "AT", buyerCountry: "HU", buyerVatId: "HU12345678", supplyType: "goods" });
    expect(r.customerType).toBe("B2B");
    expect(r.legalBasis).toContain("Art. 138");
    expect(r.vatRate).toBe(0);
  });

  it("intra-EU B2B without VAT ID charges seller VAT", () => {
    const r = calculateEuVat({ amount: 100, sellerCountry: "AT", buyerCountry: "DE", customerType: "B2B" });
    expect(r.treatment).toBe("intra_eu_b2b_no_vat_id");
    expect(r.vatRate).toBe(20);
  });

  it("intra-EU B2C: origin VAT by default, destination VAT for digital services or OSS", () => {
    const a = calculateEuVat({ amount: 100, sellerCountry: "AT", buyerCountry: "DE", customerType: "B2C", supplyType: "goods" });
    expect(a.treatment).toBe("intra_eu_b2c_origin");
    expect(a.vatRate).toBe(20);
    const b = calculateEuVat({ amount: 100, sellerCountry: "AT", buyerCountry: "DE", customerType: "B2C", supplyType: "digital_services" });
    expect(b.treatment).toBe("intra_eu_b2c_oss_destination");
    expect(b.taxCountry).toBe("DE");
    expect(b.vatRate).toBe(19);
    const c = calculateEuVat({ amount: 100, sellerCountry: "AT", buyerCountry: "HU", customerType: "B2C", supplyType: "goods", ossRegistered: true });
    expect(c.vatRate).toBe(27);
  });

  it("exports outside the EU are 0 %", () => {
    const r = calculateEuVat({ amount: 100, sellerCountry: "AT", buyerCountry: "CH", supplyType: "goods" });
    expect(r.treatment).toBe("export_goods");
    expect(r.vat).toBe(0);
    expect(r.legalBasis).toContain("Art. 146");
    const s = calculateEuVat({ amount: 100, sellerCountry: "DE", buyerCountry: "US", customerType: "B2B", supplyType: "services" });
    expect(s.treatment).toBe("services_outside_eu");
    expect(s.vat).toBe(0);
  });

  it("validates buyer VAT ID format and country", () => {
    expect(() => calculateEuVat({ amount: 1, sellerCountry: "AT", buyerCountry: "DE", buyerVatId: "DE12" })).toThrow(/invalid EU VAT/);
    expect(() => calculateEuVat({ amount: 1, sellerCountry: "AT", buyerCountry: "DE", buyerVatId: "ATU12345678" })).toThrow(/does not match/);
    expect(() => calculateEuVat({ amount: 1, sellerCountry: "US", buyerCountry: "DE" })).toThrow(/27 EU/);
  });

  it("REST and MCP endpoints", async () => {
    const { call } = await makeApp();
    expect((await rest(call, "/api/v1/eu-vat-calc", { amount: 100, sellerCountry: "AT", buyerCountry: "AT" })).status).toBe(401);
    const res = await rest(call, "/api/v1/eu-vat-calc", { amount: 100, sellerCountry: "AT", buyerCountry: "AT" }, KEYS.free);
    expect(res.status).toBe(200);
    expect((await res.json()).gross).toBe(120);
    const m = await mcp(call, "tools/call", { name: "calculate_eu_vat", arguments: { amount: 50, sellerCountry: "DE", buyerCountry: "FR", buyerVatId: "FR12345678901" } }, KEYS.free);
    expect(mcpToolResult(await m.json()).reverseCharge).toBe(true);
  });
});

// ---------------------------------------------------------------- GDPR
describe("v2 – GDPR / PII anonymizer", () => {
  const text = "Kontakt: Max, E-Mail max.mustermann@example.com oder office@firma.at. IBAN AT61 1904 3002 3457 3201, UID ATU12345678. " +
    "Tel. +43 1 234 5678 oder 030 1234567. Server 192.168.1.10 und 2001:db8::1. Karte 4111 1111 1111 1111. " +
    "SVNR 1237010180? Geboren am 01.02.1980. Vertrag vom 15.03.2026.";

  it("checksum helpers", () => {
    expect(luhnValid("4111111111111111")).toBe(true);
    expect(luhnValid("4111111111111112")).toBe(false);
    // find a valid SVNR by brute force over check digit
    let found = false;
    for (let c = 0; c <= 9; c++) if (austrianSvnrValid("123" + c + "010180")) found = true;
    expect(found).toBe(true);
    let stFound = false;
    for (let c = 0; c <= 9; c++) if (germanSteuerIdValid("8609574271" + c)) stFound = true;
    expect(stFound).toBe(true);
  });

  it("redacts all supported entity types with numbered placeholders", () => {
    let svnr = "";
    for (let c = 0; c <= 9; c++) if (austrianSvnrValid("123" + c + "010180")) svnr = "123" + c + "010180";
    let stid = "";
    for (let c = 0; c <= 9; c++) if (germanSteuerIdValid("8609574271" + c)) stid = "8609574271" + c;
    const r = anonymizePii({ text: text + " SVNR " + svnr + " Steuer-ID " + stid, includeMapping: true });
    const a = r.anonymizedText;
    expect(a).toContain("[EMAIL_1]");
    expect(a).toContain("[EMAIL_2]");
    expect(a).toContain("[IBAN_1]");
    expect(a).toContain("[VAT_ID_1]");
    expect(a).toContain("[PHONE_1]");
    expect(a).toContain("[PHONE_2]");
    expect(a).toContain("[IP_ADDRESS_1]");
    expect(a).toContain("[IP_ADDRESS_2]");
    expect(a).toContain("[CREDIT_CARD_1]");
    expect(a).toContain("[DATE_OF_BIRTH_1]");
    expect(a).toContain("[AT_SVNR_1]");
    expect(a).toContain("[DE_STEUER_ID_1]");
    expect(a).toContain("15.03.2026"); // not a birth date
    expect(a).not.toContain("max.mustermann@example.com");
    expect(r.summary.EMAIL).toBe(2);
    expect(r.mapping!["[IBAN_1]"]).toBe("AT61 1904 3002 3457 3201");
  });

  it("same value gets the same placeholder; entityTypes filter limits detection", () => {
    const r = anonymizePii({ text: "a@b.at x a@b.at y c@d.de" });
    expect(r.anonymizedText).toBe("[EMAIL_1] x [EMAIL_1] y [EMAIL_2]");
    const f = anonymizePii({ text: "a@b.at IBAN " + AT_IBAN, entityTypes: ["IBAN"] });
    expect(f.anonymizedText).toBe("a@b.at IBAN [IBAN_1]");
  });

  it("does not flag invalid IBANs or non-Luhn card numbers", () => {
    const r = anonymizePii({ text: "IBAN AT61 1904 3002 3457 3202 card 4111 1111 1111 1112" });
    expect(r.summary.IBAN).toBeUndefined();
    expect(r.summary.CREDIT_CARD).toBeUndefined();
  });

  it("mask mode partially masks values", () => {
    const r = anonymizePii({ text: "max.mustermann@example.com " + DE_IBAN + " 4111111111111111", mode: "mask" });
    expect(r.anonymizedText).toContain("m*************@e******.com");
    expect(r.anonymizedText).toContain("DE89 **** **** **** 3000");
    expect(r.anonymizedText).toContain("************1111");
  });

  it("pseudonymize mode is deterministic and salt-dependent", () => {
    const a = anonymizePii({ text: "a@b.at", mode: "pseudonymize", salt: "s1" });
    const b = anonymizePii({ text: "A@B.AT", mode: "pseudonymize", salt: "s1" });
    const c = anonymizePii({ text: "a@b.at", mode: "pseudonymize", salt: "s2" });
    expect(a.anonymizedText).toBe(b.anonymizedText);
    expect(a.anonymizedText).not.toBe(c.anonymizedText);
    expect(a.anonymizedText).toMatch(/^\[EMAIL_[0-9a-f]{10}\]$/);
  });

  it("REST and MCP endpoints, auth-gated", async () => {
    const { call } = await makeApp();
    expect((await rest(call, "/api/v1/gdpr/anonymize", { text: "x" })).status).toBe(401);
    const res = await rest(call, "/api/v1/gdpr/anonymize", { text: "mail a@b.at" }, KEYS.free);
    expect(res.status).toBe(200);
    expect((await res.json()).anonymizedText).toBe("mail [EMAIL_1]");
    const m = await mcp(call, "tools/call", { name: "anonymize_pii", arguments: { text: "mail a@b.at", mode: "mask" } }, KEYS.free);
    expect(mcpToolResult(await m.json()).anonymizedText).toBe("mail *@b*.at");
  });
});

describe("v2 – discovery", () => {
  it("health, OpenAPI and MCP tools/list expose the new operations", async () => {
    const { call } = await makeApp();
    const h = await (await call("/api/v1/health")).json();
    for (const n of ["generate_sepa_qr", "get_ecb_exchange_rates", "calculate_eu_vat", "anonymize_pii"]) expect(h.operations).toContain(n);
    expect(h.operations.length).toBe(19);
    const spec = await (await call("/api/v1/openapi.json")).json();
    expect(spec.paths["/api/v1/sepa-qr"].post).toBeTruthy();
    expect(spec.paths["/api/v1/ecb-rates"].get.parameters.map((p: any) => p.name)).toEqual(["date", "base", "symbols", "amount"]);
    expect(spec.paths["/api/v1/eu-vat-calc"].post).toBeTruthy();
    expect(spec.paths["/api/v1/gdpr/anonymize"].post).toBeTruthy();
    const list = await (await mcp(call, "tools/list")).json();
    expect(list.result.tools.length).toBe(19);
  });
});

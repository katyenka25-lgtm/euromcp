import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { SUPPORTED_LOCALES, LOCALES, INTL_LOCALE } from "../src/core/locales.js";
import { PDF_LABELS } from "../src/modules/pdfGenerator/index.js";
import { INVOICE_LABELS } from "../src/modules/einvoice/labels.js";
import { APPROVAL_I18N } from "../src/modules/approvals/i18n.js";
import { NOTICE_I18N } from "../src/modules/deadlines/i18n.js";
import { generatePdf } from "../src/modules/pdfGenerator/index.js";
import { generateEinvoice } from "../src/modules/einvoice/index.js";
import { parseEinvoice } from "../src/modules/einvoice/parser.js";
import { calculateNoticePeriod } from "../src/modules/deadlines/noticePeriod.js";
import { KEYS, makeApp, rest, mcp, mcpToolResult, savePdf, pdfText, pdfFonts } from "./helpers.js";

const EU24 = ["bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "hr", "hu", "it", "lt", "lv", "mt", "nl", "pl", "pt", "ro", "sk", "sl", "sv"];

function portalI18n(): Record<string, Record<string, string>> {
  const ctx: any = { window: {} };
  vm.runInNewContext(readFileSync("public/i18n.js", "utf8"), ctx);
  return ctx.window.I18N;
}

function flat(o: any, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "function") continue;
    if (v && typeof v === "object") Object.assign(out, flat(v, prefix + k + "."));
    else out[prefix + k] = String(v);
  }
  return out;
}

describe("24 official EU languages – definitions and translation tables", () => {
  it("SUPPORTED_LOCALES contains exactly the 24 official EU languages", () => {
    expect([...SUPPORTED_LOCALES].sort()).toEqual(EU24);
    expect(LOCALES).toBe(SUPPORTED_LOCALES);
    for (const l of EU24) expect(INTL_LOCALE[l as keyof typeof INTL_LOCALE]).toBeTruthy();
  });

  const tables: [string, Record<string, unknown>][] = [
    ["PDF_LABELS", PDF_LABELS], ["INVOICE_LABELS", INVOICE_LABELS], ["APPROVAL_I18N", APPROVAL_I18N], ["NOTICE_I18N", NOTICE_I18N],
  ];
  for (const [name, table] of tables) {
    it(name + " has all 24 locales with no missing or empty keys", () => {
      expect(Object.keys(table).sort()).toEqual(EU24);
      const refKeys = Object.keys(flat(table.en)).sort();
      for (const l of EU24) {
        const f = flat(table[l]);
        expect(Object.keys(f).sort(), name + " " + l).toEqual(refKeys);
        for (const [k, v] of Object.entries(f)) expect(v.trim(), name + " " + l + " " + k).not.toBe("");
      }
    });
  }

  it("portal i18n.js has all 24 locales with identical, non-empty keys and no leftover '7 languages'", () => {
    const I = portalI18n();
    expect(Object.keys(I).sort()).toEqual(EU24);
    const ref = Object.keys(I.en!).sort();
    for (const l of EU24) {
      expect(Object.keys(I[l]!).sort(), l).toEqual(ref);
      for (const k of ref) expect(I[l]![k]!.trim(), l + " " + k).not.toBe("");
    }
    expect(readFileSync("public/i18n.js", "utf8")).not.toMatch(/\b7 (languages|Sprachen|nyelven|langues|lingue|idiomas|limbi)\b/);
    expect(readFileSync("public/llms.txt", "utf8")).toContain("24 official EU languages");
  });

  it("non-English portal strings are not left in English", () => {
    const I = portalI18n();
    const check = ["hero_title", "hero_sub", "f_title", "key_title", "try_title", "price_title", "footer", "try_approval", "try_zugferd"];
    for (const l of EU24.filter((x) => x !== "en")) {
      const same = check.filter((k) => I[l]![k] === I.en![k]);
      expect(same, l + " untranslated: " + same.join(",")).toEqual([]);
    }
  });

  it("Greek and Bulgarian translations use their own scripts", () => {
    const I = portalI18n();
    expect(I.el!.hero_title).toMatch(/[\u0370-\u03FF]/);
    expect(I.bg!.hero_title).toMatch(/[\u0400-\u04FF]/);
    expect(PDF_LABELS.el.quote).toMatch(/[\u0370-\u03FF]/);
    expect(PDF_LABELS.bg.quote).toMatch(/[\u0400-\u04FF]/);
    expect(APPROVAL_I18N.el.approve).toMatch(/[\u0370-\u03FF]/);
    expect(APPROVAL_I18N.bg.approve).toMatch(/[\u0400-\u04FF]/);
    expect(INVOICE_LABELS.el.invoice).toMatch(/[\u0370-\u03FF]/);
    expect(INVOICE_LABELS.bg.invoice).toMatch(/[\u0400-\u04FF]/);
  });

  it("health and OpenAPI expose all 24 locales", async () => {
    const { call } = await makeApp();
    const h = await (await call("/api/v1/health")).json();
    expect([...h.locales].sort()).toEqual(EU24);
    const spec = await (await call("/api/v1/openapi.json")).json();
    const langEnum = spec.paths["/api/v1/pdf/generate"].post.requestBody.content["application/json"].schema.properties.language.enum;
    expect([...langEnum].sort()).toEqual(EU24);
    const apEnum = spec.paths["/api/v1/approvals/create"].post.requestBody.content["application/json"].schema.properties.locale.enum;
    expect([...apEnum].sort()).toEqual(EU24);
  });
});

const SCRIPT: Record<string, string> = {
  el: "Καλημέρα κόσμε – Λογιστήριο Ωμέγα", bg: "Здравейте свят – Счетоводство Ъгъл", pl: "Zażółć gęślą jaźń Łódź",
  cs: "Příliš žluťoučký kůň úpěl ďábelské ódy", nl: "Gelukkige verjaardag, fijne feestdagen", sv: "Räksmörgås på Åland, öl",
  hu: "Árvíztűrő tükörfúrógép őű", ro: "Mâncare și țuică în București", mt: "Ċikkulata ġewwa Ħaż-Żebbuġ", lt: "Ąžuolas ėriukas įlanka", lv: "Ķēniņš ģērbjas ņiprā",
};

describe("24 languages – PDF rendering with DejaVu fonts", () => {
  for (const lang of EU24) {
    it("quote PDF in " + lang + " renders labels and characters", async () => {
      const sample = SCRIPT[lang] ?? PDF_LABELS[lang as keyof typeof PDF_LABELS].desc + " é " + lang;
      const q = await generatePdf({ template: "quote", language: lang as any, data: { number: "Q-" + lang, issuer: { name: "REM Rein e.U." }, client: { name: sample }, items: [{ description: sample, quantity: 2, unitPrice: 50 }], vatRate: 20 } });
      const file = savePdf("p4-quote-" + lang + ".pdf", q.bytes);
      const txt = pdfText(file).replace(/\s+/g, " ");
      expect(txt).toContain(PDF_LABELS[lang as keyof typeof PDF_LABELS].quote);
      for (const ch of sample.replace(/[\s–-]/g, "")) expect(txt, lang + " missing " + ch).toContain(ch);
      expect(txt).not.toContain("\uFFFD");
      expect(pdfFonts(file)).toMatch(/DejaVu/);
    });
  }

  for (const lang of ["el", "bg", "pl", "cs", "mt", "lt", "lv", "ro", "hu"]) {
    it("e-invoice PDF in " + lang + " renders labels, embedded XML round trip", async () => {
      const sample = SCRIPT[lang]!;
      const g = await generateEinvoice({ format: "zugferd-pdf", locale: lang as any, invoiceNumber: "INV-" + lang, issueDate: "2026-12-24", dueDate: "2027-01-07",
        seller: { name: sample, country: "AT", vatId: "ATU12345678" }, buyer: { name: "Buyer " + lang, country: "DE" },
        items: [{ description: sample, quantity: 1, unitPrice: 100, vatRate: 20 }] } as any);
      const file = savePdf("p4-invoice-" + lang + ".pdf", Buffer.from(g.pdfBase64!, "base64"));
      const txt = pdfText(file).replace(/\s+/g, " ");
      expect(txt).toContain(INVOICE_LABELS[lang as keyof typeof INVOICE_LABELS].invoice);
      for (const ch of sample.replace(/[\s–-]/g, "")) expect(txt, lang + " missing " + ch).toContain(ch);
      const p = await parseEinvoice({ pdfBase64: g.pdfBase64 });
      expect(p.seller.name).toBe(sample);
      expect(p.totals.gross).toBe(120);
    });
  }
});

describe("24 languages – approvals and notice periods", () => {
  it("approval page renders in all 24 locales", async () => {
    const { call } = await makeApp();
    for (const locale of EU24) {
      const r = await rest(call, "/api/v1/approvals/create", { title: "T " + locale, summary: "S", locale }, KEYS.pro);
      expect(r.status, locale).toBe(200);
      const a = await r.json();
      expect(a.locale).toBe(locale);
      const page = await call(new URL(a.approvalUrl).pathname);
      expect(page.status, locale).toBe(200);
      const html = await page.text();
      const L = APPROVAL_I18N[locale as keyof typeof APPROVAL_I18N];
      expect(html).toContain('lang="' + locale + '"');
      expect(html).toContain(L.approve);
      expect(html).toContain(L.reject);
      expect(html).toContain(L.comment);
    }
  });

  it("rejects unsupported locales", async () => {
    const { call } = await makeApp();
    expect((await rest(call, "/api/v1/approvals/create", { title: "T", summary: "S", locale: "ja" }, KEYS.pro)).status).toBe(400);
    expect((await rest(call, "/api/v1/pdf/generate", { template: "quote", language: "ru", data: {} }, KEYS.pro)).status).toBe(400);
  });

  it("notice-period explanations are localized for all 24 locales via REST and MCP", async () => {
    const { call } = await makeApp();
    const seen = new Set<string>();
    for (const locale of EU24) {
      const r = await rest(call, "/api/v1/deadlines/notice-period", { rule: "at_angg_employer", noticeDate: "2026-02-10", yearsOfService: 1, locale }, KEYS.pro);
      expect(r.status, locale).toBe(200);
      const j = await r.json();
      expect(j.locale).toBe(locale);
      seen.add(j.explanation);
    }
    expect(seen.size).toBe(24);
    const m = mcpToolResult(await (await mcp(call, "tools/call", { name: "calculate_notice_period", arguments: { rule: "de_bgb_622_employee", noticeDate: "2026-02-10", locale: "el" } }, KEYS.pro)).json());
    expect(m.explanation).toMatch(/[\u0370-\u03FF]/);
    expect(calculateNoticePeriod({ rule: "at_angg_employer", noticeDate: "2026-02-10", yearsOfService: 1, locale: "pl" } as any).targetWeekday).toMatch(/^[a-ząćęłńóśźż]+$/);
  });
});

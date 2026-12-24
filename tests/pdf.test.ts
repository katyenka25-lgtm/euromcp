import { describe, expect, it } from "vitest";
import { generatePdf } from "../src/modules/pdfGenerator/index.js";
import { pdfFonts, pdfInfo, pdfText, savePdf } from "./helpers.js";

const HU_CHARS = "áéíóöőúüűÁÉÍÓÖŐÚÜŰ";
const DE_CHARS = "äöüßÄÖÜ";

describe("PDF generator", () => {
  it("quote (hu) renders Hungarian + German accents, totals and VAT", async () => {
    const r = await generatePdf({
      template: "quote", language: "hu",
      data: {
        number: "2026-001", date: "2026-12-23", validUntil: "2027-01-23",
        issuer: { name: "REM Rein e.U.", addressLines: ["Fő utca 1.", "1011 Budapest"], vatId: "HU12345678", iban: "HU42 1177 3016 1111 1018 0000 0000" },
        client: { name: "Müller & Söhne Größe GmbH", addressLines: ["Königsallee 5", "40212 Düsseldorf"] },
        items: [
          { description: "Irodai takarítás – havi átalánydíj őrzéssel " + HU_CHARS, quantity: 2, unit: "hó", unitPrice: 450.5 },
          { description: "Fensterreinigung " + DE_CHARS, quantity: 10, unit: "db", unitPrice: 12, discountPercent: 10 },
        ],
        vatRate: 20,
      },
    });
    expect(r.filename).toBe("arajanlat-2026-001.pdf");
    expect(r.pageCount).toBe(1);
    expect(r.byteSize).toBeGreaterThan(5000);
    const bytes = Buffer.from(r.pdfBase64, "base64");
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    const file = savePdf("quote-hu.pdf", bytes);
    const info = pdfInfo(file);
    expect(info).toMatch(/Pages:\s+1/);
    const text = pdfText(file);
    for (const ch of HU_CHARS + DE_CHARS) expect(text, "missing char " + ch).toContain(ch);
    expect(text).toContain("ÁRAJÁNLAT");
    expect(text).toContain("Müller & Söhne Größe GmbH");
    expect(text).toContain("1009,00 EUR");
    expect(text).toContain("201,80 EUR");
    expect(text).toContain("1210,80 EUR");
    expect(pdfFonts(file)).toMatch(/DejaVuSans/);
    expect(r.totals).toMatchObject({ net: 1009, vat: 201.8, total: 1210.8 });
  });

  it("quote (de) with reverse charge and 19% option", async () => {
    const rc = await generatePdf({
      template: "quote", language: "de",
      data: {
        number: "A-77", issuer: { name: "Beispiel GmbH" }, client: { name: "Kunde Österreich" },
        items: [{ description: "Beratung", quantity: 1, unitPrice: 1000 }], reverseCharge: true,
      },
    });
    const t = pdfText(savePdf("quote-de-rc.pdf", rc.bytes));
    expect(t).toContain("ANGEBOT");
    expect(t).toContain("Reverse Charge");
    expect(t).toContain("Österreich");
    expect(rc.totals).toMatchObject({ vat: 0, total: 1000, vatRate: 0 });

    const de19 = await generatePdf({
      template: "quote", language: "de",
      data: { issuer: { name: "X" }, client: { name: "Y" }, items: [{ description: "Leistung", quantity: 3, unitPrice: 33.33 }], vatRate: 19 },
    });
    expect(de19.totals).toMatchObject({ net: 99.99, vat: 19, total: 118.99 });
  });

  it("quote paginates many line items", async () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ description: "Tétel " + (i + 1) + " – hosszú megnevezés őű öü", quantity: 1, unitPrice: 10 }));
    const r = await generatePdf({ template: "quote", language: "hu", data: { issuer: { name: "A" }, client: { name: "B" }, items } });
    expect(r.pageCount).toBeGreaterThan(1);
    const t = pdfText(savePdf("quote-multi.pdf", r.bytes));
    expect(t).toContain("Tétel 60");
    expect(t).toContain("720,00 EUR");
  });

  it("certificate (hu) landscape with accents", async () => {
    const r = await generatePdf({
      template: "certificate", language: "hu",
      data: { recipient: "Kovács Ödön Őrs", achievement: "Sikeresen elvégezte a „Minőségbiztosítás és ügyfélkommunikáció” képzést " + DE_CHARS, date: "2026-12-23", place: "Győr", issuer: "REM Rein e.U.", signatory: "Varga Katalin", signatoryRole: "Ügyvezető", certificateNumber: "OKL-2026-01" },
    });
    const file = savePdf("certificate-hu.pdf", r.bytes);
    const info = pdfInfo(file);
    expect(info).toMatch(/841\.\d+ x 595\.\d+ pts/);
    const t = pdfText(file);
    expect(t).toContain("OKLEVÉL");
    expect(t).toContain("Kovács Ödön Őrs");
    expect(t).toContain("Ügyvezető");
    for (const ch of "őÖŐ") expect(t).toContain(ch);
    expect(r.filename).toBe("oklevel-kovacs-odon-ors.pdf");
  });

  it("document (de) generic letter", async () => {
    const r = await generatePdf({
      template: "document", language: "de",
      data: {
        title: "Zusammenfassung – Geschäftsführung", subtitle: "Größe, Übersicht & Maßnahmen",
        issuer: { name: "REM Rein e.U." }, recipient: { name: "Herr Müller", addressLines: ["Straße 5"] },
        salutation: "Sehr geehrter Herr Müller,",
        sections: [{ heading: "Überblick", paragraphs: ["Wir bedanken uns für Ihr Vertrauen. äöüß"], bullets: ["Punkt eins ő", "Punkt zwei ű"] }],
        closing: "Mit freundlichen Grüßen", signatureName: "Varga Katalin",
      },
    });
    const t = pdfText(savePdf("document-de.pdf", r.bytes));
    expect(t).toContain("Zusammenfassung – Geschäftsführung");
    expect(t).toContain("Größe, Übersicht & Maßnahmen");
    expect(t).toContain("Mit freundlichen Grüßen");
    expect(t).toContain("Punkt zwei ű");
  });

  it("rejects invalid input", async () => {
    await expect(generatePdf({ template: "quote", data: { issuer: { name: "A" } } })).rejects.toThrow(/client/);
    await expect(generatePdf({ template: "certificate", data: { recipient: "A" } })).rejects.toThrow(/achievement/);
    await expect(generatePdf({ template: "poster" as any, data: {} })).rejects.toThrow(/template/);
  });
});

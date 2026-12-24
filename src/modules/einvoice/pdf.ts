import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { loadFont } from "../pdfGenerator/fonts.js";
import { INTL_LOCALE } from "../../core/locales.js";
import type { InvoiceModel, Party } from "./model.js";
import { INVOICE_LABELS } from "./labels.js";

const A4 = { w: 595.28, h: 841.89 };
const M = 48;

function wrap(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const out: string[] = [];
  for (const para of String(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const cand = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(cand, size) <= maxW) { line = cand; continue; }
      if (line) out.push(line);
      let w = word;
      while (font.widthOfTextAtSize(w, size) > maxW && w.length > 1) {
        let cut = w.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > maxW) cut--;
        out.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      line = w;
    }
    out.push(line);
  }
  return out;
}

function partyLines(p: Party, vatLabel: string): string[] {
  const l = [p.name];
  if (p.street) l.push(p.street);
  const pc = [p.postalCode, p.city].filter(Boolean).join(" ");
  if (pc) l.push(pc);
  l.push(p.country);
  if (p.vatId) l.push(vatLabel + ": " + p.vatId);
  if (p.email) l.push(p.email);
  return l;
}

/** Human-readable invoice PDF in one of the 7 portal languages (DejaVu fonts, full UTF-8). */
export async function renderInvoicePdf(m: InvoiceModel): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const L = INVOICE_LABELS[m.locale];
  const intl = INTL_LOCALE[m.locale];
  const cur = (cents: number) => new Intl.NumberFormat(intl, { style: "currency", currency: m.currency, minimumFractionDigits: 2 }).format(cents / 100);
  const num = (n: number) => new Intl.NumberFormat(intl, { maximumFractionDigits: 4 }).format(n);
  const date = (iso: string) => {
    const [y, mo, d] = iso.split("-").map(Number);
    return new Intl.DateTimeFormat(intl, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(Date.UTC(y!, mo! - 1, d!)));
  };

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(await loadFont("sans"), { subset: true });
  const bold = await doc.embedFont(await loadFont("sansBold"), { subset: true });
  const navy = rgb(0.1, 0.18, 0.36);
  const grey = rgb(0.4, 0.4, 0.4);
  const pages: PDFPage[] = [];
  let page = doc.addPage([A4.w, A4.h]);
  pages.push(page);
  let y = A4.h - M;

  const text = (s: string, x: number, yy: number, size = 9, f: PDFFont = font, color = rgb(0, 0, 0)) =>
    page.drawText(s, { x, y: yy, size, font: f, color });
  const right = (s: string, xr: number, yy: number, size = 9, f: PDFFont = font) =>
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: yy, size, font: f });

  // header
  text(L.invoice, M, y - 18, 24, bold, navy);
  const meta: [string, string][] = [[L.invoiceNumber, m.invoiceNumber], [L.issueDate, date(m.issueDate)]];
  if (m.deliveryDate) meta.push([L.deliveryDate, date(m.deliveryDate)]);
  if (m.dueDate) meta.push([L.dueDate, date(m.dueDate)]);
  let my = y - 6;
  for (const [k, v] of meta) {
    my -= 12;
    const s = k + ": " + v;
    right(s, A4.w - M, my + 12 - 12, 9);
  }
  y -= 50;

  // parties
  const colW = (A4.w - 2 * M) / 2 - 10;
  const colX = [M, M + colW + 20];
  const sl = partyLines(m.seller, L.vatId);
  const bl = partyLines(m.buyer, L.vatId);
  text(L.seller, M, y, 9, bold, grey);
  text(L.buyer, M + colW + 20, y, 9, bold, grey);
  y -= 14;
  const rows = Math.max(sl.length, bl.length);
  for (let i = 0; i < rows; i++) {
    let used = 1;
    [sl, bl].forEach((lines, c) => {
      if (!lines[i]) return;
      const ws = wrap(lines[i]!, i === 0 ? bold : font, 9.5, colW);
      ws.forEach((w, k) => text(w, colX[c]!, y - k * 12, 9.5, i === 0 ? bold : font));
      used = Math.max(used, ws.length);
    });
    y -= 13 + (used - 1) * 12;
  }
  y -= 14;

  // table columns: pos, desc, qty, unit, unitPrice, vat, amount
  const rightEdge = A4.w - M;
  const xAmount = rightEdge;
  const xVat = rightEdge - 78;
  const xPrice = rightEdge - 118;
  // Unit column sits left-aligned; shift it (and the quantity column) left when
  // long translated headers (e.g. Greek "Μονάδα"/"Τιμή μονάδας") would collide.
  const priceLabelStart = xPrice - bold.widthOfTextAtSize(L.unitPrice, 8);
  const unitLabelW = bold.widthOfTextAtSize(L.unit, 8);
  const xUnit = Math.min(rightEdge - 186, priceLabelStart - 6 - unitLabelW + 20);
  const unitLabelStart = xUnit - 20;
  const xQty = Math.min(rightEdge - 232, unitLabelStart - 6 - 4);
  const xDesc = M + 26;
  const descW = xQty - 50 - xDesc;

  const header = () => {
    page.drawRectangle({ x: M, y: y - 5, width: A4.w - 2 * M, height: 18, color: rgb(0.92, 0.94, 0.98) });
    text(L.pos, M + 3, y, 8, bold);
    text(L.description, xDesc, y, 8, bold);
    right(L.quantity, xQty, y, 8, bold);
    text(L.unit, xUnit - 20, y, 8, bold);
    right(L.unitPrice, xPrice, y, 8, bold);
    right(L.vat, xVat, y, 8, bold);
    right(L.amount, xAmount, y, 8, bold);
    y -= 20;
  };
  const newPage = () => {
    page = doc.addPage([A4.w, A4.h]);
    pages.push(page);
    y = A4.h - M;
  };
  header();
  for (const it of m.items) {
    const lines = wrap(it.description, font, 9, descW);
    const need = lines.length * 12 + 6;
    if (y - need < 150) { newPage(); header(); }
    text(String(it.lineId), M + 3, y, 9);
    lines.forEach((ln, i) => text(ln, xDesc, y - i * 12, 9));
    right(num(it.quantity), xQty, y, 9);
    text(it.unit, xUnit - 20, y, 9);
    right(cur(Math.round(it.unitPrice * 10000) / 100), xPrice, y, 9);
    right(num(it.vatRate) + " %", xVat, y, 8.5);
    if (it.taxCategory !== "S") right(it.taxCategory, xVat, y - 9, 6.5);
    right(cur(it.lineTotalCents), xAmount, y, 9);
    y -= need;
    page.drawLine({ start: { x: M, y: y + 8 }, end: { x: rightEdge, y: y + 8 }, thickness: 0.3, color: rgb(0.8, 0.8, 0.8) });
  }

  if (y < 230) newPage();
  y -= 8;
  // VAT breakdown (left)
  const leftTop = y;
  text(L.vatBreakdown, M, y, 9, bold, grey);
  let ly = y - 14;
  text(L.rate, M, ly, 8, bold);
  // Widen the breakdown columns when long translated headers need it (lv, et, ...).
  const gap = 8;
  const xBasis = Math.max(M + 150, M + bold.widthOfTextAtSize(L.rate, 8) + gap + bold.widthOfTextAtSize(L.basis, 8));
  const xTax = Math.max(M + 225, xBasis + gap + bold.widthOfTextAtSize(L.taxAmount, 8));
  right(L.basis, xBasis, ly, 8, bold);
  right(L.taxAmount, xTax, ly, 8, bold);
  ly -= 12;
  for (const t of m.taxes) {
    text(num(t.rate) + " % (" + t.category + ")", M, ly, 8.5);
    right(cur(t.basisCents), xBasis, ly, 8.5);
    right(cur(t.taxCents), xTax, ly, 8.5);
    ly -= 12;
  }
  // totals (right, below the breakdown so long labels never overlap)
  let ty = ly - 8;
  const totRow = (k: string, v: string, b = false, size = 9.5) => {
    right(k, xAmount - 110, ty, size, b ? bold : font);
    right(v, xAmount, ty, size, b ? bold : font);
    ty -= size + 6;
  };
  totRow(L.net, cur(m.netCents));
  totRow(L.taxTotal, cur(m.taxCents));
  page.drawLine({ start: { x: xAmount - 260, y: ty + 10 }, end: { x: xAmount, y: ty + 10 }, thickness: 0.6 });
  totRow(L.gross, cur(m.grossCents), true, 11);
  y = ty - 10;
  const notes: string[] = [];
  if (m.taxes.some((t) => t.category === "AE")) notes.push(L.reverseCharge);
  if (m.taxes.some((t) => t.category === "E")) notes.push(L.exempt);
  if (m.taxes.some((t) => t.category === "Z")) notes.push(L.zeroRated);
  if (m.note) notes.push(m.note);
  for (const n of notes) {
    for (const ln of wrap(n, font, 9, A4.w - 2 * M)) { text(ln, M, y, 9); y -= 12; }
  }
  if (m.payment.iban) {
    y -= 8;
    text(L.payment, M, y, 9, bold, grey);
    y -= 13;
    text(L.iban + ": " + m.payment.iban.replace(/(.{4})/g, "$1 ").trim(), M, y, 9);
    y -= 12;
    if (m.payment.bic) { text(L.bic + ": " + m.payment.bic, M, y, 9); y -= 12; }
    text(L.reference + ": " + (m.payment.reference ?? m.invoiceNumber), M, y, 9);
    y -= 12;
  }
  pages.forEach((p, i) => {
    p.drawText(L.page + " " + (i + 1) + " / " + pages.length, { x: A4.w - M - 60, y: 28, size: 8, font, color: grey });
    p.drawText("ZUGFeRD 2.x / Factur-X · EN 16931", { x: M, y: 28, size: 8, font, color: grey });
  });
  void leftTop;
  const bytes = await doc.save({ useObjectStreams: false });
  return { bytes, pageCount: pages.length };
}

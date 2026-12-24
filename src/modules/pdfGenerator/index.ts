import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { ApiError } from "../../core/errors.js";
import { loadFont } from "./fonts.js";
import { INTL_LOCALE, LOCALES, type Locale } from "../../core/locales.js";

export { LOCALES };

export type PdfTemplate = "quote" | "certificate" | "document";
export type PdfLanguage = Locale;

export interface Party {
  name: string;
  addressLines?: string[];
  vatId?: string;
  email?: string;
  phone?: string;
  iban?: string;
  bic?: string;
}

export interface QuoteItem {
  description: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  /** Discount in percent for this line (0-100). */
  discountPercent?: number;
}

export interface QuoteData {
  number?: string;
  date?: string;
  validUntil?: string;
  issuer: Party;
  client: Party;
  items: QuoteItem[];
  currency?: string;
  /** VAT rate in percent: typically 20 (AT/HU standard is 20/27), 19 (DE), 0. Default 20. */
  vatRate?: number;
  /** Reverse charge (net invoice, VAT owed by recipient). Forces VAT 0 and adds legal note. */
  reverseCharge?: boolean;
  /** Prices are gross (incl. VAT). Default false = net prices. */
  pricesIncludeVat?: boolean;
  intro?: string;
  notes?: string;
  paymentTerms?: string;
  title?: string;
}

export interface CertificateData {
  recipient: string;
  achievement: string;
  title?: string;
  subtitle?: string;
  date?: string;
  place?: string;
  issuer: string;
  issuerSubtitle?: string;
  signatory?: string;
  signatoryRole?: string;
  secondSignatory?: string;
  secondSignatoryRole?: string;
  description?: string;
  certificateNumber?: string;
}

export interface DocumentSection {
  heading?: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface DocumentData {
  title: string;
  subtitle?: string;
  date?: string;
  reference?: string;
  issuer?: Party;
  recipient?: Party;
  salutation?: string;
  sections?: DocumentSection[];
  paragraphs?: string[];
  closing?: string;
  signatureName?: string;
  footer?: string;
}

export interface GeneratePdfInput {
  template: PdfTemplate;
  language?: PdfLanguage;
  filename?: string;
  /** Brand colour as hex, e.g. "#1f4e79" */
  accentColor?: string;
  data: QuoteData | CertificateData | DocumentData | Record<string, unknown>;
}

export interface GeneratePdfResult {
  filename: string;
  mimeType: "application/pdf";
  byteSize: number;
  pageCount: number;
  template: PdfTemplate;
  language: PdfLanguage;
  pdfBase64: string;
}

const A4 = { w: 595.28, h: 841.89 };

interface Labels {
  quote: string; number: string; date: string; validUntil: string; issuer: string; client: string;
  pos: string; desc: string; qty: string; unit: string; unitPrice: string; discount: string; net: string;
  subtotal: string; vat: string; total: string; vatId: string; payment: string; reverse: string; page: string;
  grossPrices: string; recipient: string; signature: string; cert: string;
}

export const PDF_LABELS: Record<Locale, Labels> = {
  en: {
    quote: "QUOTATION", number: "Quote no.", date: "Date", validUntil: "Valid until", issuer: "From", client: "To",
    pos: "#", desc: "Description", qty: "Qty", unit: "Unit", unitPrice: "Unit price", discount: "Disc.", net: "Net",
    subtotal: "Subtotal (net)", vat: "VAT", total: "Total", vatId: "VAT ID", payment: "Payment terms",
    reverse: "Reverse charge – VAT to be accounted for by the recipient.", page: "Page",
    grossPrices: "Prices include VAT.", recipient: "Presented to", signature: "Signature", cert: "CERTIFICATE",
  },
  de: {
    quote: "ANGEBOT", number: "Angebotsnummer", date: "Datum", validUntil: "Gültig bis", issuer: "Anbieter", client: "Kunde",
    pos: "Pos.", desc: "Bezeichnung", qty: "Menge", unit: "Einheit", unitPrice: "Einzelpreis", discount: "Rabatt", net: "Netto",
    subtotal: "Zwischensumme netto", vat: "MwSt.", total: "Gesamtbetrag", vatId: "UID-Nr.", payment: "Zahlungsbedingungen",
    reverse: "Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge).", page: "Seite",
    grossPrices: "Die Preise sind Bruttopreise.", recipient: "Für", signature: "Unterschrift", cert: "ZERTIFIKAT",
  },
  hu: {
    quote: "ÁRAJÁNLAT", number: "Ajánlatszám", date: "Dátum", validUntil: "Érvényes", issuer: "Ajánlattevő", client: "Ajánlatkérő",
    pos: "#", desc: "Megnevezés", qty: "Menny.", unit: "Egység", unitPrice: "Egységár", discount: "Kedv.", net: "Nettó",
    subtotal: "Nettó összesen", vat: "ÁFA", total: "Végösszeg", vatId: "Adószám", payment: "Fizetési feltételek",
    reverse: "Fordított adózás – az ÁFA-t a szolgáltatás igénybevevője fizeti.", page: "Oldal",
    grossPrices: "Az árak bruttó árak.", recipient: "Részére", signature: "Aláírás", cert: "OKLEVÉL",
  },
  fr: {
    quote: "DEVIS", number: "Devis n°", date: "Date", validUntil: "Valable jusqu'au", issuer: "Émetteur", client: "Client",
    pos: "N°", desc: "Désignation", qty: "Qté", unit: "Unité", unitPrice: "Prix unitaire", discount: "Remise", net: "Net",
    subtotal: "Total HT", vat: "TVA", total: "Total TTC", vatId: "N° TVA", payment: "Conditions de paiement",
    reverse: "Autoliquidation – TVA due par le preneur.", page: "Page",
    grossPrices: "Les prix s'entendent TTC.", recipient: "Décerné à", signature: "Signature", cert: "CERTIFICAT",
  },
  it: {
    quote: "PREVENTIVO", number: "Preventivo n.", date: "Data", validUntil: "Valido fino al", issuer: "Fornitore", client: "Cliente",
    pos: "N.", desc: "Descrizione", qty: "Qtà", unit: "Unità", unitPrice: "Prezzo unitario", discount: "Sconto", net: "Netto",
    subtotal: "Totale imponibile", vat: "IVA", total: "Totale", vatId: "P. IVA", payment: "Condizioni di pagamento",
    reverse: "Inversione contabile – IVA a carico del destinatario (reverse charge).", page: "Pagina",
    grossPrices: "I prezzi sono IVA inclusa.", recipient: "Rilasciato a", signature: "Firma", cert: "CERTIFICATO",
  },
  es: {
    quote: "PRESUPUESTO", number: "Presupuesto n.º", date: "Fecha", validUntil: "Válido hasta", issuer: "Emisor", client: "Cliente",
    pos: "N.º", desc: "Descripción", qty: "Cant.", unit: "Unidad", unitPrice: "Precio unitario", discount: "Dto.", net: "Neto",
    subtotal: "Base imponible", vat: "IVA", total: "Total", vatId: "NIF-IVA", payment: "Condiciones de pago",
    reverse: "Inversión del sujeto pasivo – IVA a cargo del destinatario.", page: "Página",
    grossPrices: "Los precios incluyen IVA.", recipient: "Otorgado a", signature: "Firma", cert: "CERTIFICADO",
  },
  ro: {
    quote: "OFERTĂ", number: "Oferta nr.", date: "Data", validUntil: "Valabilă până la", issuer: "Ofertant", client: "Client",
    pos: "Nr.", desc: "Descriere", qty: "Cant.", unit: "U.M.", unitPrice: "Preț unitar", discount: "Reducere", net: "Net",
    subtotal: "Total fără TVA", vat: "TVA", total: "Total de plată", vatId: "Cod TVA", payment: "Condiții de plată",
    reverse: "Taxare inversă – TVA datorată de beneficiar.", page: "Pagina",
    grossPrices: "Prețurile includ TVA.", recipient: "Se acordă lui", signature: "Semnătura", cert: "DIPLOMĂ",
  },
  bg: {
    quote: "ОФЕРТА", number: "Оферта №", date: "Дата", validUntil: "Валидна до", issuer: "От", client: "До", pos: "№",
    desc: "Описание", qty: "Кол.", unit: "Мярка", unitPrice: "Ед. цена", discount: "Отст.", net: "Нето", subtotal: "Междинна сума (нето)",
    vat: "ДДС", total: "Общо", vatId: "ДДС №", payment: "Условия на плащане", reverse: "Обратно начисляване – ДДС се дължи от получателя.", page: "Страница",
    grossPrices: "Цените включват ДДС.", recipient: "Връчва се на", signature: "Подпис", cert: "СЕРТИФИКАТ",
  },
  cs: {
    quote: "NABÍDKA", number: "Nabídka č.", date: "Datum", validUntil: "Platnost do", issuer: "Od", client: "Pro", pos: "Pol.",
    desc: "Popis", qty: "Mn.", unit: "Jedn.", unitPrice: "Jedn. cena", discount: "Sleva", net: "Bez DPH", subtotal: "Mezisoučet (bez DPH)",
    vat: "DPH", total: "Celkem", vatId: "DIČ", payment: "Platební podmínky", reverse: "Přenesená daňová povinnost – DPH odvede příjemce plnění.", page: "Strana",
    grossPrices: "Ceny jsou uvedeny včetně DPH.", recipient: "Uděluje se", signature: "Podpis", cert: "CERTIFIKÁT",
  },
  da: {
    quote: "TILBUD", number: "Tilbud nr.", date: "Dato", validUntil: "Gyldigt til", issuer: "Fra", client: "Til", pos: "Nr.",
    desc: "Beskrivelse", qty: "Antal", unit: "Enhed", unitPrice: "Enhedspris", discount: "Rabat", net: "Ekskl. moms", subtotal: "Subtotal (ekskl. moms)",
    vat: "Moms", total: "I alt", vatId: "Momsnr.", payment: "Betalingsbetingelser", reverse: "Omvendt betalingspligt – momsen afregnes af modtageren.", page: "Side",
    grossPrices: "Priserne er inkl. moms.", recipient: "Tildeles", signature: "Underskrift", cert: "CERTIFIKAT",
  },
  el: {
    quote: "ΠΡΟΣΦΟΡΑ", number: "Προσφορά αρ.", date: "Ημερομηνία", validUntil: "Ισχύει έως", issuer: "Από", client: "Προς", pos: "Α/Α",
    desc: "Περιγραφή", qty: "Ποσ.", unit: "Μονάδα", unitPrice: "Τιμή μονάδας", discount: "Έκπτ.", net: "Καθαρή αξία", subtotal: "Μερικό σύνολο (καθαρό)",
    vat: "ΦΠΑ", total: "Σύνολο", vatId: "ΑΦΜ", payment: "Όροι πληρωμής", reverse: "Αντίστροφη επιβάρυνση – ο ΦΠΑ αποδίδεται από τον λήπτη.", page: "Σελίδα",
    grossPrices: "Οι τιμές περιλαμβάνουν ΦΠΑ.", recipient: "Απονέμεται στον/στην", signature: "Υπογραφή", cert: "ΠΙΣΤΟΠΟΙΗΤΙΚΟ",
  },
  et: {
    quote: "PAKKUMINE", number: "Pakkumise nr", date: "Kuupäev", validUntil: "Kehtib kuni", issuer: "Saatja", client: "Saaja", pos: "Nr",
    desc: "Kirjeldus", qty: "Kogus", unit: "Ühik", unitPrice: "Ühikuhind", discount: "Allah.", net: "Neto", subtotal: "Vahesumma (neto)",
    vat: "KM", total: "Kokku", vatId: "KMKR nr", payment: "Maksetingimused", reverse: "Pöördmaksustamine – käibemaksu tasub teenuse saaja.", page: "Lehekülg",
    grossPrices: "Hinnad sisaldavad käibemaksu.", recipient: "Antud", signature: "Allkiri", cert: "SERTIFIKAAT",
  },
  fi: {
    quote: "TARJOUS", number: "Tarjous nro", date: "Päivämäärä", validUntil: "Voimassa", issuer: "Lähettäjä", client: "Vastaanottaja", pos: "Nro",
    desc: "Kuvaus", qty: "Määrä", unit: "Yks.", unitPrice: "Yksikköhinta", discount: "Ale", net: "Netto", subtotal: "Välisumma (netto)",
    vat: "ALV", total: "Yhteensä", vatId: "ALV-tunnus", payment: "Maksuehdot", reverse: "Käännetty verovelvollisuus – ostaja tilittää arvonlisäveron.", page: "Sivu",
    grossPrices: "Hinnat sisältävät ALV:n.", recipient: "Myönnetty", signature: "Allekirjoitus", cert: "TODISTUS",
  },
  ga: {
    quote: "LUACHAN", number: "Luachan uimh.", date: "Dáta", validUntil: "Bailí go dtí", issuer: "Ó", client: "Chuig", pos: "Uimh.",
    desc: "Cur síos", qty: "Qtt.", unit: "Aonad", unitPrice: "Praghas aonaid", discount: "Lasc.", net: "Glan", subtotal: "Fo-iomlán (glan)",
    vat: "CBL", total: "Iomlán", vatId: "Uimh. CBL", payment: "Téarmaí íocaíochta", reverse: "Muirear inchúlaithe – is é an faighteoir a íocfaidh an CBL.", page: "Leathanach",
    grossPrices: "Tá CBL san áireamh sna praghsanna.", recipient: "Bronnta ar", signature: "Síniú", cert: "TEASTAS",
  },
  hr: {
    quote: "PONUDA", number: "Ponuda br.", date: "Datum", validUntil: "Vrijedi do", issuer: "Od", client: "Za", pos: "R.br.",
    desc: "Opis", qty: "Kol.", unit: "Jed.", unitPrice: "Jed. cijena", discount: "Popust", net: "Neto", subtotal: "Međuzbroj (neto)",
    vat: "PDV", total: "Ukupno", vatId: "PDV ID", payment: "Uvjeti plaćanja", reverse: "Prijenos porezne obveze – PDV obračunava primatelj.", page: "Stranica",
    grossPrices: "Cijene uključuju PDV.", recipient: "Dodjeljuje se", signature: "Potpis", cert: "POTVRDA",
  },
  lt: {
    quote: "PASIŪLYMAS", number: "Pasiūlymo Nr.", date: "Data", validUntil: "Galioja iki", issuer: "Nuo", client: "Kam", pos: "Eil.",
    desc: "Aprašymas", qty: "Kiekis", unit: "Vnt.", unitPrice: "Vnt. kaina", discount: "Nuol.", net: "Be PVM", subtotal: "Tarpinė suma (be PVM)",
    vat: "PVM", total: "Iš viso", vatId: "PVM kodas", payment: "Mokėjimo sąlygos", reverse: "Atvirkštinis apmokestinimas – PVM apskaito paslaugos gavėjas.", page: "Puslapis",
    grossPrices: "Kainos nurodytos su PVM.", recipient: "Įteikiama", signature: "Parašas", cert: "SERTIFIKATAS",
  },
  lv: {
    quote: "PIEDĀVĀJUMS", number: "Piedāvājuma Nr.", date: "Datums", validUntil: "Derīgs līdz", issuer: "No", client: "Kam", pos: "Nr.",
    desc: "Apraksts", qty: "Daudz.", unit: "Vien.", unitPrice: "Vien. cena", discount: "Atlaide", net: "Neto", subtotal: "Starpsumma (neto)",
    vat: "PVN", total: "Kopā", vatId: "PVN Nr.", payment: "Maksājuma noteikumi", reverse: "Apgrieztā maksāšana – PVN nomaksā pakalpojuma saņēmējs.", page: "Lapa",
    grossPrices: "Cenās ir iekļauts PVN.", recipient: "Piešķirts", signature: "Paraksts", cert: "SERTIFIKĀTS",
  },
  mt: {
    quote: "KWOTAZZJONI", number: "Kwotazzjoni nru.", date: "Data", validUntil: "Valida sa", issuer: "Minn", client: "Lil", pos: "Nru.",
    desc: "Deskrizzjoni", qty: "Kwant.", unit: "Unità", unitPrice: "Prezz unitarju", discount: "Skont", net: "Nett", subtotal: "Subtotal (nett)",
    vat: "VAT", total: "Total", vatId: "Nru. tal-VAT", payment: "Termini ta' ħlas", reverse: "Reverse charge – il-VAT titħallas mir-riċevitur.", page: "Paġna",
    grossPrices: "Il-prezzijiet jinkludu l-VAT.", recipient: "Ippreżentat lil", signature: "Firma", cert: "ĊERTIFIKAT",
  },
  nl: {
    quote: "OFFERTE", number: "Offertenr.", date: "Datum", validUntil: "Geldig tot", issuer: "Van", client: "Aan", pos: "Nr.",
    desc: "Omschrijving", qty: "Aantal", unit: "Eenh.", unitPrice: "Eenheidsprijs", discount: "Korting", net: "Excl. btw", subtotal: "Subtotaal (excl. btw)",
    vat: "Btw", total: "Totaal", vatId: "Btw-nr.", payment: "Betalingsvoorwaarden", reverse: "Verleggingsregeling – btw te voldoen door de afnemer.", page: "Pagina",
    grossPrices: "De prijzen zijn inclusief btw.", recipient: "Uitgereikt aan", signature: "Handtekening", cert: "CERTIFICAAT",
  },
  pl: {
    quote: "OFERTA", number: "Oferta nr", date: "Data", validUntil: "Ważna do", issuer: "Od", client: "Dla", pos: "Lp.",
    desc: "Opis", qty: "Ilość", unit: "Jedn.", unitPrice: "Cena jedn.", discount: "Rabat", net: "Netto", subtotal: "Suma częściowa (netto)",
    vat: "VAT", total: "Razem", vatId: "NIP", payment: "Warunki płatności", reverse: "Odwrotne obciążenie – VAT rozlicza nabywca.", page: "Strona",
    grossPrices: "Ceny zawierają VAT.", recipient: "Przyznaje się", signature: "Podpis", cert: "CERTYFIKAT",
  },
  pt: {
    quote: "ORÇAMENTO", number: "Orçamento n.º", date: "Data", validUntil: "Válido até", issuer: "De", client: "Para", pos: "N.º",
    desc: "Descrição", qty: "Qtd.", unit: "Unid.", unitPrice: "Preço unitário", discount: "Desc.", net: "Líquido", subtotal: "Subtotal (líquido)",
    vat: "IVA", total: "Total", vatId: "NIF", payment: "Condições de pagamento", reverse: "Autoliquidação – IVA devido pelo adquirente.", page: "Página",
    grossPrices: "Os preços incluem IVA.", recipient: "Atribuído a", signature: "Assinatura", cert: "CERTIFICADO",
  },
  sk: {
    quote: "PONUKA", number: "Ponuka č.", date: "Dátum", validUntil: "Platnosť do", issuer: "Od", client: "Pre", pos: "Pol.",
    desc: "Popis", qty: "Mn.", unit: "Jedn.", unitPrice: "Jedn. cena", discount: "Zľava", net: "Bez DPH", subtotal: "Medzisúčet (bez DPH)",
    vat: "DPH", total: "Spolu", vatId: "IČ DPH", payment: "Platobné podmienky", reverse: "Prenesenie daňovej povinnosti – DPH odvedie príjemca plnenia.", page: "Strana",
    grossPrices: "Ceny sú uvedené vrátane DPH.", recipient: "Udeľuje sa", signature: "Podpis", cert: "CERTIFIKÁT",
  },
  sl: {
    quote: "PONUDBA", number: "Ponudba št.", date: "Datum", validUntil: "Velja do", issuer: "Od", client: "Za", pos: "Zap.",
    desc: "Opis", qty: "Kol.", unit: "Enota", unitPrice: "Cena/enoto", discount: "Popust", net: "Neto", subtotal: "Vmesni seštevek (neto)",
    vat: "DDV", total: "Skupaj", vatId: "ID za DDV", payment: "Plačilni pogoji", reverse: "Obrnjena davčna obveznost – DDV obračuna prejemnik.", page: "Stran",
    grossPrices: "Cene vključujejo DDV.", recipient: "Podeljeno", signature: "Podpis", cert: "POTRDILO",
  },
  sv: {
    quote: "OFFERT", number: "Offertnr", date: "Datum", validUntil: "Giltig till", issuer: "Från", client: "Till", pos: "Nr",
    desc: "Beskrivning", qty: "Antal", unit: "Enhet", unitPrice: "À-pris", discount: "Rabatt", net: "Exkl. moms", subtotal: "Delsumma (exkl. moms)",
    vat: "Moms", total: "Totalt", vatId: "Momsnr", payment: "Betalningsvillkor", reverse: "Omvänd betalningsskyldighet – momsen redovisas av köparen.", page: "Sida",
    grossPrices: "Priserna inkluderar moms.", recipient: "Tilldelas", signature: "Underskrift", cert: "CERTIFIKAT",
  },
};

const T = PDF_LABELS;

const QUOTE_FILE: Record<Locale, string> = { en: "quote", de: "angebot", hu: "arajanlat", fr: "devis", it: "preventivo", es: "presupuesto", ro: "oferta", bg: "oferta", cs: "nabidka", da: "tilbud", el: "prosfora", et: "pakkumine", fi: "tarjous", ga: "luachan", hr: "ponuda", lt: "pasiulymas", lv: "piedavajums", mt: "kwotazzjoni", nl: "offerte", pl: "oferta", pt: "orcamento", sk: "ponuka", sl: "ponudba", sv: "offert" };
const CERT_FILE: Record<Locale, string> = { en: "certificate", de: "zertifikat", hu: "oklevel", fr: "certificat", it: "certificato", es: "certificado", ro: "diploma", bg: "sertifikat", cs: "certifikat", da: "certifikat", el: "pistopoiitiko", et: "sertifikaat", fi: "todistus", ga: "teastas", hr: "potvrda", lt: "sertifikatas", lv: "sertifikats", mt: "certifikat", nl: "certificaat", pl: "certyfikat", pt: "certificado", sk: "certifikat", sl: "potrdilo", sv: "certifikat" };

function hexToRgb(hex?: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return rgb(0.12, 0.3, 0.47);
  const n = parseInt(m[1]!, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function money(n: number, currency: string, lang: PdfLanguage): string {
  const locale = INTL_LOCALE[lang];
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2 }).format(n);
  } catch {
    return n.toFixed(2) + " " + currency;
  }
}

function num(n: number, lang: PdfLanguage): string {
  const locale = INTL_LOCALE[lang];
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(n);
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of String(text ?? "").split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(""); continue; }
    let line = "";
    for (let w of words) {
      // break very long tokens
      while (font.widthOfTextAtSize(w, size) > maxWidth && w.length > 1) {
        let cut = w.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > maxWidth) cut--;
        if (line) { out.push(line); line = ""; }
        out.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      const cand = line ? line + " " + w : w;
      if (font.widthOfTextAtSize(cand, size) <= maxWidth) line = cand;
      else { if (line) out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}

interface Ctx {
  doc: PDFDocument;
  page: PDFPage;
  sans: PDFFont;
  bold: PDFFont;
  serif: PDFFont;
  serifBold: PDFFont;
  accent: RGB;
  lang: PdfLanguage;
  y: number;
  W: number;
  H: number;
  margin: number;
}

function newPage(ctx: Ctx, landscape = false) {
  ctx.page = ctx.doc.addPage(landscape ? [A4.h, A4.w] : [A4.w, A4.h]);
  const s = ctx.page.getSize();
  ctx.W = s.width; ctx.H = s.height;
  ctx.y = ctx.H - ctx.margin;
}

function text(ctx: Ctx, str: string, x: number, y: number, opts: { font?: PDFFont; size?: number; color?: RGB } = {}) {
  ctx.page.drawText(str, { x, y, font: opts.font ?? ctx.sans, size: opts.size ?? 10, color: opts.color ?? rgb(0.1, 0.1, 0.1) });
}

function rightText(ctx: Ctx, str: string, right: number, y: number, opts: { font?: PDFFont; size?: number; color?: RGB } = {}) {
  const f = opts.font ?? ctx.sans; const size = opts.size ?? 10;
  text(ctx, str, right - f.widthOfTextAtSize(str, size), y, opts);
}

function centerText(ctx: Ctx, str: string, y: number, opts: { font?: PDFFont; size?: number; color?: RGB } = {}) {
  const f = opts.font ?? ctx.sans; const size = opts.size ?? 10;
  text(ctx, str, (ctx.W - f.widthOfTextAtSize(str, size)) / 2, y, opts);
}

function partyLines(p: Party, lang: PdfLanguage): string[] {
  const t = T[lang];
  return [p.name, ...(p.addressLines ?? []), p.vatId ? t.vatId + ": " + p.vatId : "", p.email ?? "", p.phone ?? ""].filter(Boolean) as string[];
}

/** Map legacy Romanian cedilla letters to the correct comma-below forms. */
export function normalizeRomanian(x: string): string {
  return x.replace(/\u015f/g, "\u0219").replace(/\u015e/g, "\u0218").replace(/\u0163/g, "\u021b").replace(/\u0162/g, "\u021a");
}

function deepNormalize<X>(v: X): X {
  if (typeof v === "string") return normalizeRomanian(v) as unknown as X;
  if (Array.isArray(v)) return v.map(deepNormalize) as unknown as X;
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) o[k] = deepNormalize(val);
    return o as X;
  }
  return v;
}

function slug(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "document";
}

// ---------------------------------------------------------------- QUOTE
function drawQuote(ctx: Ctx, d: QuoteData) {
  const t = T[ctx.lang];
  const M = ctx.margin;
  const right = ctx.W - M;
  newPage(ctx);

  // Header bar
  ctx.page.drawRectangle({ x: 0, y: ctx.H - 70, width: ctx.W, height: 70, color: ctx.accent });
  text(ctx, d.title ?? t.quote, M, ctx.H - 45, { font: ctx.bold, size: 24, color: rgb(1, 1, 1) });
  rightText(ctx, d.issuer.name, right, ctx.H - 40, { font: ctx.bold, size: 12, color: rgb(1, 1, 1) });

  let y = ctx.H - 100;
  const meta: [string, string | undefined][] = [[t.number, d.number], [t.date, d.date], [t.validUntil, d.validUntil]];
  for (const [k, v] of meta) {
    if (!v) continue;
    rightText(ctx, k + ": " + v, right, y, { size: 9.5 });
    y -= 14;
  }

  // Parties
  let ly = ctx.H - 100;
  text(ctx, t.issuer.toUpperCase(), M, ly, { font: ctx.bold, size: 8, color: ctx.accent }); ly -= 14;
  for (const l of partyLines(d.issuer, ctx.lang)) { text(ctx, l, M, ly, { size: 9.5, font: l === d.issuer.name ? ctx.bold : ctx.sans }); ly -= 13; }
  ly -= 10;
  text(ctx, t.client.toUpperCase(), M, ly, { font: ctx.bold, size: 8, color: ctx.accent }); ly -= 14;
  for (const l of partyLines(d.client, ctx.lang)) { text(ctx, l, M, ly, { size: 9.5, font: l === d.client.name ? ctx.bold : ctx.sans }); ly -= 13; }

  ctx.y = Math.min(ly, y) - 16;
  if (d.intro) {
    for (const line of wrap(d.intro, ctx.sans, 10, right - M)) { text(ctx, line, M, ctx.y, { size: 10 }); ctx.y -= 14; }
    ctx.y -= 8;
  }

  const currency = d.currency ?? "EUR";
  const vatRate = d.reverseCharge ? 0 : (d.vatRate ?? 20);
  const hasDiscount = d.items.some((i) => (i.discountPercent ?? 0) > 0);
  // Right edges of numeric columns (right-aligned), laid out from the right margin.
  const cols = {
    pos: M,
    desc: M + 26,
    total: right - 4,
    disc: right - 80,
    price: hasDiscount ? right - 118 : right - 82,
    unit: hasDiscount ? right - 180 : right - 145,
    qty: hasDiscount ? right - 222 : right - 190,
  };
  // Keep translated column headers from colliding (e.g. Greek, Italian, Spanish).
  {
    const hw = (str: string) => ctx.bold.widthOfTextAtSize(str, 8.5);
    const priceStart = cols.price - hw(t.unitPrice);
    cols.unit = Math.min(cols.unit, priceStart - 6);
    const unitStart = cols.unit - hw(t.unit);
    cols.qty = Math.min(cols.qty, unitStart - 6);
  }
  const descWidth = cols.qty - 40 - cols.desc;

  const header = () => {
    ctx.page.drawRectangle({ x: M, y: ctx.y - 6, width: right - M, height: 20, color: ctx.accent });
    const hy = ctx.y;
    const w = { font: ctx.bold, size: 8.5, color: rgb(1, 1, 1) };
    text(ctx, t.pos, cols.pos + 4, hy, w);
    text(ctx, t.desc, cols.desc, hy, w);
    rightText(ctx, t.qty, cols.qty, hy, w);
    rightText(ctx, t.unit, cols.unit, hy, w);
    rightText(ctx, t.unitPrice, cols.price, hy, w);
    if (hasDiscount) rightText(ctx, t.discount, cols.disc, hy, w);
    rightText(ctx, t.net, cols.total, hy, w);
    ctx.y -= 24;
  };
  header();

  let subtotal = 0;
  d.items.forEach((it, idx) => {
    const gross = it.quantity * it.unitPrice;
    const lineNet = round2(gross * (1 - (it.discountPercent ?? 0) / 100));
    subtotal += lineNet;
    const lines = wrap(it.description, ctx.sans, 9.5, descWidth);
    const rowH = Math.max(1, lines.length) * 12 + 6;
    if (ctx.y - rowH < 120) { newPage(ctx); header(); }
    if (idx % 2 === 1) ctx.page.drawRectangle({ x: M, y: ctx.y - rowH + 10, width: right - M, height: rowH, color: rgb(0.95, 0.96, 0.98) });
    const ry = ctx.y;
    text(ctx, String(idx + 1), cols.pos + 4, ry, { size: 9.5 });
    lines.forEach((l, i) => text(ctx, l, cols.desc, ry - i * 12, { size: 9.5 }));
    rightText(ctx, num(it.quantity, ctx.lang), cols.qty, ry, { size: 9.5 });
    rightText(ctx, it.unit ?? "", cols.unit, ry, { size: 9.5 });
    rightText(ctx, money(it.unitPrice, currency, ctx.lang), cols.price, ry, { size: 9.5 });
    if (hasDiscount) rightText(ctx, (it.discountPercent ?? 0) > 0 ? num(it.discountPercent!, ctx.lang) + "%" : "", cols.disc, ry, { size: 9.5 });
    rightText(ctx, money(lineNet, currency, ctx.lang), cols.total, ry, { size: 9.5 });
    ctx.y -= rowH;
  });

  subtotal = round2(subtotal);
  let net = subtotal, vat = 0, total = subtotal;
  if (d.pricesIncludeVat && vatRate > 0) {
    total = subtotal;
    net = round2(total / (1 + vatRate / 100));
    vat = round2(total - net);
  } else {
    net = subtotal;
    vat = round2(net * vatRate / 100);
    total = round2(net + vat);
  }

  if (ctx.y < 200) newPage(ctx);
  ctx.y -= 6;
  ctx.page.drawLine({ start: { x: M + 280, y: ctx.y + 8 }, end: { x: right, y: ctx.y + 8 }, thickness: 0.8, color: ctx.accent });
  const sumRow = (label: string, value: string, bold = false) => {
    text(ctx, label, M + 290, ctx.y - 6, { size: bold ? 11 : 9.5, font: bold ? ctx.bold : ctx.sans });
    rightText(ctx, value, right - 4, ctx.y - 6, { size: bold ? 11 : 9.5, font: bold ? ctx.bold : ctx.sans });
    ctx.y -= bold ? 20 : 16;
  };
  sumRow(t.subtotal, money(net, currency, ctx.lang));
  sumRow(t.vat + " " + num(vatRate, ctx.lang) + "%", money(vat, currency, ctx.lang));
  ctx.page.drawRectangle({ x: M + 280, y: ctx.y - 12, width: right - M - 280, height: 22, color: ctx.accent });
  text(ctx, t.total, M + 290, ctx.y - 6, { size: 11, font: ctx.bold, color: rgb(1, 1, 1) });
  rightText(ctx, money(total, currency, ctx.lang), right - 4, ctx.y - 6, { size: 11, font: ctx.bold, color: rgb(1, 1, 1) });
  ctx.y -= 34;

  const notes: string[] = [];
  if (d.reverseCharge) notes.push(t.reverse);
  if (d.pricesIncludeVat) notes.push(t.grossPrices);
  if (d.paymentTerms) notes.push(t.payment + ": " + d.paymentTerms);
  if (d.notes) notes.push(d.notes);
  for (const n of notes) {
    for (const line of wrap(n, ctx.sans, 9, right - M)) {
      if (ctx.y < 80) newPage(ctx);
      text(ctx, line, M, ctx.y, { size: 9, color: rgb(0.25, 0.25, 0.25) }); ctx.y -= 12;
    }
    ctx.y -= 2;
  }

  // Footer on every page
  const pages = ctx.doc.getPages();
  const foot = [d.issuer.name, d.issuer.iban ? "IBAN: " + d.issuer.iban : "", d.issuer.bic ? "BIC: " + d.issuer.bic : "", d.issuer.vatId ? t.vatId + ": " + d.issuer.vatId : ""].filter(Boolean).join("  ·  ");
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 48 }, end: { x: right, y: 48 }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) });
    p.drawText(foot, { x: M, y: 34, font: ctx.sans, size: 7.5, color: rgb(0.4, 0.4, 0.4) });
    const pn = t.page + " " + (i + 1) + "/" + pages.length;
    p.drawText(pn, { x: right - ctx.sans.widthOfTextAtSize(pn, 7.5), y: 34, font: ctx.sans, size: 7.5, color: rgb(0.4, 0.4, 0.4) });
  });

  return { net, vat, total, vatRate, currency };
}

// ---------------------------------------------------------------- CERTIFICATE
function drawCertificate(ctx: Ctx, d: CertificateData) {
  const t = T[ctx.lang];
  newPage(ctx, true);
  const { W, H } = ctx;
  ctx.page.drawRectangle({ x: 24, y: 24, width: W - 48, height: H - 48, borderColor: ctx.accent, borderWidth: 4 });
  ctx.page.drawRectangle({ x: 34, y: 34, width: W - 68, height: H - 68, borderColor: ctx.accent, borderWidth: 1 });

  centerText(ctx, d.issuer, H - 90, { font: ctx.serif, size: 14, color: ctx.accent });
  if (d.issuerSubtitle) centerText(ctx, d.issuerSubtitle, H - 108, { font: ctx.serif, size: 10, color: rgb(0.35, 0.35, 0.35) });

  centerText(ctx, d.title ?? t.cert, H - 175, { font: ctx.serifBold, size: 46, color: ctx.accent });
  if (d.subtitle) centerText(ctx, d.subtitle, H - 200, { font: ctx.serif, size: 14 });

  centerText(ctx, t.recipient, H - 245, { font: ctx.serif, size: 12, color: rgb(0.35, 0.35, 0.35) });
  const nameSize = ctx.serifBold.widthOfTextAtSize(d.recipient, 32) > W - 160 ? 24 : 32;
  centerText(ctx, d.recipient, H - 285, { font: ctx.serifBold, size: nameSize });
  const nw = ctx.serifBold.widthOfTextAtSize(d.recipient, nameSize);
  ctx.page.drawLine({ start: { x: (W - nw) / 2 - 30, y: H - 298 }, end: { x: (W + nw) / 2 + 30, y: H - 298 }, thickness: 0.8, color: ctx.accent });

  let y = H - 330;
  for (const line of wrap(d.achievement, ctx.serif, 16, W - 200)) { centerText(ctx, line, y, { font: ctx.serif, size: 16 }); y -= 22; }
  if (d.description) {
    y -= 6;
    for (const line of wrap(d.description, ctx.serif, 11, W - 220)) { centerText(ctx, line, y, { font: ctx.serif, size: 11, color: rgb(0.3, 0.3, 0.3) }); y -= 15; }
  }

  const placeDate = [d.place, d.date].filter(Boolean).join(", ");
  if (placeDate) text(ctx, placeDate, 80, 110, { font: ctx.serif, size: 11 });

  const sig = (cx: number, name?: string, role?: string) => {
    ctx.page.drawLine({ start: { x: cx - 90, y: 112 }, end: { x: cx + 90, y: 112 }, thickness: 0.8, color: rgb(0.2, 0.2, 0.2) });
    const label = name ?? t.signature;
    ctx.page.drawText(label, { x: cx - ctx.serifBold.widthOfTextAtSize(label, 11) / 2, y: 96, font: ctx.serifBold, size: 11 });
    if (role) ctx.page.drawText(role, { x: cx - ctx.serif.widthOfTextAtSize(role, 9) / 2, y: 83, font: ctx.serif, size: 9, color: rgb(0.35, 0.35, 0.35) });
  };
  if (d.secondSignatory || d.secondSignatoryRole) {
    sig(W / 2 - 60, d.signatory, d.signatoryRole);
    sig(W - 190, d.secondSignatory, d.secondSignatoryRole);
  } else {
    sig(W - 190, d.signatory, d.signatoryRole);
  }
  if (d.certificateNumber) {
    const s = "No. " + d.certificateNumber;
    ctx.page.drawText(s, { x: W - 60 - ctx.serif.widthOfTextAtSize(s, 8), y: 44, font: ctx.serif, size: 8, color: rgb(0.45, 0.45, 0.45) });
  }
}

// ---------------------------------------------------------------- DOCUMENT
function drawDocument(ctx: Ctx, d: DocumentData) {
  const t = T[ctx.lang];
  const M = ctx.margin;
  const right = ctx.W - M;
  newPage(ctx);
  ctx.page.drawRectangle({ x: 0, y: ctx.H - 14, width: ctx.W, height: 14, color: ctx.accent });

  if (d.issuer) {
    let y = ctx.H - 50;
    for (const l of partyLines(d.issuer, ctx.lang)) { rightText(ctx, l, right, y, { size: 9, font: l === d.issuer.name ? ctx.bold : ctx.sans }); y -= 12; }
  }
  let y = ctx.H - 60;
  if (d.recipient) {
    for (const l of partyLines(d.recipient, ctx.lang)) { text(ctx, l, M, y, { size: 10, font: l === d.recipient.name ? ctx.bold : ctx.sans }); y -= 13; }
  }
  y = Math.min(y, ctx.H - 150) - 20;
  const metaLine = [d.reference, d.date].filter(Boolean).join("  ·  ");
  if (metaLine) { rightText(ctx, metaLine, right, y + 14, { size: 9, color: rgb(0.4, 0.4, 0.4) }); }
  for (const l of wrap(d.title, ctx.bold, 20, right - M)) { text(ctx, l, M, y, { font: ctx.bold, size: 20, color: ctx.accent }); y -= 26; }
  if (d.subtitle) { for (const l of wrap(d.subtitle, ctx.sans, 12, right - M)) { text(ctx, l, M, y, { size: 12, color: rgb(0.35, 0.35, 0.35) }); y -= 16; } }
  y -= 10;
  ctx.y = y;

  const ensure = (h: number) => { if (ctx.y - h < 70) newPage(ctx); };
  const para = (p: string, size = 10.5) => {
    for (const l of wrap(p, ctx.sans, size, right - M)) { ensure(14); text(ctx, l, M, ctx.y, { size }); ctx.y -= size + 4; }
    ctx.y -= 6;
  };
  if (d.salutation) para(d.salutation);
  for (const p of d.paragraphs ?? []) para(p);
  for (const s of d.sections ?? []) {
    if (s.heading) { ensure(30); ctx.y -= 4; text(ctx, s.heading, M, ctx.y, { font: ctx.bold, size: 13, color: ctx.accent }); ctx.y -= 20; }
    for (const p of s.paragraphs ?? []) para(p);
    for (const b of s.bullets ?? []) {
      const lines = wrap(b, ctx.sans, 10.5, right - M - 16);
      lines.forEach((l, i) => { ensure(14); if (i === 0) text(ctx, "•", M + 4, ctx.y, { size: 10.5 }); text(ctx, l, M + 16, ctx.y, { size: 10.5 }); ctx.y -= 14.5; });
    }
    ctx.y -= 4;
  }
  if (d.closing) { ctx.y -= 6; para(d.closing); }
  if (d.signatureName) {
    ensure(60); ctx.y -= 36;
    ctx.page.drawLine({ start: { x: M, y: ctx.y }, end: { x: M + 180, y: ctx.y }, thickness: 0.7 });
    ctx.y -= 14; text(ctx, d.signatureName, M, ctx.y, { size: 10 });
  }
  const pages = ctx.doc.getPages();
  pages.forEach((p, i) => {
    const f = d.footer ?? d.issuer?.name ?? "";
    p.drawText(f, { x: M, y: 34, font: ctx.sans, size: 7.5, color: rgb(0.45, 0.45, 0.45) });
    const pn = t.page + " " + (i + 1) + "/" + pages.length;
    p.drawText(pn, { x: right - ctx.sans.widthOfTextAtSize(pn, 7.5), y: 34, font: ctx.sans, size: 7.5, color: rgb(0.45, 0.45, 0.45) });
  });
}

function assertQuote(d: any): asserts d is QuoteData {
  if (!d || typeof d !== "object") throw new ApiError(400, "invalid_data", "data must be an object");
  if (!d.issuer?.name) throw new ApiError(400, "invalid_data", "quote requires data.issuer.name");
  if (!d.client?.name) throw new ApiError(400, "invalid_data", "quote requires data.client.name");
  if (!Array.isArray(d.items) || d.items.length === 0) throw new ApiError(400, "invalid_data", "quote requires at least one item in data.items");
  d.items.forEach((it: any, i: number) => {
    if (!it || typeof it.description !== "string" || !Number.isFinite(it.quantity) || !Number.isFinite(it.unitPrice)) {
      throw new ApiError(400, "invalid_data", "items[" + i + "] needs description, quantity and unitPrice");
    }
  });
  if (d.vatRate !== undefined && (!Number.isFinite(d.vatRate) || d.vatRate < 0 || d.vatRate > 100)) throw new ApiError(400, "invalid_data", "vatRate must be between 0 and 100");
}

export async function generatePdf(input: GeneratePdfInput): Promise<GeneratePdfResult & { bytes: Uint8Array; totals?: unknown }> {
  const lang: PdfLanguage = input.language ?? "de";
  if (!(LOCALES as readonly string[]).includes(lang)) throw new ApiError(400, "invalid_language", "language must be one of " + LOCALES.join(", "));
  if (!["quote", "certificate", "document"].includes(input.template)) throw new ApiError(400, "invalid_template", "template must be quote, certificate or document");
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [sans, bold, serif, serifBold] = await Promise.all([loadFont("sans"), loadFont("sansBold"), loadFont("serif"), loadFont("serifBold")]);
  const ctx: Ctx = {
    doc,
    page: undefined as unknown as PDFPage,
    sans: await doc.embedFont(sans, { subset: true }),
    bold: await doc.embedFont(bold, { subset: true }),
    serif: await doc.embedFont(serif, { subset: true }),
    serifBold: await doc.embedFont(serifBold, { subset: true }),
    accent: hexToRgb(input.accentColor),
    lang, y: 0, W: A4.w, H: A4.h, margin: 50,
  };

  let totals: unknown;
  let baseName: string;
  const data = deepNormalize(input.data) as any;
  if (input.template === "quote") {
    assertQuote(data);
    totals = drawQuote(ctx, data);
    baseName = QUOTE_FILE[lang] + (data.number ? "-" + data.number : "");
    doc.setTitle((data.title ?? T[lang].quote) + (data.number ? " " + data.number : ""));
  } else if (input.template === "certificate") {
    if (!data?.recipient || !data?.achievement || !data?.issuer) throw new ApiError(400, "invalid_data", "certificate requires data.recipient, data.achievement and data.issuer");
    drawCertificate(ctx, data);
    baseName = CERT_FILE[lang] + "-" + data.recipient;
    doc.setTitle(data.title ?? T[lang].cert);
  } else {
    if (!data?.title) throw new ApiError(400, "invalid_data", "document requires data.title");
    drawDocument(ctx, data);
    baseName = data.title;
    doc.setTitle(data.title);
  }
  doc.setProducer("EuroMCP PDF Generator");
  doc.setCreator("EuroMCP");
  const bytes = await doc.save();
  const filename = input.filename ? (input.filename.endsWith(".pdf") ? input.filename : input.filename + ".pdf") : slug(baseName) + ".pdf";
  return {
    filename,
    mimeType: "application/pdf",
    byteSize: bytes.byteLength,
    pageCount: doc.getPageCount(),
    template: input.template,
    language: lang,
    pdfBase64: Buffer.from(bytes).toString("base64"),
    bytes,
    ...(totals ? { totals } : {}),
  };
}

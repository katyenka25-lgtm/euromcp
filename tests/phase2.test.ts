import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { generatePdf } from "../src/modules/pdfGenerator/index.js";
import { calculateNoticePeriod } from "../src/modules/deadlines/noticePeriod.js";
import { LOCALES, type Locale } from "../src/core/locales.js";
import { NetlifyBlobsKeyStore, type BlobStoreLike } from "../src/auth/netlifyBlobsStore.js";
import { issueApiKey, InMemoryKeyStore } from "../src/auth/store.js";
import { handleStripeEvent } from "../src/billing/stripeWebhook.js";
import { sendApiKeyEmail } from "../src/billing/email.js";
import { handleApp } from "../src/core/app.js";
import { pdfFonts, pdfText, savePdf } from "./helpers.js";
import type { AppDeps } from "../src/core/rest.js";

const EXPECT: Record<Locale, { quote: string; vat: string; chars: string }> = {
  en: { quote: "QUOTATION", vat: "VAT", chars: "é" },
  de: { quote: "ANGEBOT", vat: "MwSt.", chars: "äöüßÄÖÜ" },
  hu: { quote: "ÁRAJÁNLAT", vat: "ÁFA", chars: "őűŐŰáéíóöúü" },
  fr: { quote: "DEVIS", vat: "TVA", chars: "éèêàçùûîôÉÀÇœ" },
  it: { quote: "PREVENTIVO", vat: "IVA", chars: "àèéìòùÀÈ" },
  es: { quote: "PRESUPUESTO", vat: "IVA", chars: "áéíóúñÑ¿¡" },
  ro: { quote: "OFERTĂ", vat: "TVA", chars: "ăâîșțĂÂÎȘȚ" },
  bg: { quote: "ОФЕРТА", vat: "ДДС", chars: "щъьюяЩЪ" },
  cs: { quote: "NABÍDKA", vat: "DPH", chars: "ěščřžůťďňĚŘ" },
  da: { quote: "TILBUD", vat: "Moms", chars: "æøåÆØÅ" },
  el: { quote: "ΠΡΟΣΦΟΡΑ", vat: "ΦΠΑ", chars: "αβγδεζηθικλμνξοπρστυφχψωάέήίόύώ" },
  et: { quote: "PAKKUMINE", vat: "KM", chars: "õäöüšž" },
  fi: { quote: "TARJOUS", vat: "ALV", chars: "äöå" },
  ga: { quote: "LUACHAN", vat: "CBL", chars: "áéíóúÁÉ" },
  hr: { quote: "PONUDA", vat: "PDV", chars: "čćđšžČĆĐ" },
  lt: { quote: "PASIŪLYMAS", vat: "PVM", chars: "ąčęėįšųūž" },
  lv: { quote: "PIEDĀVĀJUMS", vat: "PVN", chars: "āčēģīķļņšūž" },
  mt: { quote: "KWOTAZZJONI", vat: "VAT", chars: "ċġħżĊĠĦŻ" },
  nl: { quote: "OFFERTE", vat: "Btw", chars: "éëïĳ" },
  pl: { quote: "OFERTA", vat: "VAT", chars: "ąćęłńóśźżĄŁŻ" },
  pt: { quote: "ORÇAMENTO", vat: "IVA", chars: "ãõçáéíóúâêô" },
  sk: { quote: "PONUKA", vat: "DPH", chars: "áäčďéíĺľňóôŕšťúýž" },
  sl: { quote: "PONUDBA", vat: "DDV", chars: "čšžČŠŽ" },
  sv: { quote: "OFFERT", vat: "Moms", chars: "åäöÅÄÖ" },
};

describe("7-language PDF generation", () => {
  for (const lang of LOCALES) {
    it("quote + certificate + document in " + lang, async () => {
      const e = EXPECT[lang];
      const q = await generatePdf({
        template: "quote", language: lang,
        data: {
          number: "L-" + lang, date: "2026-12-23", validUntil: "2027-01-23",
          issuer: { name: "REM Rein e.U." }, client: { name: "Client " + e.chars },
          items: [{ description: "Sample " + e.chars + " șosea Ștefan țeavă Țară", quantity: 1, unitPrice: 100 }],
          reverseCharge: true,
        },
      });
      const qt = pdfText(savePdf("lang-quote-" + lang + ".pdf", q.bytes));
      expect(qt).toContain(e.quote);
      expect(qt).toContain(e.vat);
      for (const ch of e.chars) expect(qt, lang + " missing " + ch).toContain(ch);
      // legacy cedilla forms normalized to comma-below
      expect(qt).not.toMatch(/[\u015f\u0163\u015e\u0162]/);
      expect(pdfFonts(savePdf("lang-quote-" + lang + ".pdf", q.bytes))).toMatch(/DejaVuSans/);

      const c = await generatePdf({ template: "certificate", language: lang, data: { recipient: "Ana " + e.chars, achievement: "Curs " + e.chars, issuer: "REM Rein e.U." } });
      const ct = pdfText(savePdf("lang-cert-" + lang + ".pdf", c.bytes));
      expect(ct).toContain("Ana " + e.chars);

      const d = await generatePdf({ template: "document", language: lang, data: { title: "Doc " + e.chars, paragraphs: ["Text " + e.chars] } });
      expect(pdfText(savePdf("lang-doc-" + lang + ".pdf", d.bytes))).toContain("Doc " + e.chars);
    });
  }

  it("rejects unsupported language", async () => {
    await expect(generatePdf({ template: "document", language: "xx" as any, data: { title: "x" } })).rejects.toThrow(/language/);
  });
});

describe("7-language notice-period explanations", () => {
  const marker: Record<Locale, RegExp> = {
    en: /Notice period/, de: /Kündigungsfrist/, hu: /Felmondási idő/, fr: /Préavis de/, it: /Periodo di preavviso/, es: /Plazo de preaviso/, ro: /Termen de preaviz/,
    bg: /Срок на предизвестие/, cs: /Výpovědní doba/, da: /Opsigelsesvarsel/, el: /Προθεσμία προειδοποίησης/, et: /Etteteatamistähtaeg/,
    fi: /Irtisanomisaika/, ga: /Tréimhse fógra/, hr: /Otkazni rok/, lt: /Įspėjimo terminas/, lv: /Uzteikuma termiņš/, mt: /Perjodu ta' avviż/,
    nl: /Opzegtermijn/, pl: /Okres wypowiedzenia/, pt: /Prazo de pré-aviso/, sk: /Výpovedná doba/, sl: /Odpovedni rok/, sv: /Uppsägningstid/,
  };
  for (const locale of LOCALES) {
    it("locale " + locale, () => {
      const r = calculateNoticePeriod({ rule: "at_angg_employer", noticeDate: "2026-02-10", yearsOfService: 1, locale });
      expect(r.targetDate).toBe("2026-03-31");
      expect(r.locale).toBe(locale);
      expect(r.explanation).toMatch(marker[locale]);
      const p = calculateNoticePeriod({ rule: "payment_deadline", noticeDate: "2026-12-01", noticePeriod: { value: 30, unit: "days" }, language: locale });
      expect(p.explanation).toContain("2026-12-31");
    });
  }
  it("Romanian uses correct diacritics and weekday names", () => {
    const r = calculateNoticePeriod({ rule: "de_bgb_622_employee", noticeDate: "2026-02-10", locale: "ro" });
    expect(r.explanation).toContain("săptămâni");
    expect(r.targetWeekday).toBe("duminică");
  });
});

/** In-memory fake of the Netlify Blobs API surface used by the store. */
class FakeBlobs implements BlobStoreLike {
  data = new Map<string, string>();
  async get(key: string) { const v = this.data.get(key); return v === undefined ? null : JSON.parse(v); }
  async setJSON(key: string, value: unknown, options?: { onlyIfNew?: boolean }) {
    if (options?.onlyIfNew && this.data.has(key)) return { modified: false };
    this.data.set(key, JSON.stringify(value));
    return { modified: true };
  }
  async delete(key: string) { this.data.delete(key); }
  async list(options?: { prefix?: string }) {
    return { blobs: [...this.data.keys()].filter((k) => !options?.prefix || k.startsWith(options.prefix)).map((key) => ({ key })) };
  }
}

describe("NetlifyBlobsKeyStore", () => {
  it("stores hashed keys, indexes and usage", async () => {
    const store = new NetlifyBlobsKeyStore(new FakeBlobs());
    const { record, plaintext } = await issueApiKey(store, { plan: "pro", email: "A@Example.com", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1" });
    const { hashApiKey } = await import("../src/auth/store.js");
    expect((await store.getByHash(hashApiKey(plaintext)))?.id).toBe(record.id);
    expect((await store.getById(record.id))?.plan).toBe("pro");
    expect((await store.findByEmail("a@example.com")).length).toBe(1);
    expect((await store.findByStripeCustomer("cus_1")).length).toBe(1);
    expect((await store.findByStripeSubscription("sub_1")).length).toBe(1);
    expect(await store.getUsage(record.id, "2026-12")).toBe(0);
    expect(await store.incrementUsage(record.id, "2026-12")).toBe(1);
    expect(await store.incrementUsage(record.id, "2026-12")).toBe(2);
    expect(await store.getUsage(record.id, "2026-12")).toBe(2);
    expect(await store.markEventProcessed("evt_1")).toBe(true);
    expect(await store.markEventProcessed("evt_1")).toBe(false);
    expect(await store.incrementCounter("ip-1")).toBe(1);
  });

  it("persists across store instances (simulated cold start) and drives Stripe webhook", async () => {
    const blobs = new FakeBlobs();
    const s1 = new NetlifyBlobsKeyStore(blobs);
    const res = await handleStripeEvent({ id: "evt_a", type: "checkout.session.completed", data: { object: { mode: "subscription", success_url: "https://euromcp.com/?checkout=success&session_id={CHECKOUT_SESSION_ID}", customer: "cus_2", subscription: "sub_2", metadata: { plan: "business" } } } }, s1);
    expect(res.action).toBe("provisioned");
    const s2 = new NetlifyBlobsKeyStore(blobs);
    const keys = await s2.findByStripeSubscription("sub_2");
    expect(keys[0]?.plan).toBe("business");
    const dup = await handleStripeEvent({ id: "evt_a", type: "checkout.session.completed", data: { object: {} } }, s2);
    expect(dup.action).toBe("duplicate");
  });
});

function makeDeps(extra: Partial<AppDeps> = {}) {
  const store = new InMemoryKeyStore();
  const deps: AppDeps = { store, selfService: { store, keyMode: "test" }, ...extra };
  return { store, deps, call: (p: string, i?: RequestInit) => handleApp(new Request("http://localhost" + p, i), deps) };
}

describe("Self-service free keys", () => {
  it("creates a working free key, rotates previous ones, validates input", async () => {
    const { call, store } = makeDeps();
    const bad = await call("/api/v1/keys/free", { method: "POST", body: JSON.stringify({ email: "nope" }) });
    expect(bad.status).toBe(400);

    const r1 = await call("/api/v1/keys/free", { method: "POST", body: JSON.stringify({ email: "Dev@Example.com", acceptedTerms: true }) });
    expect(r1.status).toBe(201);
    const k1 = await r1.json();
    expect(k1.apiKey).toMatch(/^euai_test_/);
    expect(k1.plan).toBe("free");
    expect(k1.monthlyCallLimit).toBe(100);
    expect(k1.emailSent).toBe(false);

    const use = await call("/api/v1/vat-iban/validate-iban", { method: "POST", headers: { authorization: "Bearer " + k1.apiKey, "content-type": "application/json" }, body: JSON.stringify({ iban: "AT611904300234573201" }) });
    expect(use.status).toBe(200);

    const r2 = await call("/api/v1/keys/free", { method: "POST", body: JSON.stringify({ email: "dev@example.com", acceptedTerms: true }) });
    const k2 = await r2.json();
    expect(k2.rotatedPreviousKeys).toBe(1);
    const old = await call("/api/v1/account/usage", { headers: { authorization: "Bearer " + k1.apiKey } });
    expect(old.status).toBe(403);
    expect((await store.findByEmail("dev@example.com")).length).toBe(2);
  });

  it("rate limits repeated requests per email", async () => {
    const { call } = makeDeps();
    let last = 0;
    for (let i = 0; i < 4; i++) last = (await call("/api/v1/keys/free", { method: "POST", body: JSON.stringify({ email: "spam@example.com", acceptedTerms: true }) })).status;
    expect(last).toBe(429);
  });
});

describe("Billing endpoints", () => {
  it("reports unconfigured Stripe test mode and refuses checkout cleanly", async () => {
    const { call } = makeDeps();
    const s = await (await call("/api/v1/billing/status")).json();
    expect(s.stripeTestMode).toBe(false);
    const c = await call("/api/v1/billing/checkout", { method: "POST", body: JSON.stringify({ plan: "pro", acceptedTerms: true, companyName: "Test GmbH", vatId: "ATU69317946" }) });
    expect(c.status).toBe(503);
    expect((await c.json()).error.code).toBe("stripe_test_setup_pending");
  });

  it("refuses live Stripe keys", async () => {
    const store = new InMemoryKeyStore();
    const deps: AppDeps = { store, selfService: { store, stripeSecretKey: "sk_live_not_allowed" } };
    const c = await handleApp(new Request("http://localhost/api/v1/billing/checkout", { method: "POST", body: JSON.stringify({ plan: "pro", acceptedTerms: true, companyName: "Test GmbH", vatId: "ATU69317946" }) }), deps);
    expect(c.status).toBe(503);
  });

  it("creates a test checkout session via mocked Stripe", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push(init.method + " " + url + " " + (init.body ?? ""));
      if (String(url).includes("/prices") && init.method === "GET") return Response.json({ data: [] });
      if (String(url).includes("/prices")) return Response.json({ id: "price_test_1" });
      return Response.json({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    }) as unknown as typeof fetch;
    const store = new InMemoryKeyStore();
    const deps: AppDeps = { store, selfService: { store, stripeSecretKey: "sk_test_mock", fetchImpl } };
    const c = await handleApp(new Request("http://localhost/api/v1/billing/checkout", { method: "POST", body: JSON.stringify({ plan: "starter", email: "x@example.com", acceptedTerms: true, companyName: "Test GmbH", vatId: "ATU69317946" }) }), deps);
    expect(c.status).toBe(200);
    const b = await c.json();
    expect(b.url).toContain("checkout.stripe.com");
    expect(calls.some((x) => x.includes("unit_amount=1900"))).toBe(true);
    expect(calls.some((x) => x.includes("mode=subscription") && x.includes("metadata%5Bplan%5D=starter"))).toBe(true);
    const bad = await handleApp(new Request("http://localhost/api/v1/billing/checkout", { method: "POST", body: JSON.stringify({ plan: "free", acceptedTerms: true, companyName: "Test GmbH", vatId: "ATU69317946" }) }), deps);
    expect(bad.status).toBe(400);
  });
});

describe("Resend email hook", () => {
  it("is a no-op when not configured and never throws on failure", async () => {
    expect((await sendApiKeyEmail("a@b.c", "k", "free", {})).sent).toBe(false);
    const failing = (async () => { throw new Error("network"); }) as unknown as typeof fetch;
    const r = await sendApiKeyEmail("a@b.c", "k", "free", { resendApiKey: "re_x", from: "noreply@example.com", fetchImpl: failing });
    expect(r.sent).toBe(false);
  });
});

describe("Portal assets", () => {
  it("has translations for all 7 languages and llms.txt", () => {
    const src = readFileSync("public/i18n.js", "utf8");
    for (const l of LOCALES) expect(src).toMatch(new RegExp("\\n  " + l + ": \\{"));
    const llms = readFileSync("public/llms.txt", "utf8");
    expect(llms).toContain("/api/v1/openapi.json");
    expect(llms).toContain("/mcp");
  });
});

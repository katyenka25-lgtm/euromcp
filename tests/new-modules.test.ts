import { describe, expect, it } from "vitest";
import { validateEmail } from "../src/modules/email/validate.js";
import { isDisposableDomain } from "../src/modules/email/disposable.js";
import { cleanWebpage } from "../src/modules/webpage/clean.js";
import { extractInvoice } from "../src/modules/invoiceExtract/extract.js";
import { extractPdfText } from "../src/modules/invoiceExtract/pdfText.js";
import { assertPublicHttpUrl, isPrivateIp } from "../src/core/ssrf.js";
import { pinnedFetch, PinnedFetchError } from "../src/modules/webpage/pinnedFetch.js";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { AddressInfo } from "node:net";
import { generateEinvoice } from "../src/modules/einvoice/index.js";
import { generatePdf } from "../src/modules/pdfGenerator/index.js";
import { KEYS, makeApp, mcp, mcpToolResult, rest } from "./helpers.js";
import { DEMO_GLOBAL_DAILY_LIMIT, DEMO_TOOLS, DEMO_VISITOR_DAILY_LIMIT } from "../src/core/demo.js";
import { handleSite } from "../src/site/handler.js";
import { robotsTxt, sitemapXml } from "../src/site/render.js";
import { TOOL_PAGES, MODULE_PAGES } from "../src/site/catalog.js";
import { SUPPORTED_LOCALES } from "../src/core/locales.js";

describe("email / domain validator", () => {
  it("accepts a normal address and flags role + typo + disposable", async () => {
    const ok = await validateEmail({ email: "Person@Example.com", checkDns: false });
    expect(ok.validSyntax).toBe(true);
    expect(ok.asciiDomain).toBe("example.com");
    const role = await validateEmail({ email: "office@firma.at", checkDns: false });
    expect(role.roleAddress).toBe(true);
    const typo = await validateEmail({ email: "ada@gmial.com", checkDns: false });
    expect(typo.typoHint?.suggestedDomain).toBe("gmail.com");
    const disp = await validateEmail({ email: "x@mailinator.com", checkDns: false });
    expect(disp.disposable).toBe(true);
    expect(isDisposableDomain("guerrillamail.com")).toBe(true);
    const bad = await validateEmail({ email: "not-an-email", checkDns: false });
    expect(bad.validSyntax).toBe(false);
  });

  it("uses injected DNS lookups and never claims SMTP", async () => {
    const r = await validateEmail({ domain: "example.com" }, {
      resolveMx: (async () => [{ exchange: "mail.example.com", priority: 10 }]) as any,
      resolve4: (async () => ["93.184.216.34"]) as any,
      resolve6: (async () => []) as any,
    });
    expect(r.dns.hasMx).toBe(true);
    expect(r.deliverableHint).toBe("likely");
    expect(r.notes.join(" ")).toMatch(/No SMTP/i);
  });
});

describe("webpage cleaner + SSRF", () => {
  it("extracts main content from raw HTML", async () => {
    const r = await cleanWebpage({ html: "<html lang='de'><head><title>Hallo</title><meta name='description' content='Demo'></head><body><nav>Skip</nav><main><h1>Titel</h1><p>Wichtiger Text.</p></main><footer>Unten</footer></body></html>" });
    expect(r.title).toBe("Hallo");
    expect(r.language).toBe("de");
    expect(r.text).toContain("Wichtiger Text");
    expect(r.text).not.toContain("Skip");
    expect(r.markdown).toContain("# Titel");
  });

  it("blocks private, loopback, link-local and metadata targets", async () => {
    expect(isPrivateIp("127.0.0.1")).toBe(true);
    expect(isPrivateIp("10.0.0.5")).toBe(true);
    expect(isPrivateIp("192.168.1.1")).toBe(true);
    expect(isPrivateIp("169.254.169.254")).toBe(true);
    expect(isPrivateIp("::1")).toBe(true);
    expect(isPrivateIp("64:ff9b::192.0.2.1")).toBe(true);
    expect(isPrivateIp("2002:c000:0201::1")).toBe(true);
    expect(isPrivateIp("ff02::1")).toBe(true);
    expect(isPrivateIp("224.0.0.1")).toBe(true);
    expect((await assertPublicHttpUrl("http://127.0.0.1/")).ok).toBe(false);
    expect((await assertPublicHttpUrl("http://localhost/x")).ok).toBe(false);
    expect((await assertPublicHttpUrl("https://169.254.169.254/latest")).ok).toBe(false);
    expect((await assertPublicHttpUrl("file:///etc/passwd")).ok).toBe(false);
    expect((await assertPublicHttpUrl("https://example.com:8443/")).ok).toBe(false);
    await expect(cleanWebpage({ url: "http://127.0.0.1/" }, { skipDns: true })).rejects.toMatchObject({ code: "ssrf_blocked" });
  });

  it("re-checks redirects and enforces size limits", async () => {
    const fetchImpl = (async (url: string) => {
      if (String(url).includes("start")) return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } });
      return new Response("ok", { status: 200, headers: { "content-type": "text/html" } });
    }) as any;
    await expect(cleanWebpage({ url: "https://example.com/start" }, { fetchImpl, skipDns: true })).rejects.toMatchObject({ code: "ssrf_blocked" });
    const bin = (async () => new Response("MZ", { status: 200, headers: { "content-type": "application/octet-stream" } })) as any;
    await expect(cleanWebpage({ url: "https://example.com/file.bin" }, { fetchImpl: bin, skipDns: true })).rejects.toMatchObject({ code: "unsupported_media_type" });
  });

  it("fetches through the real pinnedFetch path against a local server", async () => {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.url === "/gzip") {
        const body = gzipSync(Buffer.from("<html><body><main><p>Compressed page</p></main></body></html>"));
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-encoding": "gzip" });
        res.end(body);
        return;
      }
      if (req.url === "/empty") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.url === "/huge") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.write("x".repeat(2048));
        res.end("y".repeat(2048));
        return;
      }
      if (req.url === "/slow") {
        res.writeHead(200, { "content-type": "text/html" });
        res.write("<html><body><p>start</p>");
        setTimeout(() => { try { res.end("<p>late</p></body></html>"); } catch { /* closed */ } }, 500);
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><body><main><h1>Local</h1><p>Pinned fetch works.</p></main></body></html>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = "http://pinned.test:" + port;
    try {
      const ctrl = new AbortController();
      const page = await pinnedFetch(new URL(base + "/"), "127.0.0.1", { signal: ctrl.signal, headers: { host: "pinned.test:" + port } });
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("Pinned fetch works");

      const gz = await pinnedFetch(new URL(base + "/gzip"), "127.0.0.1", { signal: new AbortController().signal, headers: { host: "pinned.test:" + port } });
      expect(await gz.text()).toContain("Compressed page");
      expect(gz.headers.get("content-encoding")).toBeNull();

      const empty = await pinnedFetch(new URL(base + "/empty"), "127.0.0.1", { signal: new AbortController().signal, headers: { host: "pinned.test:" + port } });
      expect(empty.status).toBe(204);
      expect(await empty.text()).toBe("");

      await expect(pinnedFetch(new URL(base + "/huge"), "127.0.0.1", { signal: new AbortController().signal, headers: { host: "pinned.test:" + port }, maxBytes: 1000 }))
        .rejects.toMatchObject({ code: "payload_too_large" });

      const slowCtrl = new AbortController();
      const slow = pinnedFetch(new URL(base + "/slow"), "127.0.0.1", { signal: slowCtrl.signal, headers: { host: "pinned.test:" + port } });
      setTimeout(() => slowCtrl.abort(), 50);
      await expect(slow).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
  });
});

describe("invoice extractor", () => {
  it("extracts fields from plain text with checksums", async () => {
    const r = await extractInvoice({
      text: "Invoice number: RE-2026-0042\nInvoice date: 23.12.2026\nDue date: 06.01.2027\nVAT ID: ATU12345678\nIBAN: AT61 1904 3002 3457 3201\nNet: 100,00\nVAT 20%: 20,00\nGross: 120,00 EUR",
    });
    expect(r.method).toBe("rules-text");
    expect(r.invoiceNumber.value).toBe("RE-2026-0042");
    expect(r.issueDate.value).toBe("2026-12-23");
    expect(r.seller.vatId.value).toBe("ATU12345678");
    expect(r.iban.value).toBe("AT611904300234573201");
    expect(r.currency.value).toBe("EUR");
    expect(r.limitations.join(" ")).toMatch(/OCR/);
  });

  it("reuses the e-invoice parser when XML is embedded in a PDF", async () => {
    const g = await generateEinvoice({
      format: "zugferd-pdf", locale: "de", invoiceNumber: "RE-XML-1", issueDate: "2026-12-23",
      seller: { name: "REM Rein e.U.", country: "AT", vatId: "ATU12345678" },
      buyer: { name: "Kunde GmbH", country: "DE", vatId: "DE123456789" },
      items: [{ description: "Service", quantity: 1, unitPrice: 100, vatRate: 20 }],
      payment: { iban: "AT61 1904 3002 3457 3201" },
    } as any);
    const r = await extractInvoice({ pdfBase64: g.pdfBase64 });
    expect(r.method).toBe("embedded-xml");
    expect(r.invoiceNumber.value).toBe("RE-XML-1");
    expect(r.totals.gross.value).toBe(120);
    expect(r.iban.value).toBe("AT611904300234573201");
  });

  it("extracts some text from a generated text PDF and warns when empty", async () => {
    const pdf = await generatePdf({ template: "document", language: "en", data: { title: "Invoice RE-2026-0099", paragraphs: ["Invoice number: RE-2026-0099", "Gross: 50.00 EUR"] } });
    const extracted = extractPdfText(pdf.bytes);
    expect(extracted.text.length).toBeGreaterThan(0);
    const empty = extractPdfText(new Uint8Array(Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF")));
    expect(empty.warnings.join(" ")).toMatch(/OCR|No extractable/i);
  });
});

describe("REST + MCP for the new modules", () => {
  it("requires an API key on the normal endpoints", async () => {
    const { call } = await makeApp();
    expect((await rest(call, "/api/v1/email/validate", { email: "a@example.com", checkDns: false })).status).toBe(401);
    expect((await rest(call, "/api/v1/web/clean", { html: "<p>Hi</p>" })).status).toBe(401);
    expect((await rest(call, "/api/v1/invoice/extract", { text: "Invoice" })).status).toBe(401);
    expect((await mcp(call, "tools/call", { name: "validate_email", arguments: { email: "a@example.com", checkDns: false } })).status).toBe(401);
  });

  it("runs the new tools over REST and MCP with a key", async () => {
    const { call } = await makeApp();
    const email = await (await rest(call, "/api/v1/email/validate", { email: "info@example.com", checkDns: false }, KEYS.pro)).json();
    expect(email.validSyntax).toBe(true);
    expect(email.roleAddress).toBe(true);
    const web = await (await rest(call, "/api/v1/web/clean", { html: "<main><h1>Hi</h1><p>Body</p></main>" }, KEYS.pro)).json();
    expect(web.text).toContain("Body");
    const inv = await (await rest(call, "/api/v1/invoice/extract", { text: "Invoice number: INV-1\nIBAN AT61 1904 3002 3457 3201\nGross: 10.00 EUR" }, KEYS.pro)).json();
    expect(inv.iban.value).toBe("AT611904300234573201");
    const m = mcpToolResult(await (await mcp(call, "tools/call", { name: "validate_email", arguments: { email: "a@example.com", checkDns: false } }, KEYS.free)).json());
    expect(m.validSyntax).toBe(true);
  });
});

describe("keyless demo", () => {
  it("lists allowed tools and rejects unsafe ones", async () => {
    const { call } = await makeApp();
    const info = await (await call("/api/v1/demo")).json();
    expect(info.tools).toEqual([...DEMO_TOOLS]);
    expect(info.visitorDailyLimit).toBe(DEMO_VISITOR_DAILY_LIMIT);
    expect(info.globalDailyLimit).toBe(DEMO_GLOBAL_DAILY_LIMIT);
    const denied = await rest(call, "/api/v1/demo", { tool: "create_approval", input: { title: "x", summary: "y" } });
    expect(denied.status).toBe(400);
    expect((await denied.json()).error.code).toBe("demo_tool_not_allowed");
    const fetchDenied = await rest(call, "/api/v1/demo", { tool: "clean_webpage", input: { url: "https://example.com" } });
    expect(fetchDenied.status).toBe(400);
  });

  it("runs a cheap tool without a key and still requires a key on REST", async () => {
    const { call } = await makeApp();
    const r = await call("/api/v1/demo", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 DemoTest", "x-nf-client-connection-ip": "203.0.113.9" },
      body: JSON.stringify({ tool: "validate_iban", input: { iban: "AT61 1904 3002 3457 3201" } }),
    });
    expect(r.status).toBe(200);
    expect((await r.json()).valid).toBe(true);
    expect((await rest(call, "/api/v1/vat-iban/validate-iban", { iban: "AT61 1904 3002 3457 3201" })).status).toBe(401);
  });

  it("enforces the per-visitor daily limit without storing a raw IP in the response", async () => {
    const { call } = await makeApp();
    const headers = { "content-type": "application/json", "user-agent": "Mozilla/5.0 LimitTest", "x-nf-client-connection-ip": "198.51.100.20" };
    let last = 0;
    for (let i = 0; i < DEMO_VISITOR_DAILY_LIMIT; i++) {
      const r = await call("/api/v1/demo", { method: "POST", headers, body: JSON.stringify({ tool: "validate_iban", input: { iban: "AT61 1904 3002 3457 3201" } }) });
      last = r.status;
    }
    expect(last).toBe(200);
    const blocked = await call("/api/v1/demo", { method: "POST", headers, body: JSON.stringify({ tool: "validate_iban", input: { iban: "AT61 1904 3002 3457 3201" } }) });
    expect(blocked.status).toBe(429);
    const body = await blocked.text();
    expect(body).not.toContain("198.51.100.20");
    const rotatedUa = await call("/api/v1/demo", { method: "POST", headers: { ...headers, "user-agent": "Mozilla/5.0 OtherBrowser" }, body: JSON.stringify({ tool: "validate_iban", input: { iban: "AT61 1904 3002 3457 3201" } }) });
    expect(rotatedUa.status).toBe(429);
  });

  it("does not consume demo quota when input is invalid", async () => {
    const { call } = await makeApp();
    const headers = { "content-type": "application/json", "user-agent": "Mozilla/5.0 InvalidDemo", "x-nf-client-connection-ip": "198.51.100.21" };
    const bad = await call("/api/v1/demo", { method: "POST", headers, body: JSON.stringify({ tool: "validate_iban", input: {} }) });
    expect(bad.status).toBe(400);
    const ok = await call("/api/v1/demo", { method: "POST", headers, body: JSON.stringify({ tool: "validate_iban", input: { iban: "AT61 1904 3002 3457 3201" } }) });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("x-demo-remaining")).toBe(String(DEMO_VISITOR_DAILY_LIMIT - 1));
  });
});

describe("crawlable tool pages, robots and sitemap", () => {
  it("serves robots.txt without API, MCP or approval paths", async () => {
    const { call } = await makeApp();
    const r = await call("/robots.txt");
    expect(r.status).toBe(200);
    const t = await r.text();
    expect(t).toContain("Disallow: /api/");
    expect(t).toContain("Disallow: /mcp");
    expect(t).toContain("Disallow: /approve");
    expect(t).toContain("Sitemap: https://euromcp.com/sitemap.xml");
    expect(robotsTxt()).toBe(t);
  });

  it("serves a sitemap covering every language and tool page", async () => {
    const { call } = await makeApp();
    const xml = await (await call("/sitemap.xml")).text();
    expect(xml).toContain("https://euromcp.com/de/tools/validate-iban");
    expect(xml).toContain("https://euromcp.com/hu/tools/email");
    for (const lang of SUPPORTED_LOCALES) expect(xml).toContain("https://euromcp.com/" + lang + "/tools");
    expect(sitemapXml()).toContain("<urlset");
    expect(TOOL_PAGES.length).toBe(22);
    expect(MODULE_PAGES.length).toBe(11);
  });

  it("renders localized tool pages with canonical, hreflang, OG tags and beacon.js", async () => {
    const { call } = await makeApp();
    const r = await call("/de/tools/validate-iban");
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('lang="de"');
    expect(html).toContain('rel="canonical" href="https://euromcp.com/de/tools/validate-iban"');
    expect(html).toContain('hreflang="hu"');
    expect(html).toContain('property="og:image"');
    expect(html).toContain("/beacon.js");
    expect(html).toContain("IBAN prüfen");
    expect(html).toContain("Prüft eine IBAN offline");
    const hu = await (await call("/hu/tools/email")).text();
    expect(hu).toContain("E-mail");
    const home = handleSite(new Request("http://localhost/fr/"));
    expect(home?.status).toBe(200);
    const homeHtml = await home!.text();
    expect(homeHtml).toContain('lang="fr"');
    expect(homeHtml).toContain("Outils business européens pour agents IA");
    expect(homeHtml).not.toContain(">EU business tools for AI agents<");
    const pl = await (await call("/pl/tools/validate-iban")).text();
    expect(pl).toContain("Sprawdź IBAN");
    expect(pl).toContain("Sprawdza IBAN offline");
    expect(pl).not.toContain("Validate an IBAN (EU/EEA");
  });
});

describe("public HTML script tags", () => {
  it("closes script tags without escaped slashes on every public HTML page", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const files = readdirSync("public").filter((f) => f.endsWith(".html"));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const html = readFileSync("public/" + file, "utf8");
      expect(html, file).not.toMatch(/<\\\/script>/);
      const opens = html.match(/<script\b/gi) ?? [];
      const closes = html.match(/<\/script>/gi) ?? [];
      expect(closes.length, file + " script close count").toBe(opens.length);
    }
  });

  it("declares site function paths as a static string array Netlify can parse", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("netlify/functions/site.mts", "utf8");
    expect(src).not.toMatch(/\.\.\./);
    expect(src).not.toMatch(/flatMap|LANGS/);
    const block = /export const config[\s\S]*?path:\s*\[([\s\S]*?)\]/.exec(src);
    expect(block).toBeTruthy();
    const paths = [...block![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    expect(paths).toContain("/robots.txt");
    expect(paths).toContain("/sitemap.xml");
    expect(paths).toContain("/de/*");
    expect(paths).toContain("/hu/");
    expect(paths.every((p) => p.startsWith("/"))).toBe(true);
    expect(paths.length).toBeGreaterThanOrEqual(4 + 24 * 3);
    const toml = readFileSync("netlify.toml", "utf8");
    expect(toml).toContain("public/index.html");
    expect(toml).toContain("public/i18n.js");
  });

  it("keeps a real API key out of https install URLs", async () => {
    const { readFileSync } = await import("node:fs");
    const js = readFileSync("public/app.js", "utf8");
    expect(js).toContain("cursor://anysphere.cursor-deeplink/mcp/install");
    expect(js).toContain("vscode:mcp/install?");
    expect(js).toContain("YOUR_API_KEY");
    expect(js).toMatch(/if \(realKey\)/);
  });
});

(function () {
  // All 24 official EU languages, ordered by ISO code: [code, native name]
  var LANGS = [["bg", "Български"], ["cs", "Čeština"], ["da", "Dansk"], ["de", "Deutsch"], ["el", "Ελληνικά"], ["en", "English"],
    ["es", "Español"], ["et", "Eesti"], ["fi", "Suomi"], ["fr", "Français"], ["ga", "Gaeilge"], ["hr", "Hrvatski"],
    ["hu", "Magyar"], ["it", "Italiano"], ["lt", "Lietuvių"], ["lv", "Latviešu"], ["mt", "Malti"], ["nl", "Nederlands"],
    ["pl", "Polski"], ["pt", "Português"], ["ro", "Română"], ["sk", "Slovenčina"], ["sl", "Slovenščina"], ["sv", "Svenska"]];
  function langLabel(p) { return p[1] + " (" + p[0].toUpperCase() + ")"; }
  var I18N = window.I18N;
  var lang = "en";

  function pathLang() {
    var m = /^\/([a-z]{2})(?:\/|$)/.exec(location.pathname);
    return m && I18N[m[1]] ? m[1] : null;
  }
  function detectLang() {
    var fromPath = pathLang();
    if (fromPath) return fromPath;
    try { var s = localStorage.getItem("euai_lang"); if (s && I18N[s]) return s; } catch (e) {}
    var nav = (navigator.languages || [navigator.language || "en"]);
    for (var i = 0; i < nav.length; i++) { var c = String(nav[i]).slice(0, 2).toLowerCase(); if (I18N[c]) return c; }
    return "en";
  }
  function t(k) { return (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k; }

  function applyLang(l) {
    lang = I18N[l] ? l : "en";
    document.documentElement.lang = lang;
    try { localStorage.setItem("euai_lang", lang); } catch (e) {}
    document.querySelectorAll("[data-i18n]").forEach(function (el) { el.textContent = t(el.getAttribute("data-i18n")); });
    var ls = document.getElementById("langSelect"); if (ls) ls.value = lang;
    var tl = document.getElementById("tryLang"); if (tl) tl.value = lang;
    document.title = (t("hero_title") || "EuroMCP") + " · EuroMCP";
    renderPricing();
    fillSample(true);
    document.querySelectorAll('a[href*="/tools"]').forEach(function (a) {
      var href = a.getAttribute("href") || "";
      a.setAttribute("href", href.replace(/^\/[a-z]{2}\/tools/, "/" + lang + "/tools"));
    });
    refreshInstall();
  }

  var langSelect = document.getElementById("langSelect");
  LANGS.forEach(function (p) {
    var o = document.createElement("option"); o.value = p[0]; o.textContent = langLabel(p); o.lang = p[0];
    langSelect.appendChild(o);
  });
  langSelect.addEventListener("change", function () {
    var next = langSelect.value;
    try { localStorage.setItem("euai_lang", next); } catch (e) {}
    applyLang(next);
    if (location.pathname === "/" || /^\/[a-z]{2}\/?$/.test(location.pathname)) {
      try { history.replaceState(null, "", "/" + next + "/" + location.hash); } catch (e) {}
    }
  });
  var tryLangSel = document.getElementById("tryLang");
  LANGS.forEach(function (p) {
    var o = document.createElement("option"); o.value = p[0]; o.textContent = langLabel(p); o.lang = p[0];
    tryLangSel.appendChild(o);
  });

  // ---------- copy helpers
  function copyText(text, btn) {
    var done = function () { if (btn) { var old = btn.textContent; btn.textContent = t("key_copied"); setTimeout(function () { btn.textContent = old; }, 1500); } };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, done); else done();
  }
  document.querySelectorAll("[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () { copyText(document.getElementById(b.getAttribute("data-copy")).textContent, b); });
  });

  // ---------- free key
  var keyForm = document.getElementById("keyForm");
  keyForm.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var err = document.getElementById("keyErr"); err.hidden = true;
    var btn = keyForm.querySelector("button"); btn.disabled = true;
    var keyTerms = document.getElementById("keyTerms");
    if (!keyTerms.checked) { err.textContent = t("terms_required"); err.hidden = false; btn.disabled = false; keyTerms.focus(); return; }
    try {
      var res = await fetch("/api/v1/keys/free", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: document.getElementById("keyEmail").value, acceptedTerms: keyTerms.checked === true }) });
      var data = await res.json();
      if (!res.ok) throw new Error((data.error && data.error.message) || ("HTTP " + res.status));
      document.getElementById("keyValue").textContent = data.apiKey;
      document.getElementById("keyOut").hidden = false;
      document.getElementById("tryKey").value = data.apiKey;
      try { localStorage.setItem("euai_key", data.apiKey); } catch (e) {}
    } catch (e) { err.textContent = t("err") + ": " + e.message; err.hidden = false; }
    btn.disabled = false;
  });
  document.getElementById("keyCopy").addEventListener("click", function (e) { copyText(document.getElementById("keyValue").textContent, e.currentTarget); });
  try { var saved = localStorage.getItem("euai_key"); if (saved) document.getElementById("tryKey").value = saved; } catch (e) {}
  document.getElementById("tryKey").addEventListener("input", function () { refreshInstall(); });

  // ---------- try it live
  var SAMPLES = {
    iban: { path: "/api/v1/vat-iban/validate-iban", body: function () { return { iban: "AT61 1904 3002 3457 3201" }; } },
    vat: { path: "/api/v1/vat-iban/validate-vat", body: function () { return { vatNumber: "ATU12345678" }; } },
    notice: { path: "/api/v1/deadlines/notice-period", body: function (l) { return { rule: "at_angg_employer", noticeDate: "2026-02-10", yearsOfService: 1, locale: l, adjustToBusinessDay: true }; } },
    pdf: { path: "/api/v1/pdf/generate", body: function (l) { return { template: "quote", language: l, data: { number: "DEMO-001", date: "2026-12-23", validUntil: "2027-01-23", issuer: { name: "REM Rein e.U.", addressLines: ["Fő utca 1.", "Budapest"], vatId: "HU12345678" }, client: { name: "Müller & Söhne Größe GmbH", addressLines: ["Königsallee 5", "Düsseldorf"] }, items: [{ description: "Takarítás / Reinigung / curățenie: ăâîșț őű äö ß éàç ñ", quantity: 2, unit: "h", unitPrice: 45 }, { description: "Ablaktisztítás", quantity: 10, unitPrice: 12, discountPercent: 10 }], vatRate: 20 } }; } },
  };
    var invoice = function (fmt) { return function (l) { return { format: fmt, locale: l, invoiceNumber: "RE-2026-0042", issueDate: "2026-12-23", dueDate: "2027-01-06", currency: "EUR",
      seller: { name: "REM Rein e.U.", street: "Musterstraße 1", postalCode: "1010", city: "Wien", country: "AT", vatId: "ATU12345678", email: "office@example.at" },
      buyer: { name: "Müller & Söhne Größe GmbH", street: "Königsallee 5", postalCode: "40212", city: "Düsseldorf", country: "DE", vatId: "DE123456789" },
      items: [{ description: "Büroreinigung / Irodatakarítás / curățenie: ăâîșț őű äö ß", quantity: 12, unit: "h", unitPrice: 38.5, vatRate: 20 }, { description: "Material / anyag", quantity: 3, unit: "pcs", unitPrice: 14.9, vatRate: 10 }],
      payment: { iban: "AT61 1904 3002 3457 3201", bic: "BKAUATWW" } }; }; };
    SAMPLES.zugferd = { path: "/api/v1/einvoice/generate", body: invoice("zugferd-pdf") };
    SAMPLES.ebi = { path: "/api/v1/einvoice/generate", body: invoice("ebinterface-xml") };
    SAMPLES.parse = { path: "/api/v1/einvoice/parse", body: function () {
      if (lastInvoice && lastInvoice.pdfBase64) return { pdfBase64: lastInvoice.pdfBase64, includeXml: false };
      if (lastInvoice && lastInvoice.xml) return { xml: lastInvoice.xml };
      return { xml: "<?xml version=\"1.0\"?><eb:Invoice xmlns:eb=\"http://www.ebinterface.at/schema/6p1/\" eb:DocumentType=\"Invoice\" eb:InvoiceCurrency=\"EUR\"><eb:InvoiceNumber>DEMO-1</eb:InvoiceNumber><eb:InvoiceDate>2026-12-23</eb:InvoiceDate><eb:Biller><eb:VATIdentificationNumber>ATU12345678</eb:VATIdentificationNumber><eb:Address><eb:Name>REM Rein e.U.</eb:Name><eb:Street>Musterstraße 1</eb:Street><eb:Town>Wien</eb:Town><eb:ZIP>1010</eb:ZIP><eb:Country eb:CountryCode=\"AT\">AT</eb:Country></eb:Address></eb:Biller><eb:InvoiceRecipient><eb:Address><eb:Name>Kunde GmbH</eb:Name><eb:Street>Hauptstraße 2</eb:Street><eb:Town>Berlin</eb:Town><eb:ZIP>10115</eb:ZIP><eb:Country eb:CountryCode=\"DE\">DE</eb:Country></eb:Address></eb:InvoiceRecipient><eb:Details><eb:ItemList><eb:ListLineItem><eb:Description>Reinigung</eb:Description><eb:Quantity eb:Unit=\"h\">2</eb:Quantity><eb:UnitPrice>50</eb:UnitPrice><eb:TaxItem><eb:TaxableAmount>100</eb:TaxableAmount><eb:TaxPercent eb:TaxCategoryCode=\"S\">20</eb:TaxPercent></eb:TaxItem><eb:LineItemAmount>100</eb:LineItemAmount></eb:ListLineItem></eb:ItemList></eb:Details><eb:Tax><eb:VAT><eb:Item><eb:TaxableAmount>100</eb:TaxableAmount><eb:TaxPercent eb:TaxCategoryCode=\"S\">20</eb:TaxPercent><eb:Amount>20</eb:Amount></eb:Item></eb:VAT></eb:Tax><eb:TotalGrossAmount>120</eb:TotalGrossAmount></eb:Invoice>" };
    } };
    var AT = { en: "Approve payment of invoice RE-2026-0042", de: "Zahlung der Rechnung RE-2026-0042 freigeben", hu: "A RE-2026-0042 számla kifizetésének jóváhagyása", fr: "Approuver le paiement de la facture RE-2026-0042", it: "Approva il pagamento della fattura RE-2026-0042", es: "Aprobar el pago de la factura RE-2026-0042", ro: "Aprobă plata facturii RE-2026-0042" };
    var AS = {"en": "The AI agent wants to pay 645.75 EUR to the supplier. Please review and approve or reject.", "de": "Der KI-Agent möchte 645,75 EUR an den Lieferanten zahlen. Bitte prüfen und genehmigen oder ablehnen.", "hu": "Az AI-ügynök 645,75 EUR-t szeretne kifizetni a szállítónak. Kérjük, ellenőrizze, majd hagyja jóvá vagy utasítsa el.", "fr": "L'agent IA souhaite payer 645,75 EUR au fournisseur. Veuillez vérifier puis approuver ou refuser.", "it": "L'agente IA vuole pagare 645,75 EUR al fornitore. Controlla e approva o rifiuta.", "es": "El agente de IA quiere pagar 645,75 EUR al proveedor. Revisa y aprueba o rechaza.", "ro": "Agentul AI dorește să plătească 645,75 EUR furnizorului. Vă rugăm să verificați și să aprobați sau să respingeți."};
    SAMPLES.approval = { path: "/api/v1/approvals/create", body: function (l) { return { title: AT[l] || AT.en, summary: AS[l] || AS.en, details: { amount: "645.75 EUR", recipient: "Müller & Söhne Größe GmbH", iban: "AT61 1904 3002 3457 3201", invoice: "RE-2026-0042" }, locale: l, expiresInMinutes: 1440 }; } };
    SAMPLES.approvalGet = { path: "/api/v1/approvals/get", body: function () { return { id: lastApprovalId || "apr_..." }; } };
    SAMPLES.email = { path: "/api/v1/email/validate", demo: "validate_email", body: function () { return { email: "office@example.com", checkDns: true }; } };
    SAMPLES.vatcalc = { path: "/api/v1/eu-vat-calc", demo: "calculate_eu_vat", body: function () { return { amount: 100, sellerCountry: "AT", buyerCountry: "DE", customerType: "B2B", buyerVatId: "DE123456789" }; } };
    SAMPLES.holiday = { path: "/api/v1/deadlines/holidays", demo: "list_holidays", body: function () { return { country: "AT", year: 2026, region: "W" }; } };
    SAMPLES.webpage = { path: "/api/v1/web/clean", body: function () { return { html: "<html lang='en'><head><title>Demo</title></head><body><nav>Menu</nav><main><h1>Hello</h1><p>Clean main content for agents.</p></main><footer>Footer</footer></body></html>", format: "markdown" }; } };
    SAMPLES.invoice = { path: "/api/v1/invoice/extract", body: function () { return { text: "Invoice number: RE-2026-0042\nInvoice date: 2026-12-23\nVAT ID: ATU12345678\nIBAN: AT61 1904 3002 3457 3201\nNet: 100.00\nVAT 20%: 20.00\nGross: 120.00 EUR" }; } };
    SAMPLES.iban.demo = "validate_iban";
    SAMPLES.vat.demo = "validate_vat";

  var lastInvoice = null;
  var lastApprovalId = null;
  var lastSample = "";
  function fillSample(keepEdited) {
    var tool = document.getElementById("tryTool").value;
    var l = document.getElementById("tryLang").value || lang;
    var next = JSON.stringify(SAMPLES[tool].body(l), null, 2);
    var box = document.getElementById("tryBody");
    if (keepEdited && box.value && lastSample && box.value !== lastSample) return;
    box.value = next;
    lastSample = next;
  }
  document.getElementById("tryTool").addEventListener("change", fillSample);
  document.getElementById("tryLang").addEventListener("change", fillSample);

  document.getElementById("tryRun").addEventListener("click", async function () {
    var out = document.getElementById("tryOut");
    var dl = document.getElementById("tryDownload"); dl.hidden = true;
    var op = document.getElementById("tryOpen"); op.hidden = true;
    var key = document.getElementById("tryKey").value.trim();
    var tool = document.getElementById("tryTool").value;
    var body;
    try { body = JSON.parse(document.getElementById("tryBody").value); } catch (e) { out.textContent = t("err") + ": invalid JSON"; return; }
    out.textContent = t("loading");
    try {
      var sample = SAMPLES[tool];
      var res;
      if (!key && sample.demo) {
        res = await fetch("/api/v1/demo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool: sample.demo, input: body }) });
      } else {
        res = await fetch(sample.path, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify(body) });
      }
      var data = await res.json();
      out.textContent = "HTTP " + res.status + "\n" + JSON.stringify(data, null, 2);
      if (res.ok && (tool === "zugferd" || tool === "ebi")) lastInvoice = data;
      if (res.ok && tool === "approval" && data.id) lastApprovalId = data.id;
      if (res.ok && data.approvalUrl && tool === "approval") { op.href = data.approvalUrl; op.hidden = false; }
      if (res.ok && data.xml && !data.pdfBase64 && (tool === "ebi" || tool === "zugferd")) {
        dl.href = URL.createObjectURL(new Blob([data.xml], { type: "application/xml" }));
        dl.download = data.filename || "invoice.xml";
        dl.textContent = t("try_xml");
        dl.hidden = false;
      } else if (tool === "pdf" || tool === "zugferd") { dl.textContent = t("try_download"); }
      if (res.ok && (tool === "pdf" || tool === "zugferd") && data.pdfBase64) {
        var bin = atob(data.pdfBase64); var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        dl.href = URL.createObjectURL(new Blob([arr], { type: "application/pdf" }));
        dl.download = data.filename || "sample.pdf";
        dl.hidden = false;
      }
    } catch (e) { out.textContent = t("err") + ": " + e.message; }
  });

  // ---------- pricing
  var PLANS = [
    { id: "free", name: "Free", price: 0, calls: 100 },
    { id: "starter", name: "Starter", price: 19, calls: 2500 },
    { id: "pro", name: "Pro", price: 49, calls: 15000, featured: true },
    { id: "business", name: "Business", price: 129, calls: 60000 },
  ];
  var stripeReady = false;
  var stripeLive = false;
  function fmtCalls(n) { return n.toLocaleString(lang === "en" ? "en-GB" : lang); }
  function renderPricing() {
    var grid = document.getElementById("pricingGrid"); if (!grid) return;
    grid.innerHTML = "";
    PLANS.forEach(function (p) {
      var el = document.createElement("article"); el.className = "card plan" + (p.featured ? " featured" : "");
      var btn;
      if (p.id === "free") btn = '<a class="btn primary" href="#key">' + t("price_free") + "</a>";
      else if (stripeReady) btn = '<button class="btn primary" data-plan="' + p.id + '">' + (stripeLive ? t("price_buy").replace(/\s*\([^)]*\)\s*$/, "") : t("price_buy")) + "</button>";
      else btn = '<span class="tag">' + t("price_pending") + "</span>";
      el.innerHTML = "<h3>" + p.name + '</h3><div class="price">' + p.price + " € <small>" + t("price_month") + '</small></div><ul><li>' + fmtCalls(p.calls) + " " + t("price_calls") + "</li></ul>" + btn;
      grid.appendChild(el);
    });
    grid.querySelectorAll("button[data-plan]").forEach(function (b) {
      b.addEventListener("click", async function () {
        b.disabled = true;
        var msg = document.getElementById("checkoutMsg");
        try {
          var company = document.getElementById("paidCompany").value.trim();
          var vat = document.getElementById("paidVat").value.trim();
          var paidTerms = document.getElementById("paidTerms").checked === true;
          var paidEmail = document.getElementById("paidEmail").value.trim();
          if (company.length < 2 || !vat || !paidTerms) {
            msg.textContent = t("paid_required");
            msg.classList.add("error");
            b.disabled = false;
            document.getElementById("checkoutDetails").scrollIntoView({ behavior: "smooth", block: "center" });
            return;
          }
          var payload = { plan: b.dataset.plan, companyName: company, vatId: vat, acceptedTerms: true };
          if (paidEmail) payload.email = paidEmail;
          var res = await fetch("/api/v1/billing/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
          var data = await res.json();
          if (res.ok && data.url) { window.location.href = data.url; return; }
          msg.textContent = (data.error && data.error.message) || ("HTTP " + res.status);
        } catch (e) { msg.textContent = e.message; }
        b.disabled = false;
      });
    });
    document.getElementById("stripeNote").textContent = stripeReady && !stripeLive ? t("price_testnote") : "";
  }
  fetch("/api/v1/billing/status").then(function (r) { return r.json(); }).then(function (s) { stripeReady = !!s.stripeTestMode || !!s.checkoutEnabled; stripeLive = !!s.stripeLiveMode; renderPricing(); }).catch(function () {});

  var params = new URLSearchParams(location.search);
  if (params.get("checkout") === "success") document.getElementById("checkoutMsg").textContent = "✓ Checkout completed" + (stripeLive ? "" : " (Stripe test mode)") + ". Your API key will be provisioned by the webhook.";

  // ---------- docs
  var origin = location.origin;
  document.getElementById("mcpUrl").textContent = origin + "/mcp";
  document.getElementById("curlCode").textContent =
    'curl -X POST ' + origin + '/api/v1/vat-iban/validate-iban \\\n  -H "Authorization: Bearer $EUAI_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"iban":"AT61 1904 3002 3457 3201"}\'\n\n' +
    'curl -X POST ' + origin + '/api/v1/deadlines/notice-period \\\n  -H "Authorization: Bearer $EUAI_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"rule":"de_bgb_622_employee","noticeDate":"2026-02-10","locale":"de"}\'';
  function currentApiKey() {
    var typed = (document.getElementById("tryKey") && document.getElementById("tryKey").value.trim()) || "";
    if (typed) return typed;
    var shown = document.getElementById("keyValue") && document.getElementById("keyValue").textContent.trim();
    return shown || "";
  }
  function refreshInstall() {
    var key = currentApiKey() || "YOUR_API_KEY";
    var mcpUrl = origin + "/mcp";
    var cursorCfg = { url: mcpUrl, headers: { Authorization: "Bearer " + key } };
    var vscodeCfg = { name: "euromcp", type: "http", url: mcpUrl, headers: { Authorization: "Bearer " + key } };
    var cursorEl = document.getElementById("cursorSnippet");
    var vscodeEl = document.getElementById("vscodeSnippet");
    var claudeEl = document.getElementById("claudeSnippet");
    if (cursorEl) cursorEl.textContent = JSON.stringify({ mcpServers: { euromcp: cursorCfg } }, null, 2);
    if (vscodeEl) vscodeEl.textContent = JSON.stringify({ servers: { euromcp: { type: "http", url: mcpUrl, headers: { Authorization: "Bearer " + key } } } }, null, 2);
    if (claudeEl) claudeEl.textContent = 'claude mcp add --transport http euromcp ' + mcpUrl + ' --header "Authorization: Bearer ' + key + '"';
    var cursorBtn = document.getElementById("installCursor");
    var vscodeBtn = document.getElementById("installVscode");
    var realKey = currentApiKey();
    var placeholderCfg = { url: mcpUrl, headers: { Authorization: "Bearer YOUR_API_KEY" } };
    if (cursorBtn) {
      if (realKey) {
        var b64 = btoa(JSON.stringify(cursorCfg));
        cursorBtn.href = "cursor://anysphere.cursor-deeplink/mcp/install?name=euromcp&config=" + encodeURIComponent(b64);
      } else {
        cursorBtn.href = "https://cursor.com/install-mcp?name=euromcp&config=" + encodeURIComponent(btoa(JSON.stringify(placeholderCfg)));
      }
      cursorBtn.textContent = t("install_cursor");
    }
    if (vscodeBtn) {
      if (realKey) {
        vscodeBtn.href = "vscode:mcp/install?" + encodeURIComponent(JSON.stringify(vscodeCfg));
      } else {
        vscodeBtn.href = "https://vscode.dev/redirect/mcp/install?name=euromcp&config=" + encodeURIComponent(JSON.stringify({ type: "http", url: mcpUrl, headers: { Authorization: "Bearer YOUR_API_KEY" } }));
      }
      vscodeBtn.textContent = t("install_vscode");
    }
    var mcpCode = document.getElementById("mcpCode");
    if (mcpCode) mcpCode.textContent = JSON.stringify({ mcpServers: { euromcp: cursorCfg } }, null, 2) +
      "\n\n# Claude Code\nclaude mcp add --transport http euromcp " + mcpUrl + ' --header "Authorization: Bearer ' + key + '"';
  }
  refreshInstall();
  document.getElementById("n8nCode").textContent = "HTTP Request node\n  Method: POST\n  URL: " + origin + "/api/v1/deadlines/add-business-days\n  Header: Authorization = Bearer YOUR_API_KEY\n  Body (JSON): { \"startDate\": \"2026-12-23\", \"businessDays\": 5, \"country\": \"AT\", \"region\": \"W\" }\n\nMCP Client node\n  Endpoint: " + origin + "/mcp\n  Header: Authorization = Bearer YOUR_API_KEY";

  applyLang(detectLang());
})();

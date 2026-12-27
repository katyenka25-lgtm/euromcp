import { describe, expect, it } from "vitest";
import { KEYS, makeApp, mcp, mcpToolResult, pdfInfo, pdfText, rest, savePdf } from "./helpers.js";

describe("REST API", () => {
  it("health and openapi are public", async () => {
    const { call } = await makeApp();
    const h = await call("/api/v1/health");
    expect(h.status).toBe(200);
    expect((await h.json()).status).toBe("ok");
    const o = await call("/api/v1/openapi.json");
    expect(o.status).toBe(200);
    const spec = await o.json();
    expect(spec.openapi).toBe("3.1.0");
    for (const p of ["/api/v1/vat-iban/validate-iban", "/api/v1/vat-iban/validate-vat", "/api/v1/deadlines/holidays", "/api/v1/deadlines/is-business-day", "/api/v1/deadlines/add-business-days", "/api/v1/deadlines/business-days-between", "/api/v1/deadlines/notice-period", "/api/v1/pdf/generate", "/api/v1/account/usage"]) {
      expect(spec.paths[p], p).toBeDefined();
    }
    expect(spec.paths["/api/v1/vat-iban/validate-iban"].post.requestBody.content["application/json"].schema.properties.iban).toBeDefined();
  });

  it("validates input with Zod (400) and unknown routes (404)", async () => {
    const { call } = await makeApp();
    const bad = await rest(call, "/api/v1/deadlines/add-business-days", { startDate: "23.12.2026", businessDays: "x", country: "AT" }, KEYS.pro);
    expect(bad.status).toBe(400);
    const body = await bad.json();
    expect(body.error.code).toBe("validation_error");
    expect(body.error.details.length).toBeGreaterThan(0);
    const missing = await rest(call, "/api/v1/vat-iban/validate-iban", {}, KEYS.pro);
    expect(missing.status).toBe(400);
    const nf = await rest(call, "/api/v1/does-not-exist", {}, KEYS.pro);
    expect(nf.status).toBe(404);
    const invalidDate = await rest(call, "/api/v1/deadlines/is-business-day", { date: "2026-02-30", country: "AT" }, KEYS.pro);
    expect(invalidDate.status).toBe(400);
    const badJson = await call("/api/v1/vat-iban/validate-iban", { method: "POST", headers: { authorization: "Bearer " + KEYS.pro }, body: "{nope" });
    expect(badJson.status).toBe(400);
    const wrongMethod = await call("/api/v1/vat-iban/validate-iban", { method: "GET", headers: { authorization: "Bearer " + KEYS.pro } });
    expect(wrongMethod.status).toBe(405);
  });

  it("serves all module endpoints", async () => {
    const { call } = await makeApp();
    const iban = await (await rest(call, "/api/v1/vat-iban/validate-iban", { iban: "AT61 1904 3002 3457 3201" }, KEYS.pro)).json();
    expect(iban.valid).toBe(true);
    const vat = await (await rest(call, "/api/v1/vat-iban/validate-vat", { vatNumber: "ATU12345678" }, KEYS.pro)).json();
    expect(vat.formatValid).toBe(true);
    expect(vat.vies.status).toBe("skipped");
    const hol = await (await rest(call, "/api/v1/deadlines/holidays", { country: "DE", year: 2026, region: "BY" }, KEYS.pro)).json();
    expect(hol.region).toBe("BY");
    const add = await (await rest(call, "/api/v1/deadlines/add-business-days", { startDate: "2026-12-23", businessDays: 2, country: "AT" }, KEYS.pro)).json();
    expect(add.resultDate).toBe("2026-12-28");
    const between = await (await rest(call, "/api/v1/deadlines/business-days-between", { startDate: "2026-12-21", endDate: "2026-12-28", country: "AT" }, KEYS.pro)).json();
    expect(between.businessDays).toBe(4);
    const np = await (await rest(call, "/api/v1/deadlines/notice-period", { rule: "at_angg_employer", noticeDate: "2026-02-10", yearsOfService: 1 }, KEYS.pro)).json();
    expect(np.targetDate).toBe("2026-03-31");
  });

  it("PDF endpoint returns JSON base64 or raw application/pdf", async () => {
    const { call } = await makeApp();
    const payload = { template: "certificate", language: "de", data: { recipient: "Jörg Müller-Straße", achievement: "Erfolgreiche Teilnahme an der Schulung für Führungskräfte – Größe zeigen", issuer: "REM Rein e.U.", date: "2026-12-23" } };
    const j = await rest(call, "/api/v1/pdf/generate", payload, KEYS.pro);
    expect(j.status).toBe(200);
    const meta = await j.json();
    expect(meta.mimeType).toBe("application/pdf");
    expect(meta.pageCount).toBe(1);
    expect(Buffer.from(meta.pdfBase64, "base64").subarray(0, 4).toString()).toBe("%PDF");

    const raw = await rest(call, "/api/v1/pdf/generate?format=pdf", payload, KEYS.pro);
    expect(raw.headers.get("content-type")).toBe("application/pdf");
    const file = savePdf("rest-certificate-de.pdf", Buffer.from(await raw.arrayBuffer()));
    expect(pdfInfo(file)).toMatch(/Pages:\s+1/);
    const t = pdfText(file);
    expect(t).toContain("ZERTIFIKAT");
    expect(t).toContain("Jörg Müller-Straße");

    const accept = await rest(call, "/api/v1/pdf/generate", payload, KEYS.pro, { accept: "application/pdf" });
    expect(accept.headers.get("content-type")).toBe("application/pdf");
  });
});

describe("MCP server (Streamable HTTP)", () => {
  it("allows unauthenticated read-only discovery (initialize, ping, tools/list) for directory health checks", async () => {
    const { call } = await makeApp();
    const init = await mcp(call, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "glama-health", version: "1" } });
    expect(init.status).toBe(200);
    expect((await init.json()).result.serverInfo.name).toBe("euromcp");

    const ping = await mcp(call, "ping", {});
    expect(ping.status).toBe(200);

    const list = await mcp(call, "tools/list", {});
    expect(list.status).toBe(200);
    const tools = (await list.json()).result.tools;
    expect(tools).toHaveLength(22);

    const note = await call("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
    expect(note.status).toBeLessThan(300);

    // An invalid key is still rejected, even for discovery.
    const bad = await mcp(call, "tools/list", {}, "nope");
    expect(bad.status).toBe(401);
    expect((await bad.json()).error.code).toBe("invalid_api_key");
  });

  it("requires API key for tools/call and for batches containing tools/call", async () => {
    const { call } = await makeApp();
    const r = await mcp(call, "tools/call", { name: "validate_iban", arguments: { iban: "DE89 3704 0044 0532 0130 00" } });
    expect(r.status).toBe(401);
    expect((await r.json()).error.code).toBe("missing_api_key");

    const batch = await call("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "validate_iban", arguments: { iban: "DE89 3704 0044 0532 0130 00" } } },
      ]),
    });
    expect(batch.status).toBe(401);
    expect((await batch.json()).error.code).toBe("missing_api_key");

    const unknown = await mcp(call, "tools/somethingelse", {});
    expect(unknown.status).toBe(401);
  });

  it("initialize handshake works", async () => {
    const { call } = await makeApp();
    const r = await mcp(call, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }, KEYS.pro);
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.result.serverInfo.name).toBe("euromcp");
  });

  it("tools/list exposes all module tools and is free of quota", async () => {
    const { call, store, ids } = await makeApp();
    const r = await mcp(call, "tools/list", {}, KEYS.free);
    expect(r.status).toBe(200);
    const j = await r.json();
    const names = j.result.tools.map((t: any) => t.name).sort();
    expect(names).toEqual(["add_business_days", "anonymize_pii", "business_days_between", "calculate_eu_vat", "calculate_notice_period", "cancel_approval", "clean_webpage", "create_approval", "extract_invoice", "generate_einvoice", "generate_pdf", "generate_sepa_qr", "get_approval", "get_ecb_exchange_rates", "get_usage", "is_business_day", "list_approvals", "list_holidays", "parse_einvoice", "validate_email", "validate_iban", "validate_vat"]);
    for (const t of j.result.tools) expect(t.inputSchema.type).toBe("object");
    expect(await store.getUsage(ids.free!, new Date().toISOString().slice(0, 7))).toBe(0);
  });

  it("tools/call runs modules and consumes quota", async () => {
    const { call } = await makeApp();
    const r = await mcp(call, "tools/call", { name: "validate_iban", arguments: { iban: "DE89 3704 0044 0532 0130 00" } }, KEYS.pro);
    expect(r.status).toBe(200);
    expect(r.headers.get("x-ratelimit-remaining")).toBe("14999");
    const res = mcpToolResult(await r.json());
    expect(res.valid).toBe(true);
    expect(res.bankCode).toBe("37040044");

    const h = mcpToolResult(await (await mcp(call, "tools/call", { name: "list_holidays", arguments: { country: "AT", year: 2026, region: "S" } }, KEYS.pro)).json());
    expect(h.holidays.some((x: any) => x.localName === "Rupertitag")).toBe(true);

    const n = mcpToolResult(await (await mcp(call, "tools/call", { name: "calculate_notice_period", arguments: { rule: "de_bgb_622_employee", noticeDate: "2026-02-10" } }, KEYS.pro)).json());
    expect(n.targetDate).toBe("2026-03-15");

    const p = mcpToolResult(await (await mcp(call, "tools/call", { name: "generate_pdf", arguments: { template: "quote", language: "hu", data: { issuer: { name: "REM Rein e.U." }, client: { name: "Ügyfél Kft." }, items: [{ description: "Takarítás őű", quantity: 1, unitPrice: 100 }] } } }, KEYS.pro)).json());
    const file = savePdf("mcp-quote-hu.pdf", Buffer.from(p.pdfBase64, "base64"));
    expect(pdfText(file)).toContain("Takarítás őű");

    const u = mcpToolResult(await (await mcp(call, "tools/call", { name: "get_usage", arguments: {} }, KEYS.pro)).json());
    expect(u.plan).toBe("pro");
    expect(u.used).toBe(5);
  });

  it("returns tool errors for invalid arguments", async () => {
    const { call } = await makeApp();
    const r = await mcp(call, "tools/call", { name: "list_holidays", arguments: { country: "AT", year: "twenty" } }, KEYS.pro);
    const j = await r.json();
    // SDK may reject schema before handler; either JSON-RPC error or isError result
    if (j.result) {
      expect(j.result.isError).toBe(true);
    } else {
      expect(j.error).toBeDefined();
    }
    const bad = await mcp(call, "tools/call", { name: "calculate_notice_period", arguments: { rule: "at_b2b_end_of_month", noticeDate: "2026-01-01" } }, KEYS.pro);
    const bj = await bad.json();
    expect(bj.result.isError).toBe(true);
    expect(bj.result.content[0].text).toMatch(/noticePeriod/);
  });

  it("rejects GET (stateless) and answers OPTIONS preflight", async () => {
    const { call } = await makeApp();
    const g = await call("/mcp", { method: "GET", headers: { authorization: "Bearer " + KEYS.pro } });
    expect(g.status).toBe(405);
    const o = await call("/mcp", { method: "OPTIONS" });
    expect(o.status).toBe(204);
  });
});

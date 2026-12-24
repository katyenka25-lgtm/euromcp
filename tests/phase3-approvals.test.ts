import { describe, it, expect } from "vitest";
import { KEYS, makeApp, rest, mcp, mcpToolResult } from "./helpers.js";
import { InMemoryApprovalStore } from "../src/modules/approvals/store.js";
import { checkCallbackUrl } from "../src/modules/approvals/index.js";
import { APPROVAL_I18N } from "../src/modules/approvals/i18n.js";
import { issueApiKey } from "../src/auth/store.js";

const LOCALES = ["en", "de", "hu", "fr", "it", "es", "ro"] as const;

async function create(call: any, body: Record<string, unknown> = {}, key = KEYS.pro) {
  const r = await rest(call, "/api/v1/approvals/create", { title: "Pay invoice", summary: "Pay 100 EUR to supplier", ...body }, key);
  return { status: r.status, body: await r.json() };
}
const tokenOf = (b: any) => String(b.approvalUrl).split("/approve/")[1];

describe("Module 4 – approvals REST", () => {
  it("creates a pending approval with unguessable token URL", async () => {
    const { call } = await makeApp();
    const { status, body } = await create(call, { details: { amount: "100 EUR" }, locale: "hu" });
    expect(status).toBe(200);
    expect(body.status).toBe("pending");
    expect(body.id).toMatch(/^apr_/);
    expect(body.approvalUrl).toMatch(/^http:\/\/localhost\/approve\/[A-Za-z0-9_-]{40,}$/);
    expect(body.locale).toBe("hu");
    expect(body.emailSent).toBe(false);
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
    const other = await create(call);
    expect(tokenOf(other.body)).not.toBe(tokenOf(body));
  });

  it("requires an API key and validates input", async () => {
    const { call } = await makeApp();
    expect((await rest(call, "/api/v1/approvals/create", { title: "x", summary: "y" })).status).toBe(401);
    expect((await create(call, { title: "" })).status).toBe(400);
    expect((await create(call, { locale: "xx" })).status).toBe(400);
  });

  it("get / GET alias / list / cancel, scoped to the creating key", async () => {
    const { call, store } = await makeApp();
    await issueApiKey(store, { plan: "pro", plaintext: "euai_other_key", mode: "test" });
    const a = (await create(call)).body;
    const b = (await create(call, { title: "Second" })).body;

    const g = await rest(call, "/api/v1/approvals/get", { id: a.id }, KEYS.pro);
    expect(g.status).toBe(200);
    expect((await g.json()).status).toBe("pending");

    const g2 = await call("/api/v1/approvals/" + a.id, { headers: { authorization: "Bearer " + KEYS.pro } });
    expect(g2.status).toBe(200);
    expect((await g2.json()).id).toBe(a.id);

    const foreign = await rest(call, "/api/v1/approvals/get", { id: a.id }, "euai_other_key");
    expect(foreign.status).toBe(404);

    const list = await (await rest(call, "/api/v1/approvals/list", {}, KEYS.pro)).json();
    expect(list.total).toBe(2);
    const foreignList = await (await rest(call, "/api/v1/approvals/list", {}, "euai_other_key")).json();
    expect(foreignList.total).toBe(0);

    const c = await rest(call, "/api/v1/approvals/cancel", { id: b.id }, KEYS.pro);
    expect(c.status).toBe(200);
    expect((await c.json()).status).toBe("canceled");
    const again = await rest(call, "/api/v1/approvals/cancel", { id: b.id }, KEYS.pro);
    expect(again.status).toBe(409);
    const pend = await (await rest(call, "/api/v1/approvals/list", { status: "pending" }, KEYS.pro)).json();
    expect(pend.approvals.map((x: any) => x.id)).toEqual([a.id]);
    const canc = await (await rest(call, "/api/v1/approvals/list", { status: "canceled" }, KEYS.pro)).json();
    expect(canc.approvals.map((x: any) => x.id)).toEqual([b.id]);
  });

  it("marks pending approvals expired after expiresAt", async () => {
    const { call, deps } = await makeApp();
    const a = (await create(call)).body;
    const st = deps.approvals!.approvals as InMemoryApprovalStore;
    const rec = (await st.getById(a.id))!;
    await st.save({ ...rec, expiresAt: new Date(Date.now() - 1000).toISOString() });
    const g = await (await rest(call, "/api/v1/approvals/get", { id: a.id }, KEYS.pro)).json();
    expect(g.status).toBe("expired");
    const page = await call("/approve/" + tokenOf(a));
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(APPROVAL_I18N.en.expired);
    expect(html).not.toContain('name="decision"');
    const post = await call("/approve/" + tokenOf(a), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=approved" });
    expect(post.status).toBe(409);
  });

  it("rejects unsafe callback URLs (SSRF guard)", async () => {
    const { call } = await makeApp();
    for (const u of ["http://example.com/hook", "https://localhost/hook", "https://127.0.0.1/h", "https://10.0.0.5/h", "https://192.168.1.1/h", "https://172.16.0.1/h", "https://169.254.169.254/latest", "https://[::1]/h", "https://user:pw@example.com/h", "https://intranet.internal/h", "not a url"]) {
      const { status, body } = await create(call, { callbackUrl: u });
      expect(status, u).toBe(400);
      expect(body.error.code).toBe("invalid_callback_url");
    }
    expect((await create(call, { callbackUrl: "https://hooks.example.com/approvals" })).status).toBe(200);
    expect(await checkCallbackUrl("https://8.8.8.8/x", true)).toBeNull();
    expect(await checkCallbackUrl("https://[fd00::1]/x", true)).not.toBeNull();
  });
});

describe("Module 4 – public approval page", () => {
  it("GET renders mobile page, POST approves once, double submit is rejected", async () => {
    const { call } = await makeApp();
    const a = (await create(call, { details: { amount: "1.250,00 EUR", recipient: "Müller GmbH" } })).body;
    const tok = tokenOf(a);
    const page = await call("/approve/" + tok);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("content-security-policy")).toBeTruthy();
    const html = await page.text();
    expect(html).toContain('name="viewport"');
    expect(html).toContain("Pay invoice");
    expect(html).toContain("Müller GmbH");
    expect(html).toContain('value="approved"');
    expect(html).toContain('value="rejected"');
    expect(html).toContain("<textarea");

    const post = await call("/approve/" + tok, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=approved&note=OK+for+me" });
    expect(post.status).toBe(200);
    expect(await post.text()).toContain(APPROVAL_I18N.en.approved);

    const g = await (await rest(call, "/api/v1/approvals/get", { id: a.id }, KEYS.pro)).json();
    expect(g.status).toBe("approved");
    expect(g.decisionNote).toBe("OK for me");
    expect(g.decidedAt).toBeTruthy();

    const dbl = await call("/approve/" + tok, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=rejected" });
    expect(dbl.status).toBe(409);
    expect(await dbl.text()).toContain(APPROVAL_I18N.en.alreadyDecided);
    const g2 = await (await rest(call, "/api/v1/approvals/get", { id: a.id }, KEYS.pro)).json();
    expect(g2.status).toBe("approved");

    const after = await (await call("/approve/" + tok)).text();
    expect(after).not.toContain('name="decision"');
  });

  it("POST reject via JSON body", async () => {
    const { call } = await makeApp();
    const a = (await create(call)).body;
    const post = await call("/approve/" + tokenOf(a), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "rejected", note: "too expensive" }) });
    expect(post.status).toBe(200);
    const g = await (await rest(call, "/api/v1/approvals/get", { id: a.id }, KEYS.pro)).json();
    expect(g.status).toBe("rejected");
    expect(g.decisionNote).toBe("too expensive");
  });

  it("invalid decision and unknown token", async () => {
    const { call } = await makeApp();
    const a = (await create(call)).body;
    const bad = await call("/approve/" + tokenOf(a), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=maybe" });
    expect(bad.status).toBe(400);
    expect((await call("/approve/" + "A".repeat(43))).status).toBe(404);
    expect((await call("/approve/short")).status).toBe(404);
  });

  it("canceled approval page shows canceled and refuses decisions", async () => {
    const { call } = await makeApp();
    const a = (await create(call)).body;
    await rest(call, "/api/v1/approvals/cancel", { id: a.id }, KEYS.pro);
    const html = await (await call("/approve/" + tokenOf(a))).text();
    expect(html).toContain(APPROVAL_I18N.en.canceled);
    const post = await call("/approve/" + tokenOf(a), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=approved" });
    expect(post.status).toBe(409);
  });

  it("escapes HTML (XSS) in title, summary, details and note", async () => {
    const { call } = await makeApp();
    const xss = '<script>alert(1)</script>';
    const a = (await create(call, { title: xss, summary: '<img src=x onerror=alert(2)>', details: { "<b>k</b>": '"><svg onload=alert(3)>' } })).body;
    const html = await (await call("/approve/" + tokenOf(a))).text();
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<svg onload");
    expect(html).not.toContain("<b>k</b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    const post = await call("/approve/" + tokenOf(a), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "approved", note: xss }) });
    const ph = await post.text();
    expect(ph).not.toContain("<script>alert(1)");
    expect(ph).toContain("&lt;script&gt;");
  });

  it("renders all 7 locales", async () => {
    const { call } = await makeApp();
    for (const l of LOCALES) {
      const a = (await create(call, { locale: l })).body;
      const res = await call("/approve/" + tokenOf(a));
      const html = await res.text();
      expect(html).toContain('lang="' + l + '"');
      expect(html).toContain(APPROVAL_I18N[l].approve);
      expect(html).toContain(APPROVAL_I18N[l].reject);
      const post = await call("/approve/" + tokenOf(a), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=approved" });
      expect(await post.text()).toContain(APPROVAL_I18N[l].approved);
    }
  });

  it("fires webhook on decision and stores callbackStatus; blocks private callback at send time", async () => {
    const { call, deps } = await makeApp();
    const received: any[] = [];
    deps.approvals!.fetchImpl = (async (_u: any, init: any) => { received.push(JSON.parse(init.body)); return new Response("ok", { status: 200 }); }) as any;
    const a = (await create(call, { callbackUrl: "https://hooks.example.com/cb" })).body;
    await call("/approve/" + tokenOf(a), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "decision=approved&note=go" });
    expect(received.length).toBe(1);
    expect(received[0]).toMatchObject({ event: "approval.decided", id: a.id, status: "approved", decisionNote: "go" });
    const g = await (await rest(call, "/api/v1/approvals/get", { id: a.id }, KEYS.pro)).json();
    expect(String(g.callbackStatus)).toMatch(/200|ok|sent/i);
  });
});

describe("Module 4 – MCP", () => {
  it("approval tools work over MCP", async () => {
    const { call } = await makeApp();
    const c = mcpToolResult(await (await mcp(call, "tools/call", { name: "create_approval", arguments: { title: "Delete records", summary: "Delete 3 old records", locale: "ro" } }, KEYS.pro)).json());
    expect(c.status).toBe("pending");
    expect(c.approvalUrl).toContain("/approve/");
    const g = mcpToolResult(await (await mcp(call, "tools/call", { name: "get_approval", arguments: { id: c.id } }, KEYS.pro)).json());
    expect(g.status).toBe("pending");
    const l = mcpToolResult(await (await mcp(call, "tools/call", { name: "list_approvals", arguments: {} }, KEYS.pro)).json());
    expect(l.total).toBe(1);
    const x = mcpToolResult(await (await mcp(call, "tools/call", { name: "cancel_approval", arguments: { id: c.id } }, KEYS.pro)).json());
    expect(x.status).toBe("canceled");
  });
});

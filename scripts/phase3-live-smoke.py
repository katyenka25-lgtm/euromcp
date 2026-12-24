import json, urllib.request, base64, os, subprocess
B = os.environ.get("EUROMCP_BASE_URL", "https://euromcp.com")
OUT = "tests/output/live3"; os.makedirs(OUT, exist_ok=True)
kf = "tests/output/live/freekey.json"
KEY = json.load(open(kf)).get("apiKey") if os.path.exists(kf) else None

def req(path, body=None, method=None, headers=None, raw=False):
    h = {"content-type": "application/json"}
    if KEY: h["authorization"] = "Bearer " + KEY
    h.update(headers or {})
    data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
    r = urllib.request.Request(B + path, data=data, headers=h, method=method or ("POST" if data is not None else "GET"))
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            b = resp.read(); return resp.status, resp.headers, b
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()

def js(b):
    return json.loads(b)

s, h, b = req("/api/v1/account/usage")
if s != 200:
    s, h, b = req("/api/v1/keys/free", {"email": "phase3-smoke@example.com"}, headers={"authorization": ""})
    KEY = js(b)["apiKey"]; print("new free key issued:", KEY[:14] + "...")
else:
    print("reused phase2 free key; usage:", js(b).get("used"), "/", js(b).get("limit"))

s, h, b = req("/api/v1/health"); print("health", s, js(b)["storage"], len(js(b)["operations"]), "operations")
s, h, b = req("/api/v1/openapi.json"); spec = js(b)
print("openapi", s, sorted(p for p in spec["paths"] if "approv" in p or "einvoice" in p))
s, h, b = req("/mcp", {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, headers={"accept": "application/json, text/event-stream"})
print("mcp tools/list", s, sorted(t["name"] for t in js(b)["result"]["tools"]))

def mcp_call(name, args):
    s, h, b = req("/mcp", {"jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": {"name": name, "arguments": args}}, headers={"accept": "application/json, text/event-stream"})
    d = js(b); return s, json.loads(d["result"]["content"][0]["text"]), d["result"].get("isError")

print("\n=== Module 4: approval flow (REST create) ===")
s, h, b = req("/api/v1/approvals/create", {"title": "Számla kifizetésének jóváhagyása", "summary": "Az AI-ügynök 645,75 EUR kifizetését kéri. Kérjük, ellenőrizze.", "details": {"amount": "645,75 EUR", "recipient": "Müller & Söhne Größe GmbH", "iban": "AT61 1904 3002 3457 3201"}, "locale": "hu"})
a = js(b); print("create", s, a["id"], a["status"], a["approvalUrl"][:60] + "...", "emailSent", a["emailSent"], "expiresAt", a["expiresAt"])
path = a["approvalUrl"].replace(B, "")
print("approvalUrl origin ok:", a["approvalUrl"].startswith(B + "/approve/"))
s, h, b = req(path, headers={"authorization": ""})
html = b.decode()
print("GET page", s, h.get("content-type"), "lang=hu:", 'lang="hu"' in html, "buttons:", "Jóváhagyom" in html, "Elutasítom" in html)
open(OUT + "/approve-hu.html", "w").write(html)
s, h, b = req("/api/v1/approvals/" + a["id"]); print("GET alias before", s, js(b)["status"])
s, h, b = req(path, b"decision=approved&note=Rendben%2C+j%C3%B3v%C3%A1hagyom", headers={"authorization": "", "content-type": "application/x-www-form-urlencoded"})
print("POST approve", s, h.get("content-type"), "Jóváhagyva" in b.decode())
s, h, b = req(path, b"decision=rejected", headers={"authorization": "", "content-type": "application/x-www-form-urlencoded"})
print("POST double submit", s)
s, h, b = req(path, headers={"authorization": ""})
print("GET page after decision", s, "no form:", 'name="decision"' not in b.decode())
s, h, b = req("/api/v1/approvals/get", {"id": a["id"]}); g = js(b)
print("get_approval", s, g["status"], "note:", g["decisionNote"], "decidedAt:", g["decidedAt"])

print("\n=== Module 4 via MCP ===")
s, c, err = mcp_call("create_approval", {"title": "Delete archived records", "summary": "Agent requests deletion of 3 archived records", "locale": "de"})
print("mcp create_approval", s, c["status"], c["approvalUrl"].startswith(B))
p2 = c["approvalUrl"].replace(B, "")
s, h, b = req(p2, headers={"authorization": ""})
print("GET de page", s, 'lang="de"' in b.decode(), "Ablehnen" in b.decode())
s, h, b = req(p2, {"decision": "rejected", "note": "Noch nicht"}, headers={"authorization": "", "content-type": "application/json"})
print("POST reject (json)", s)
s, g2, err = mcp_call("get_approval", {"id": c["id"]})
print("mcp get_approval", s, g2["status"], g2["decisionNote"])
s, l, err = mcp_call("list_approvals", {})
print("mcp list_approvals", s, "total", l["total"], [x["status"] for x in l["approvals"]])
s, c3, err = mcp_call("create_approval", {"title": "Cancel me", "summary": "test", "locale": "ro"})
s, x, err = mcp_call("cancel_approval", {"id": c3["id"]})
print("mcp cancel_approval", s, x["status"])
s, h, b = req("/api/v1/approvals/create", {"title": "x", "summary": "y", "callbackUrl": "https://127.0.0.1/hook"})
print("SSRF callback rejected", s, js(b)["error"]["code"])
for loc in ["en", "de", "hu", "fr", "it", "es", "ro"]:
    s, h, b = req("/api/v1/approvals/create", {"title": "Locale " + loc, "summary": "check", "locale": loc})
    pp = js(b)["approvalUrl"].replace(B, "")
    s2, h2, b2 = req(pp, headers={"authorization": ""})
    print("  locale", loc, s2, ('lang="' + loc + '"') in b2.decode())

inv = {"invoiceNumber": "RE-2026-0042", "issueDate": "2026-12-23", "dueDate": "2027-01-06", "locale": "hu",
  "seller": {"name": "Müller Größe Kft.", "street": "Fő utca 1.", "postalCode": "1011", "city": "Budapest", "country": "HU", "vatId": "HU12345678"},
  "buyer": {"name": "Ștefan Țară SRL", "street": "Str. Memorandumului 3", "city": "Cluj-Napoca", "country": "RO", "vatId": "RO123456"},
  "items": [{"description": "Irodatakarítás / Büroreinigung", "quantity": 12, "unit": "óra", "unitPrice": 38.5, "vatRate": 20},
            {"description": "Materiale / anyag – curățenie", "quantity": 3, "unit": "db", "unitPrice": 14.9, "vatRate": 10}],
  "payment": {"iban": "AT61 1904 3002 3457 3201", "bic": "BKAUATWW"}}

def check(label, g, p):
    ok = (p["invoiceNumber"] == inv["invoiceNumber"] and p["issueDate"] == inv["issueDate"] and p["dueDate"] == inv["dueDate"]
          and p["seller"]["vatId"] == "HU12345678" and p["buyer"]["vatId"] == "RO123456" and p["payment"]["iban"] == "AT611904300234573201"
          and p["payment"]["bic"] == "BKAUATWW" and p["totals"]["net"] == g["totals"]["net"] and p["totals"]["tax"] == g["totals"]["tax"]
          and p["totals"]["gross"] == g["totals"]["gross"]
          and [i["description"] for i in p["items"]] == [i["description"] for i in inv["items"]]
          and [i["lineTotal"] for i in p["items"]] == [462, 44.7])
    print(label, "ROUND-TRIP", "OK" if ok else "MISMATCH", "| standard", p["standard"], p["profile"], "| totals", p["totals"], "| seller", p["seller"]["name"], p["seller"]["vatId"], "| buyer", p["buyer"]["name"], p["buyer"]["vatId"], "| iban", p["payment"]["iban"], "| items", [(i["description"], i["quantity"], i["vatRate"], i["lineTotal"]) for i in p["items"]], "| tax", [(t["rate"], t["category"], t["tax"]) for t in p["taxBreakdown"]])
    return ok

print("\n=== Module 5: ZUGFeRD PDF round trip (REST) ===")
s, h, b = req("/api/v1/einvoice/generate", inv); g = js(b)
print("generate", s, g["format"], g["profile"], "totals", g["totals"], "size", g["sizeBytes"])
pdf = base64.b64decode(g["pdfBase64"]); open(OUT + "/zugferd.pdf", "wb").write(pdf)
print(subprocess.run(["pdfdetach", "-list", OUT + "/zugferd.pdf"], capture_output=True, text=True).stdout.strip().replace("\n", " | "))
raw = pdf.decode("latin1")
print("AFRelationship Alternative:", "/Alternative" in raw, "| XMP EN 16931:", "fx:ConformanceLevel>EN 16931" in raw, "| pdfaid:3:", "pdfaid:part>3" in raw)
print("PDF text accents ok:", all(t in subprocess.run(["pdftotext", OUT + "/zugferd.pdf", "-"], capture_output=True, text=True).stdout for t in ["Müller Größe Kft.", "Ștefan Țară SRL", "Számla"]))
s, h, b = req("/api/v1/einvoice/parse", {"pdfBase64": g["pdfBase64"], "includeXml": False}); p = js(b)
print("parse", s, "source", p["source"])
check("ZUGFeRD PDF", g, p)
s, h, b = req("/api/v1/einvoice/generate?format=pdf", inv)
print("REST ?format=pdf", s, h.get("content-type"), b[:4])

print("\n=== Module 5: ebInterface XML round trip (MCP) ===")
s, e, err = mcp_call("generate_einvoice", {**inv, "format": "ebinterface-xml", "locale": "de"})
print("mcp generate_einvoice", s, e["format"], e["profile"], e["totals"])
open(OUT + "/ebinterface.xml", "w").write(e["xml"])
s, pe, err = mcp_call("parse_einvoice", {"xml": e["xml"]})
print("mcp parse_einvoice", s)
check("ebInterface XML", e, pe)
s, z, err = mcp_call("generate_einvoice", {**inv, "format": "zugferd-xml"})
s, pz, err = mcp_call("parse_einvoice", {"xml": z["xml"]})
check("ZUGFeRD XML (MCP)", z, pz)
s, rc, err = mcp_call("generate_einvoice", {**inv, "reverseCharge": True, "items": [{"description": "Bauleistung / építőipari szolgáltatás", "quantity": 1, "unitPrice": 1000, "vatRate": 0}]})
s, prc, err = mcp_call("parse_einvoice", {"pdfBase64": rc["pdfBase64"]})
print("reverse charge", rc["taxBreakdown"], "->", prc["taxBreakdown"], prc["totals"])

print("\n=== Portal ===")
for pth in ["/", "/i18n.js", "/app.js", "/llms.txt"]:
    s, h, b = req(pth, headers={"authorization": ""})
    t = b.decode()
    print(pth, s, "einvoice refs:", t.count("einvoice") + t.count("ZUGFeRD"), "approval refs:", t.count("approval") + t.count("jóváhagy"))

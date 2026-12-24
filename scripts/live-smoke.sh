#!/bin/bash
B=${EUROMCP_BASE_URL:-https://euromcp.com}
cd /workspace/eu-ai-toolkit
mkdir -p tests/output/live
for p in / /llms.txt /api/v1/health /api/v1/openapi.json /api/v1/billing/status /i18n.js /app.js /styles.css; do
  printf "%-28s %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code} %{content_type}' $B$p)"
done
curl -s $B/api/v1/health; echo
curl -s $B/api/v1/billing/status | head -8
KEY=$(curl -s -X POST $B/api/v1/keys/free -H 'content-type: application/json' -d '{"email":"phase2-smoke@example.com"}' | tee tests/output/live/freekey.json | python3 -c 'import sys,json; print(json.load(sys.stdin).get("apiKey",""))')
python3 -c 'import json; d=json.load(open("tests/output/live/freekey.json")); d["apiKey"]=d.get("apiKey","")[:14]+"..."; print(d)'
echo "--- validate-iban"
curl -s -w '\nHTTP %{http_code}\n' -X POST $B/api/v1/vat-iban/validate-iban -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d '{"iban":"HU42 1177 3016 1111 1018 0000 0000"}' | grep -E '"valid"|bankCode|branchCode|HTTP'
echo "--- notice-period ro"
curl -s -w '\nHTTP %{http_code}\n' -X POST $B/api/v1/deadlines/notice-period -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d '{"rule":"at_angg_employer","noticeDate":"2026-02-10","yearsOfService":1,"locale":"ro"}' | grep -E 'targetDate|explanation|HTTP'
echo "--- pdf rest raw"
curl -s -w '\nHTTP %{http_code} %{content_type}\n' -X POST "$B/api/v1/pdf/generate?format=pdf" -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d '{"template":"quote","language":"ro","data":{"number":"RO-1","issuer":{"name":"REM Rein e.U."},"client":{"name":"Ștefan Țepeș SRL"},"items":[{"description":"Curățenie birouri – ofertă lunară","quantity":3,"unitPrice":120}],"vatRate":19}}' -o tests/output/live/ro.pdf -D tests/output/live/ro.hdr
tail -1 tests/output/live/ro.hdr; grep -i content-type tests/output/live/ro.hdr
pdftotext tests/output/live/ro.pdf - | head -20
echo "--- mcp tools/list"
curl -s -w '\nHTTP %{http_code}\n' -X POST $B/mcp -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | python3 -c 'import sys; t=sys.stdin.read(); import json; body,code=t.rsplit("\nHTTP ",1); d=json.loads(body); print("HTTP",code.strip(), [x["name"] for x in d["result"]["tools"]])'
echo "--- mcp tools/call notice fr"
curl -s -w '\nHTTP %{http_code}\n' -X POST $B/mcp -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"calculate_notice_period","arguments":{"rule":"de_bgb_622_employee","noticeDate":"2026-02-10","locale":"fr"}}}'
echo "--- mcp tools/call pdf hu"
curl -s -X POST $B/mcp -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"generate_pdf","arguments":{"template":"certificate","language":"hu","data":{"recipient":"Kovács Ödön Őrs","achievement":"Képzés","issuer":"REM Rein e.U."}}}}' | python3 -c 'import sys,json,base64; d=json.load(sys.stdin); r=json.loads(d["result"]["content"][0]["text"]); print({k:r[k] for k in ("filename","byteSize","pageCount")}); open("tests/output/live/mcp-cert.pdf","wb").write(base64.b64decode(r["pdfBase64"]))'
pdftotext tests/output/live/mcp-cert.pdf -
echo "--- usage"
curl -s $B/api/v1/account/usage -H "Authorization: Bearer $KEY"
echo "--- checkout"
curl -s -w '\nHTTP %{http_code}\n' -X POST $B/api/v1/billing/checkout -H 'content-type: application/json' -d '{"plan":"starter"}' | sed -E 's#(https://checkout.stripe.com/[^"]{20})[^"]*#\1...#'

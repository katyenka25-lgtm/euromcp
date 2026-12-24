#!/bin/bash
cd /workspace/eu-ai-toolkit
B=${EUROMCP_BASE_URL:-https://euromcp.com}
KEY=$(python3 -c 'import json; print(json.load(open("tests/output/live/freekey.json"))["apiKey"])')
for p in starter pro business; do
  curl -s -X POST $B/api/v1/billing/checkout -H 'content-type: application/json' -d "{\"plan\":\"$p\"}" | python3 -c 'import sys,json; d=json.load(sys.stdin); print("'$p'", d.get("configured"), (d.get("url") or "")[:32])'
done
for l in en de hu fr it es ro; do
  curl -s -X POST $B/api/v1/pdf/generate -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d "{\"template\":\"quote\",\"language\":\"$l\",\"data\":{\"issuer\":{\"name\":\"REM Rein e.U.\"},\"client\":{\"name\":\"Țară șosea őű ß é ñ\"},\"items\":[{\"description\":\"ăâîșțĂÂÎȘȚ\",\"quantity\":1,\"unitPrice\":10}]}}" | python3 -c 'import sys,json,base64; d=json.load(sys.stdin); open("tests/output/live/q-'$l'.pdf","wb").write(base64.b64decode(d["pdfBase64"]))'
  printf "%s: " $l; pdftotext -layout tests/output/live/q-$l.pdf - | grep -oE 'QUOTATION|ANGEBOT|ÁRAJÁNLAT|DEVIS|PREVENTIVO|PRESUPUESTO|OFERTĂ|MwSt\.|ÁFA|TVA|IVA|VAT|Țară șosea őű ß é ñ|ăâîșțĂÂÎȘȚ' | sort -u | tr '\n' ' '; echo
  curl -s -X POST $B/api/v1/deadlines/notice-period -H "Authorization: Bearer $KEY" -H 'content-type: application/json' -d "{\"rule\":\"at_angg_employer\",\"noticeDate\":\"2026-02-10\",\"yearsOfService\":1,\"locale\":\"$l\"}" | python3 -c 'import sys,json; d=json.load(sys.stdin); print("   notice", d.get("locale"), d.get("targetDate"), "|", d.get("explanation","")[:70])'
done
curl -s $B/api/v1/account/usage -H "Authorization: Bearer $KEY" | tr -d '\n '; echo
curl -s $B/ | grep -c 'data-i18n'
curl -s $B/i18n.js | grep -cE '^  (en|de|hu|fr|it|es|ro): \{'
npx tsc --noEmit && echo TSC_OK; npx vitest run 2>&1 | grep -E 'Test Files|Tests '

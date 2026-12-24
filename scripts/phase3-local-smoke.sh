#!/bin/bash
B=http://localhost:8799
K="Authorization: Bearer euai_test_pro"
C=$(curl -s -X POST $B/api/v1/approvals/create -H "$K" -H 'content-type: application/json' -d '{"title":"Teszt jóváhagyás","summary":"Fizetés őű","locale":"hu","details":{"amount":"10 EUR"}}')
echo "$C" | head -20
URL=$(echo "$C" | python3 -c 'import sys,json;print(json.load(sys.stdin)["approvalUrl"])')
ID=$(echo "$C" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
curl -s -o /tmp/ap.html -w 'GET page %{http_code} %{content_type}\n' "$URL"
grep -o 'Jóváhagyom\|Elutasítom' /tmp/ap.html | sort -u
curl -s -o /dev/null -w 'POST %{http_code}\n' -X POST "$URL" -d 'decision=approved&note=rendben'
curl -s -o /dev/null -w 'POST again %{http_code}\n' -X POST "$URL" -d 'decision=rejected'
curl -s -X POST $B/api/v1/approvals/get -H "$K" -H 'content-type: application/json' -d "{\"id\":\"$ID\"}" | grep -E '"(status|decisionNote)"'

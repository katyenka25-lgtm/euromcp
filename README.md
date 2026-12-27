# EuroMCP

Unified B2B / developer REST API + MCP server for AI agents, operated by REM Rein e.U. (Austria).
- Website: https://euromcp.com
- MCP endpoint (Streamable HTTP): https://euromcp.com/mcp
- OpenAPI 3.1 spec: https://euromcp.com/openapi.json (also served at https://euromcp.com/api/v1/openapi.json)
- Source code: https://github.com/katyenka25-lgtm/euromcp
- Official MCP Registry: `com.euromcp/euromcp`

License: [MIT](LICENSE).

## Modules and operations (22 REST endpoints = 22 MCP tools)

| # | Module | REST (`/api/v1` + …) | MCP tool |
| --- | --- | --- | --- |
| 1 | EU/DACH e-invoices (ZUGFeRD 2.x / Factur-X PDF + XML, Austrian ebInterface 6.1, parser incl. UBL) | `POST /einvoice/generate`, `POST /einvoice/parse` | `generate_einvoice`, `parse_einvoice` |
| 2 | EU VAT (VIES/UID) & IBAN validation | `POST /vat-iban/validate-vat`, `POST /vat-iban/validate-iban` | `validate_vat`, `validate_iban` |
| 3 | Template PDFs: quotes, certificates, documents | `POST /pdf/generate` | `generate_pdf` |
| 4 | Human-in-the-Loop approvals (1-click approval page `/approve/<token>`) | `POST /approvals/create`, `/approvals/get`, `/approvals/list`, `/approvals/cancel` | `create_approval`, `get_approval`, `list_approvals`, `cancel_approval` |
| 5 | Business days, holidays & notice periods (AT/DE/EU) | `POST /deadlines/holidays`, `/deadlines/is-business-day`, `/deadlines/add-business-days`, `/deadlines/business-days-between`, `/deadlines/notice-period` | `list_holidays`, `is_business_day`, `add_business_days`, `business_days_between`, `calculate_notice_period` |
| 6 (v2) | EPC / SEPA payment QR (GiroCode, EPC069-12 v002) | `POST /sepa-qr` | `generate_sepa_qr` |
| 7 (v2) | Official ECB exchange rates & EU VAT / reverse-charge calculator (27 states, 2026 rates) | `GET /ecb-rates`, `POST /eu-vat-calc` | `get_ecb_exchange_rates`, `calculate_eu_vat` |
| 8 (v2) | GDPR / PII anonymizer (redact, mask, pseudonymize) | `POST /gdpr/anonymize` | `anonymize_pii` |
| 9 | Email & domain validator (syntax, MX/DNS, disposable, role, typo hints; no SMTP) | `POST /email/validate` | `validate_email` |
| 10 | AI-friendly webpage cleaner (public URL or raw HTML → Markdown/text; SSRF-safe) | `POST /web/clean` | `clean_webpage` |
| 11 | Invoice / document to JSON (rules + embedded e-invoice XML; no OCR) | `POST /invoice/extract` | `extract_invoice` |
| – | Account | `GET /account/usage` | `get_usage` |

Public: `GET /api/v1/health` (includes `storage`: `postgres` | `netlify-blobs` | `memory`), `GET /api/v1/openapi.json` (OpenAPI 3.1), `/llms.txt`, `/robots.txt`, `/sitemap.xml`.
Keyless demo (daily hashed-visitor limit 20, global daily cap 2000): `GET/POST /api/v1/demo` for `validate_iban`, `validate_vat` (format only), `list_holidays`, `is_business_day`, `add_business_days`, `calculate_eu_vat`, `validate_email`.
Crawlable tool pages: `/{lang}/tools` and `/{lang}/tools/{slug}` for all 24 official EU languages.
Self-service: `POST /api/v1/keys/free`, `POST /api/v1/billing/checkout`, `POST /api/v1/billing/portal`, `GET /api/v1/billing/status`, `POST /api/v1/billing/stripe-webhook`.
MCP: `POST /mcp` (Streamable HTTP, stateless).
Legal pages: `/impressum`, `/privacy`, `/terms` (DE / EN / HU).

## Languages

All 24 official EU languages for PDFs, e-invoices, notice-period explanations, approval pages and the portal:
`bg, cs, da, de, el, en, es, et, fi, fr, ga, hr, hu, it, lt, lv, mt, nl, pl, pt, ro, sk, sl, sv`.
Fonts: embedded DejaVu Sans/Serif (Latin, Greek, Cyrillic).

Notice-period results use statutory defaults and are **not legal advice**. Generated e-invoice PDFs are Factur-X compatible.

## Quick start

```bash
npm install
npm run dev        # http://localhost:8787 ; seeds keys euai_test_free/starter/pro/business
npm test           # vitest
npm run typecheck  # tsc --noEmit
```

```bash
curl -X POST http://localhost:8787/api/v1/vat-iban/validate-iban \
  -H "Authorization: Bearer euai_test_pro" -H "Content-Type: application/json" \
  -d '{"iban":"AT61 1904 3002 3457 3201"}'

curl -X POST https://euromcp.com/mcp \
  -H "Authorization: Bearer <API_KEY>" -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Authentication: `Authorization: Bearer <API_KEY>` (MCP also accepts `?api_key=`).
Plans: Free €0 / 100 calls, Starter €19 / 2,500, Pro €49 / 15,000, Business €129 / 60,000 per month. Every REST module call and MCP `tools/call` costs 1 call.

## Storage

Backend selection (`src/core/runtime.ts`):
1. **Postgres** (Netlify Database) when `NETLIFY_DB_URL`, `NETLIFY_DATABASE_URL` or `DATABASE_URL` is set. Atomic monthly usage counters, single-use approval decisions, Stripe webhook idempotency (`stripe_events`). On first start, existing Netlify Blobs data (keys, usage, approvals, processed webhook events) is imported once without overwriting.
2. **Netlify Blobs** on Netlify without a database.
3. **In-memory** locally and in tests.

Migrations live in `netlify/database/migrations/` and are applied automatically by Netlify on deploy.
`EUAI_STORE=memory` or `EUAI_STORE=blobs` disables Postgres.

## Glama

EuroMCP is listed on Glama:

- MCP server: [EuroMCP on Glama](https://glama.ai/mcp/servers/katyenka25-lgtm/euromcp) — browse the tools, check the quality score, and try the server online with [MCP Inspector](https://glama.ai/mcp/inspector).
- Remote connector: [EuroMCP MCP connector](https://glama.ai/mcp/connectors/com.euromcp/euromcp).

[![EuroMCP MCP server](https://glama.ai/mcp/servers/katyenka25-lgtm/euromcp/badges/score.svg)](https://glama.ai/mcp/servers/katyenka25-lgtm/euromcp)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-katyenka25-lgtm-euromcp-ae2a54b4/badge.svg)](https://www.tensorblock.co/mcp/servers/github-katyenka25-lgtm-euromcp-ae2a54b4)


## Architecture

- `src/core/operations.ts` – single operation registry (Zod schemas + handlers) used by REST, OpenAPI and MCP.
- `src/auth/` – API keys (SHA-256 hashed), plans, `KeyStore` implementations (memory, Blobs, Postgres).
- `src/modules/approvals/` – approvals and `ApprovalStore` implementations.
- `src/billing/` – Stripe test-mode checkout/portal/webhook, key emails via Resend.
- `netlify/functions/` – `api.mts` (`/api/v1/*`), `mcp.mts` (`/mcp`), `approve.mts` (`/approve/*`), `site.mts` (robots, sitemap, language/tool pages).
- `distribution/` – ready-to-publish listing files (MCP Registry, Smithery, Glama, RapidAPI, Apify).

## Notice-period rules

`at_angg_employer`, `at_angg_employee`, `at_abgb`, `at_b2b_end_of_month`, `at_b2b_end_of_quarter`, `de_bgb_622_employer`, `de_bgb_622_employee`, `de_end_of_month`, `de_15th_or_end_of_month`, `payment_deadline`, `custom`. Informational only; collective agreements may differ.

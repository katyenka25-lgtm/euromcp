# EuroMCP – RapidAPI listing, step by step (prepared, NOT published)

Base URL: `https://euromcp.com` (canonical).

## 1. Import the OpenAPI 3.1 spec
1. Download the live spec: `curl -s https://euromcp.com/api/v1/openapi.json -o openapi.json`.
2. RapidAPI Studio → **My APIs → Add New API → Import OpenAPI**, upload `openapi.json`.
3. Check that all 22 operations appear:
   - `POST /api/v1/vat-iban/validate-iban`, `POST /api/v1/vat-iban/validate-vat`
   - `POST /api/v1/deadlines/holidays`, `/is-business-day`, `/add-business-days`, `/business-days-between`, `/notice-period`
   - `POST /api/v1/pdf/generate`
   - `POST /api/v1/einvoice/generate`, `POST /api/v1/einvoice/parse`
   - `POST /api/v1/approvals/create`, `/approvals/get`, `/approvals/list`, `/approvals/cancel`
   - `GET /api/v1/account/usage`
   - `POST /api/v1/sepa-qr`, `GET /api/v1/ecb-rates`, `POST /api/v1/eu-vat-calc`, `POST /api/v1/gdpr/anonymize`
   - `POST /api/v1/email/validate`, `POST /api/v1/web/clean`, `POST /api/v1/invoice/extract`
4. Confirm the base URL is `https://euromcp.com`.

## 2. Security
- The API authenticates with `Authorization: Bearer <API_KEY>`.
- Recommended: create one internal gateway API key (Business plan) and have RapidAPI inject it as a secret header, so marketplace users authenticate with RapidAPI's own `X-RapidAPI-Key`. Store it only in RapidAPI's secret settings.
- Optionally verify the `X-RapidAPI-Proxy-Secret` header in the backend so only RapidAPI traffic can use that key. **[TODO: decide whether to add proxy-secret verification before listing]**

## 3. Pricing mapping
| Own plan | Price / month | Calls / month | RapidAPI plan |
| --- | --- | --- | --- |
| Free | €0 | 100 | BASIC – free, quota 100 requests/month, hard limit |
| Starter | €19 | 2,500 | PRO – €19/month, quota 2,500/month, hard limit |
| Pro | €49 | 15,000 | ULTRA – €49/month, quota 15,000/month, hard limit |
| Business | €129 | 60,000 | MEGA – €129/month, quota 60,000/month, hard limit |

RapidAPI keeps a revenue share; adjust prices if needed. **[TODO: Katalin confirms final prices]**

## 4. Listing content
- Name: EuroMCP.
- Category: Business / Finance (e-invoicing).
- Description: see root README.md. Mention 24 official EU languages and Factur-X compatibility.
- Terms / privacy links: `/terms`, `/privacy`, `/impressum`.
- Test the "Try it" console for each endpoint before switching the listing to public.

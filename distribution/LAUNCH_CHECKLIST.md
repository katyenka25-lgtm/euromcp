# EuroMCP – élesítési ellenőrzőlista / go-live checklist

Elsődleges domain / Primary domain: **https://euromcp.com** (Netlify site `eu-ai-toolkit-mvp`).
Átirányítva / Redirecting with 301 to https://euromcp.com: `www.euromcp.com`, `euromcp.dev`, `www.euromcp.dev`, `euromcp.eu`, `www.euromcp.eu`.
Teszt URL / Test URL (továbbra is működik / still works): https://eu-ai-toolkit-mvp.netlify.app

## HU
1. **DNS (World4You)**: add meg a DNS-táblázat rekordjait (lásd `distribution/DNS_RECORDS.md`): apex A `75.2.60.5`, `www` CNAME `eu-ai-toolkit-mvp.netlify.app`, plusz a Resend rekordjai az `euromcp.com`-hoz. Utána Netlify → Domain management → HTTPS tanúsítvány kiállítása.
2. **Jogi oldalak**: az Impressum ki van töltve az ellenőrzött REM Rein e.U. adatokkal. A `/privacy` és `/terms` oldalakon maradt `[TODO]` pontokat (adatfeldolgozási szerződések, megőrzési idő, SLA, felelősség, felmondás, illetékesség) nézesd át és töltesd ki az ügyvéddel.
3. **E-mail (Resend)**: add hozzá és igazold az `euromcp.com` domaint a Resendben (teljes hozzáférésű API-kulcs vagy a Resend felülete kell hozzá; a jelenlegi kulcs csak küldésre jogosult). A `RESEND_FROM` = `EuroMCP <noreply@euromcp.com>` már be van állítva a Netlify-on. Állítsd be a `RESEND_API_KEY`-t is a Netlify oldalon.
4. **Stripe (teszt → éles) – csak Katalin kifejezett jóváhagyásával**: éles termékek/árak, éles `STRIPE_PRICE_*` és `STRIPE_WEBHOOK_SECRET`, webhook: `https://euromcp.com/api/v1/billing/stripe-webhook`. A kód jelenleg teszt módú kulcsokat ad ki (`keyMode: "test"` a `src/core/runtime.ts`-ben) – élesítéskor `live`-ra kell állítani.
5. **Adatbázis**: ellenőrizd, hogy a `GET /api/v1/health` válasza `"storage": "postgres"`.
6. **GitHub**: hozd létre a privát repót, és töltsd fel a projektet (`.env` és titkok nélkül).
7. **Jegyzékek**: a `distribution/` fájlok már a `https://euromcp.com` címet használják. Beküldés: MCP Registry (`mcp-registry/server.json`, név `com.euromcp/euromcp`, domain-igazolással), Smithery, Glama, RapidAPI (OpenAPI import), Apify.
8. **Ellenőrzés**: `https://euromcp.com/api/v1/health`, `/`, `/impressum`, `/privacy`, `/terms`, egy REST és egy MCP hívás, egy jóváhagyási link és egy e-számla; az átirányítások 301-gyel a `https://euromcp.com`-ra mutatnak.

## EN
1. **DNS (World4You)**: enter the records from `distribution/DNS_RECORDS.md`: apex A `75.2.60.5`, `www` CNAME `eu-ai-toolkit-mvp.netlify.app`, plus the Resend records for `euromcp.com`. Then Netlify → Domain management → provision the HTTPS certificate.
2. **Legal pages**: the Impressum is filled with the verified REM Rein e.U. details. Remaining `[TODO]` items on `/privacy` and `/terms` (processor DPAs, retention, SLA, liability, cancellation, jurisdiction) need lawyer review.
3. **Email (Resend)**: add and verify `euromcp.com` in Resend (needs a full-access API key or the Resend dashboard; the current key is send-only). `RESEND_FROM` = `EuroMCP <noreply@euromcp.com>` is already set on Netlify. Also set `RESEND_API_KEY` on the Netlify site.
4. **Stripe (test → live) – only with Katalin's explicit approval**: live products/prices, live `STRIPE_PRICE_*` and `STRIPE_WEBHOOK_SECRET`, webhook `https://euromcp.com/api/v1/billing/stripe-webhook`. The code currently issues test-mode keys (`keyMode: "test"` in `src/core/runtime.ts`) – set it to `live` at go-live.
5. **Database**: confirm `GET /api/v1/health` reports `"storage": "postgres"`.
6. **GitHub**: create the private repo and push the project (without `.env` or secrets).
7. **Directories**: `distribution/` files already use `https://euromcp.com`. Submit: MCP Registry (`mcp-registry/server.json`, name `com.euromcp/euromcp`, with domain verification), Smithery, Glama, RapidAPI (OpenAPI import), Apify.
8. **Verify**: `https://euromcp.com/api/v1/health`, `/`, `/impressum`, `/privacy`, `/terms`, one REST and one MCP call, one approval link and one e-invoice; aliases return 301 to `https://euromcp.com`.

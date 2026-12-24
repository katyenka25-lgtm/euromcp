# EuroMCP – Brief for legal review of /privacy and /terms

**Operator:** REM Rein e.U., owner Katalin Varga, Langenharterstraße 21, Tür 17, 4300 St. Valentin, Austria
FN 511566d (Landesgericht St. Pölten) · UID ATU69317946 · GISA 40326573 (Dienstleistungen in der automatischen Datenverarbeitung und Informationstechnik, BH Amstetten, WKNÖ UBIT)
Contact: katyenka25@gmail.com · +43 681 2072 17 71

**Pages to review (DE / EN / HU, German prevails):**
- Privacy policy: https://euromcp.com/privacy
- Terms of service (AGB): https://euromcp.com/terms
- Impressum (already final): https://euromcp.com/impressum

**Service:** B2B REST API + MCP server for AI agents and developers: (1) EU/DACH e-invoices (PDF + ZUGFeRD/Factur-X, ebInterface 6.1), create and parse; (2) EU VAT ID (VIES) / IBAN validation; (3) template-based PDF, quote and certificate generation; (4) human-in-the-loop approval button for AI agents; (5) Austrian/German/EU business-day, holiday and notice-period calculator. Sold via API key: free tier plus monthly Stripe subscriptions (Starter / Pro / Business).

All raw placeholders have been removed. Where a business decision was needed, a concrete default was drafted; these defaults are marked below and need your confirmation or adjustment.

## Points to verify

### 1. B2B-only scope, exclusion of consumers (Terms §2)
- Draft: terms apply only to entrepreneurs under the UGB; consumers under the KSchG are excluded; registering / buying / using a key is treated as confirmation of acting in a business capacity.
- Please check: is this exclusion sufficient and enforceable? Should there be a checkbox at checkout ("I am a business customer") and a business-data check (company name / UID)? What happens if a consumer nevertheless signs up (FAGG withdrawal right, KSchG)? Are any clauses problematic if a court reclassifies a customer as a consumer (§ 6 KSchG, § 879(3) ABGB)?

### 2. Liability cap for API / VIES / e-invoice / deadline outputs (Terms §§7, 8, 11)
- Draft: unlimited liability for intent, gross negligence and personal injury; for slight negligence only breach of cardinal duties, limited to typical foreseeable damage and capped at the fees paid in the 12 months before the event; exclusion of lost profit, indirect and consequential damages for slight negligence; no liability for results based on wrong customer input or on external data (VIES). Deadline calculations are declared "no legal advice".
- Please check: validity of the cap and exclusions between businesses under Austrian law; whether the e-invoice output (tax relevance) or wrong notice-period results need specific wording; whether "no SLA" (Terms §10) is acceptable.

### 3. Availability, term, cancellation, changes to terms (Terms §§10, 13, 14)
- Draft: no guaranteed availability / no SLA; monthly auto-renewing subscriptions, cancellable any time via the Stripe customer portal, effective at the end of the billing period, no pro-rata refund; changes to the terms announced by email 30 days in advance, deemed accepted if no objection (with notice of the right to object and to cancel).
- Please check the deemed-acceptance mechanism and the no-refund rule.

### 4. GDPR roles and data processing agreement (DPA / AVV) (Privacy §2, Terms §12)
- Draft: REM Rein e.U. is controller for account, API-key, billing and security data; for personal data customers send in requests (invoice/PDF content, approval requests) it acts as processor under Art. 28 GDPR. A DPA is offered "on request" by email.
- Please check: is the controller/processor split correct per module? Should a standard DPA (AVV) be published and incorporated into the terms instead of "on request"? Should sub-processor authorisation be included?

### 5. Sub-processors and international transfers (Privacy §§5, 7)
| Provider | Role | Location |
|---|---|---|
| Netlify, Inc. | Hosting, serverless functions, Netlify Database (Postgres) | USA |
| Resend (Plus Five Five, Inc.) | Transactional email from noreply@euromcp.com, region eu-west-1 (Ireland) | USA company, EU sending region |
| Stripe Payments Europe, Limited | Payments and subscriptions | Ireland |
| World4You Internet Services GmbH | Domain registrar / DNS | Linz, Austria |
| European Commission (VIES) | Official EU VAT validation service | EU |
- Please check: whether each provider's DPA is in place; whether Netlify and Resend are certified under the EU-US Data Privacy Framework, or whether Standard Contractual Clauses apply; whether the transfer wording is adequate; whether Stripe acts as processor or independent controller for parts of the payment data.

### 6. Retention (Privacy §6)
- Request payloads (e-invoice, PDF, VAT/IBAN, deadlines): processed only for the request, not stored permanently.
- Account / API-key data: until deletion or end of statutory retention; invoices 7 years (§ 132 BAO).
- Human-in-the-loop approvals: valid 24 h by default (max 30 days); afterwards kept as an audit record. **Current implementation has no automatic deletion of approval records**, so the policy says they are kept "until deletion is requested". Please advise on a fixed retention period (e.g. 6 or 12 months after expiry) so an automatic deletion job can be implemented.
- Server logs and rate-limit counters (IP-based, daily): kept only as long as needed for security.

### 7. Governing law and jurisdiction (Terms §15)
- Draft: Austrian law, excluding CISG and conflict-of-law rules; exclusive jurisdiction of the competent court in St. Pölten (Landesgericht / Bezirksgericht St. Pölten) "to the extent permitted by law".
- Please check enforceability for EU and non-EU business customers (Brussels Ia Regulation Art. 25) and whether naming the court this way is precise enough.

### 8. Other
- Language clause: German version prevails (Terms §16).
- Is a statement that no data protection officer is appointed (Privacy §1) appropriate?
- Any mandatory information missing for an online B2B service (ECG §§5, 9–11)?

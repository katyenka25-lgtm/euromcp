# EuroMCP – DNS records for World4You (external DNS)

Keep the World4You nameservers (`ns1.world4you.at`, `ns2.world4you.at`); no nameserver transfer needed.
Netlify site: `eu-ai-toolkit-mvp` – custom domain `euromcp.com`, aliases `www.euromcp.com`, `euromcp.dev`, `www.euromcp.dev`, `euromcp.eu`, `www.euromcp.eu`.

## Netlify

| Domain | Host | Type | Value | TTL |
| --- | --- | --- | --- | --- |
| euromcp.com | @ | A | 75.2.60.5 | default (e.g. 3600) |
| euromcp.com | www | CNAME | eu-ai-toolkit-mvp.netlify.app | default |
| euromcp.dev | @ | A | 75.2.60.5 | default |
| euromcp.dev | www | CNAME | eu-ai-toolkit-mvp.netlify.app | default |
| euromcp.eu | @ | A | 75.2.60.5 | default |
| euromcp.eu | www | CNAME | eu-ai-toolkit-mvp.netlify.app | default |

Before adding the apex A record on `euromcp.com`, delete or replace the existing World4You parking A record (`@` → `81.19.154.98`), and do the same for `www` if it is an A record.
If World4You offers ALIAS/ANAME for the apex, `apex-loadbalancer.netlify.com` can be used instead of the A record.

## Resend (euromcp.com)

Not available yet: the configured Resend API key is restricted to sending emails (`GET /domains` → 401 "restricted to only send emails"), so `euromcp.com` could not be added via API.
Add the domain in the Resend dashboard (region `eu-west-1`) or with a full-access key, then copy the DKIM TXT (`resend._domainkey`), SPF/MX records for `send.euromcp.com` and optional DMARC record here.

`RESEND_FROM` on Netlify is already `EuroMCP <noreply@euromcp.com>`.

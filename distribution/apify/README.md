# EuroMCP – Apify listing (MCP server / Actor wrapper), prepared, NOT published

The EuroMCP MCP server is remote (Streamable HTTP at `/mcp`), so on Apify it can be offered as a
**Standby Actor** that proxies MCP calls, or listed as a remote MCP server if Apify supports URL listings at publishing time.

## Files
- `actor.json` – Actor metadata template.
- `input_schema.json` – input: `apiKey` (secret), the user's EuroMCP API key.

## Steps
1. `npm i -g apify-cli` and `apify login` (Katalin's Apify account).
2. Create a new Actor (Node.js), copy `actor.json` to `.actor/actor.json` and `input_schema.json` to `.actor/input_schema.json`.
3. Minimal proxy code (standby mode): forward `POST` requests to `https://euromcp.com/mcp`, passing
   `Authorization: Bearer <apiKey>` from input or from the incoming request header. Keep responses unchanged.
4. Enable **Standby mode** in the Actor settings; the MCP endpoint is then `https://<username>--<actor-name>.apify.actor/mcp`.
5. Test with an MCP client and a free key (tools/list → 15 tools).
6. Publish to Apify Store only after https://euromcp.com is live with HTTPS. Pricing mapped to the plans in the RapidAPI README.

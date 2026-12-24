/**
 * Optional Resend email sender for newly provisioned API keys.
 * Sends only when RESEND_API_KEY and RESEND_FROM (a verified sender) are configured;
 * otherwise it is a no-op and never breaks key creation.
 */
export interface EmailConfig {
  resendApiKey?: string;
  from?: string;
  fetchImpl?: typeof fetch;
}

export interface EmailResult {
  sent: boolean;
  reason?: string;
}

export async function sendApiKeyEmail(to: string, apiKey: string, plan: string, cfg: EmailConfig): Promise<EmailResult> {
  if (!cfg.resendApiKey || !cfg.from) return { sent: false, reason: "email_not_configured" };
  try {
    const f = cfg.fetchImpl ?? fetch;
    const res = await f("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: "Bearer " + cfg.resendApiKey, "content-type": "application/json" },
      body: JSON.stringify({
        from: cfg.from,
        to: [to],
        subject: "Your EuroMCP API key (" + plan + ")",
        text: "Welcome to EuroMCP!\n\nYour API key (" + plan + " plan):\n\n" + apiKey +
          "\n\nUse it as: Authorization: Bearer <key>\nREST: /api/v1/...  MCP: /mcp\n\nKeep this key secret.",
      }),
    });
    if (!res.ok) return { sent: false, reason: "resend_http_" + res.status };
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

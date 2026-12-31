-- One-off data fix: revoke the live Starter API key that the Stripe webhook wrongly issued
-- on 2026-12-31 05:44 UTC for a 0 HUF payment-mode checkout of another app on the shared
-- Stripe account (session cs_live_bgw10rB7..., metadata orderId only).
-- Scoped to that single row; does nothing if it is already revoked or does not match.
UPDATE api_keys
SET status = 'revoked', updated_at = NOW()
WHERE id = 'bd2c178b-a5a6-4002-9183-8bb965605718'
  AND email = 'katyenka25@gmail.com'
  AND plan = 'starter'
  AND prefix LIKE 'euai_live_%'
  AND stripe_customer_id IS NULL
  AND stripe_subscription_id IS NULL
  AND status <> 'revoked';

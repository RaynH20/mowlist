-- MowList: make the payments table match what stripe-webhook writes (2026-12-21)
-- The webhook's payments upsert was failing silently, so the table stayed empty
-- and customers' "Payment activity" was always blank. Safe to run more than once.

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS stripe_charge_id          TEXT,
  ADD COLUMN IF NOT EXISTS stripe_payment_method_id  TEXT,
  ADD COLUMN IF NOT EXISTS platform_fee              NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS pro_payout_amount         NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS payment_method_type       TEXT,
  ADD COLUMN IF NOT EXISTS receipt_url               TEXT,
  ADD COLUMN IF NOT EXISTS metadata_json             JSONB DEFAULT '{}'::jsonb;

-- upsert(..., { onConflict: 'stripe_payment_intent_id' }) needs a unique index.
CREATE UNIQUE INDEX IF NOT EXISTS payments_stripe_payment_intent_id_key
  ON public.payments (stripe_payment_intent_id);

-- The webhook writes 'authorized' and 'captured'.
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_status_check
  CHECK (status IN ('pending', 'authorized', 'captured', 'failed', 'refunded', 'partially_refunded'));

-- ============================================================================
-- Idempotent unique index on payouts.booking_id
-- --------------------------------------------------------------------------
-- capture-payment/index.ts now writes to the `payouts` table after a
-- successful Stripe transfer. To make that write race-safe under concurrent
-- retries (e.g. pg_cron auto-capture racing with a manual customer approval),
-- we upsert with `onConflict: 'booking_id'` — which requires a UNIQUE
-- constraint or UNIQUE index on `booking_id`.
--
-- Matches the existing pattern in stripe-webhook, which upserts the
-- `payments` table on `stripe_payment_intent_id` (UNIQUE).
--
-- Idempotent: safe to run more than once. `CREATE UNIQUE INDEX IF NOT EXISTS`
-- is a no-op on re-runs. Postgres btree UNIQUE indexes allow multiple NULL
-- values, which is correct here because `booking_id` is nullable.
-- ============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS payouts_booking_id_unique
  ON public.payouts(booking_id);

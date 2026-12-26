-- MowList migration 40: payment record-keeping (Ticket 1, Task A)
--
-- Adds what the fixed capture / cancel / webhook code writes:
--   • payments.canceled_at, and 'canceled' as a payment status (a released
--     card hold: nothing was charged, so it is never 'refunded')
--   • 'canceled' as a bookings.payment_status value
--   • pros with Stripe payouts turned on are marked payout_status = 'active'
--     (it was never updated, so every pro showed 'pending')
--
-- Changes no existing payments, payouts or bookings rows.
-- Safe to run more than once.

-- 1. payments: when a hold was released
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS canceled_at TIMESTAMPTZ;

-- 2. payments.status may now be 'canceled'
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_status_check
  CHECK (status IN ('pending', 'authorized', 'captured', 'failed', 'refunded', 'partially_refunded', 'canceled'));

-- 3. bookings.payment_status may now be 'canceled'.
--    Any existing check on that column is replaced by one that allows the
--    usual values, 'canceled', and any other value already stored, so no
--    existing row is changed or blocked from future updates.
DO $$
DECLARE
  c RECORD;
  v_list TEXT;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public' AND rel.relname = 'bookings' AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%payment_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.bookings DROP CONSTRAINT %I', c.conname);
  END LOOP;

  SELECT string_agg(quote_literal(v), ', ' ORDER BY v) INTO v_list
  FROM (
    SELECT unnest(ARRAY['pending', 'authorized', 'captured', 'failed', 'refunded', 'partially_refunded', 'canceled']) AS v
    UNION
    SELECT DISTINCT payment_status FROM public.bookings WHERE payment_status IS NOT NULL
  ) vals;

  EXECUTE format(
    'ALTER TABLE public.bookings ADD CONSTRAINT bookings_payment_status_check CHECK (payment_status IS NULL OR payment_status IN (%s))',
    v_list);
END $$;

-- 4. Pros whose Stripe account can receive payouts
UPDATE public.provider_profiles
SET payout_status = 'active'
WHERE stripe_connect_payouts_enabled IS TRUE
  AND payout_status IS DISTINCT FROM 'active';

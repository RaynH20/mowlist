-- MowList Ticket 1 checks. All read-only: run any time in the SQL Editor.
-- Run each block on its own (the editor shows the last result).

-- 1. Captured money with no payout row. Should return 0 rows.
--    (Counts every captured payment that owes the pro something, whether or
--    not captured_at was filled in, so older rows are caught too.)
SELECT pay.id, pay.created_at, pay.booking_id, pay.amount, pay.pro_payout_amount,
       pay.stripe_payment_intent_id, b.booking_status
FROM public.payments pay
LEFT JOIN public.payouts p ON p.booking_id = pay.booking_id
LEFT JOIN public.bookings b ON b.id = pay.booking_id
WHERE p.id IS NULL
  AND pay.status = 'captured'
  AND COALESCE(pay.pro_payout_amount, 0) > 0
ORDER BY pay.created_at;

-- 2. Captured payments missing captured_at, a charge id or a receipt.
--    Should return 0 rows for anything captured after the fix is deployed.
SELECT pay.id, pay.created_at, pay.booking_id, pay.amount,
       pay.captured_at IS NULL      AS missing_captured_at,
       pay.stripe_charge_id IS NULL AS missing_charge_id,
       pay.receipt_url IS NULL      AS missing_receipt
FROM public.payments pay
WHERE pay.status = 'captured'
  AND (pay.captured_at IS NULL OR pay.stripe_charge_id IS NULL OR pay.receipt_url IS NULL)
ORDER BY pay.created_at;

-- 3. "Refunded" with nothing ever captured. Should return 0 rows.
SELECT 'payments' AS source, pay.id, pay.booking_id, pay.status
FROM public.payments pay
WHERE pay.status IN ('refunded', 'partially_refunded') AND pay.captured_at IS NULL
UNION ALL
SELECT 'bookings', b.id, b.id, b.payment_status
FROM public.bookings b
WHERE b.payment_status IN ('refunded', 'partially_refunded') AND b.payment_captured_at IS NULL;

-- 4. What a visitor who is NOT signed in can read (the public key).
--    Expected: users 0, addresses 0, bookings 0, customer_profiles 0,
--    and pro_directory more than 0.
BEGIN;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT 'users' AS t, count(*) FROM public.users
UNION ALL SELECT 'addresses', count(*) FROM public.addresses
UNION ALL SELECT 'bookings', count(*) FROM public.bookings
UNION ALL SELECT 'customer_profiles', count(*) FROM public.customer_profiles
UNION ALL SELECT 'pro_directory', count(*) FROM (SELECT id, display_name FROM public.provider_profiles) d;
ROLLBACK;

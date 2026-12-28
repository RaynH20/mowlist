-- referral_checks.sql — run any time in the Supabase SQL Editor.
-- Until MowList has real admin pages, this is how to spot money problems
-- with MowBucks and yard sign bonuses.

-- 1. Money owed to pros that hasn't gone out (bonuses and discount top-ups).
--    "waiting_for_payout_setup" = the pro hasn't finished Stripe payouts yet.
SELECT pt.created_at::date AS owed_since, pp.display_name AS pro, pt.kind, pt.amount,
       pt.attempts, pt.last_error,
       CASE WHEN NOT COALESCE(pp.stripe_connect_payouts_enabled, false) THEN 'waiting_for_payout_setup'
            WHEN pt.attempts >= 72 THEN 'STUCK: gave up, pay by hand in Stripe'
            WHEN pt.last_error IS NOT NULL THEN 'retrying'
            ELSE 'next hourly run' END AS state
FROM public.pending_transfers pt
JOIN public.provider_profiles pp ON pp.id = pt.provider_id
WHERE pt.status = 'pending'
ORDER BY pt.created_at;

-- 2. MowBucks balances (anyone with credit, or below zero after a refund).
SELECT u.email, sum(l.amount) AS mowbucks
FROM public.mowbucks_ledger l JOIN public.users u ON u.id = l.user_id
GROUP BY u.email
HAVING sum(l.amount) <> 0
ORDER BY 2 DESC;

-- 3. Bonuses already sent for a mow that was later refunded (MowList is out
--    that money; decide by hand whether to ask the pro about it).
SELECT rf.code, pt.amount, pt.paid_at, b.id AS booking_id
FROM public.referrals rf
JOIN public.pending_transfers pt ON pt.referral_id = rf.id AND pt.kind = 'referral_bonus' AND pt.status = 'paid'
JOIN public.bookings b ON b.id = rf.first_booking_id
WHERE rf.status = 'void';

-- To give or take MowBucks by hand (e.g. a goodwill credit), use reason 'adjustment':
--   INSERT INTO public.mowbucks_ledger (user_id, amount, reason)
--   SELECT id, 5, 'adjustment' FROM public.users WHERE email = 'customer@example.com';

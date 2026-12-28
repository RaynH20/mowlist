-- founding_pros.sql — run any time in the Supabase SQL Editor.
-- Founding pros: the first 10 pros in each area keep 90% for their first
-- season, and get a free MowList shirt after 10 completed mows.

-- 1. Pros by sign-up order, with completed mows. The first 10 who finished
--    Stripe payouts setup are your founding pros. To make one a founding pro:
--      UPDATE provider_profiles SET founding_rate_until = '2027-12-31' WHERE id = '<pro id>';
SELECT row_number() OVER (ORDER BY pp.created_at) AS signup_order,
       pp.id, pp.display_name, pp.created_at::date AS joined,
       pp.founding_rate_until,
       COALESCE(pp.stripe_connect_payouts_enabled, false) AS payouts_ready,
       (SELECT count(*) FROM public.bookings b WHERE b.provider_id = pp.id AND b.booking_status = 'completed') AS completed_mows
FROM public.provider_profiles pp
ORDER BY pp.created_at;

-- 2. Founding pros who have earned their shirt (10+ completed mows).
SELECT pp.display_name, u.email,
       (SELECT count(*) FROM public.bookings b WHERE b.provider_id = pp.id AND b.booking_status = 'completed') AS completed_mows
FROM public.provider_profiles pp
JOIN public.users u ON u.id = pp.user_id
WHERE pp.founding_rate_until IS NOT NULL
  AND (SELECT count(*) FROM public.bookings b WHERE b.provider_id = pp.id AND b.booking_status = 'completed') >= 10;

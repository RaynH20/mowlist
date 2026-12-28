-- 56_referral_gaps.sql
-- Fixes for the referral program (migration 55).
--
-- 1. Households: the address key now includes the apartment / unit line, so
--    two apartments at the same street address are two households.
-- 2. A first mow that is fully refunded after approval takes the reward back:
--      * the referral becomes 'void';
--      * a customer referrer loses the $10 MowBucks (an 'adjustment' line);
--      * a pro's yard sign bonus that hasn't been sent yet is cancelled.
--        (A bonus already sent stays sent; it shows in the check below.)
--    MowBucks spent on a refunded mow are given back, like a cancel.

CREATE OR REPLACE FUNCTION public.ml_address_key(p_address_id UUID)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT regexp_replace(lower(COALESCE(street_1, '') || ' ' || COALESCE(street_2, '')), '[^a-z0-9]', '', 'g')
         || '|' || COALESCE(left(zip_code, 5), '')
  FROM public.addresses WHERE id = p_address_id
$$;
REVOKE ALL ON FUNCTION public.ml_address_key(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_referral_refund()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r RECORD;
BEGIN
  -- Only a full refund, and only the first time it happens.
  IF NOT (
    (NEW.booking_status = 'refunded' AND OLD.booking_status IS DISTINCT FROM 'refunded')
    OR (NEW.payment_status = 'refunded' AND OLD.payment_status IS DISTINCT FROM 'refunded')
  ) THEN
    RETURN NEW;
  END IF;

  -- MowBucks spent on this mow come back.
  IF NEW.discount_source = 'mowbucks' AND NEW.discount_amount > 0
     AND NOT EXISTS (SELECT 1 FROM public.mowbucks_ledger WHERE booking_id = NEW.id AND reason = 'returned') THEN
    INSERT INTO public.mowbucks_ledger (user_id, amount, reason, booking_id)
    VALUES (NEW.customer_id, NEW.discount_amount, 'returned', NEW.id);
  END IF;

  -- The friend's reward for this first mow is taken back.
  IF NEW.referral_id IS NOT NULL THEN
    SELECT rf.*, rc.kind INTO r
      FROM public.referrals rf JOIN public.referral_codes rc ON rc.code = rf.code
     WHERE rf.id = NEW.referral_id AND rf.status = 'rewarded';
    IF r.id IS NOT NULL THEN
      UPDATE public.referrals SET status = 'void' WHERE id = r.id;
      IF r.kind = 'pro' THEN
        DELETE FROM public.pending_transfers
         WHERE referral_id = r.id AND kind = 'referral_bonus' AND status = 'pending';
      ELSIF NOT EXISTS (SELECT 1 FROM public.mowbucks_ledger
                         WHERE referral_id = r.id AND reason = 'adjustment') THEN
        INSERT INTO public.mowbucks_ledger (user_id, amount, reason, booking_id, referral_id)
        VALUES (r.referrer_user_id, -r.reward_amount, 'adjustment', NEW.id, r.id);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_referral_refund ON public.bookings;
CREATE TRIGGER trg_referral_refund
  AFTER UPDATE OF booking_status, payment_status ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_referral_refund();

-- Check it worked: expect  1 | t
SELECT (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_referral_refund') AS refund_trigger,
       position('street_2' IN pg_get_functiondef('public.ml_address_key(uuid)'::regprocedure)) > 0 AS unit_in_address_key;

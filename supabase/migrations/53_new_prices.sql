-- 53_new_prices.sql
-- New prices (Dec 27, 2026). Same numbers as src/lib/pricing.ts and addons.ts.
--
--             weekly  every 2 weeks  one-time
--   Small       35         45           55
--   Medium      50         62           72
--   Large       75         90          105
--   Add-ons: bag clippings $10, hedge trimming $75 (up to 6 shrubs),
--   leaf cleanup $90. Edging is now included in every mow.
--
-- Bookings made before this keep their price. New bookings can't be saved
-- below the base price plus the add-ons picked.

CREATE OR REPLACE FUNCTION public.ml_base_mow_price(p_size text, p_frequency text)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_size
    WHEN 'small'    THEN CASE p_frequency WHEN 'weekly' THEN 35 WHEN 'biweekly' THEN 45 ELSE 55 END
    WHEN 'standard' THEN CASE p_frequency WHEN 'weekly' THEN 50 WHEN 'biweekly' THEN 62 ELSE 72 END
    WHEN 'medium'   THEN CASE p_frequency WHEN 'weekly' THEN 50 WHEN 'biweekly' THEN 62 ELSE 72 END
    WHEN 'large'    THEN CASE p_frequency WHEN 'weekly' THEN 75 WHEN 'biweekly' THEN 90 ELSE 105 END
    ELSE NULL END::numeric;
$$;

-- Add-on prices. Unknown or retired ids (like the old 'edging') count as 0.
CREATE OR REPLACE FUNCTION public.ml_addon_price(p_id text)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_id
    WHEN 'bagging'        THEN 10
    WHEN 'hedge_trimming' THEN 75
    WHEN 'leaf_cleanup'   THEN 90
    ELSE 0 END::numeric;
$$;

CREATE OR REPLACE FUNCTION public.guard_customer_booking_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_floor NUMERIC;
BEGIN
  IF current_setting('mowlist.system_update', true) = 'on'
     OR auth.uid() IS NULL
     OR COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role'
     OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin') THEN
    RETURN NEW;
  END IF;

  NEW.payment_status       := 'pending';
  NEW.payment_intent_id    := NULL;
  NEW.final_price          := NULL;
  NEW.payment_captured_at  := NULL;
  NEW.customer_approved_at := NULL;
  NEW.completed_at         := NULL;
  NEW.auto_capture_at      := NULL;
  NEW.ready_for_review_at  := NULL;
  NEW.stripe_transfer_id   := NULL;
  NEW.provider_paid_at     := NULL;
  NEW.cancellation_fee     := 0;
  NEW.provider_id          := NULL;
  NEW.booking_status       := 'requested';

  -- Base mow price + the add-ons picked, at MowList's prices (migration 53).
  v_floor := public.ml_base_mow_price(NEW.yard_size_category::TEXT, NEW.service_frequency::TEXT);
  IF v_floor IS NOT NULL THEN
    v_floor := v_floor + COALESCE((
      SELECT sum(public.ml_addon_price(x ->> 'id'))
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.selected_addons::jsonb) = 'array' THEN NEW.selected_addons::jsonb ELSE '[]'::jsonb END) x
    ), 0);
  END IF;
  IF v_floor IS NOT NULL AND COALESCE(NEW.estimated_price, 0) < v_floor THEN
    RAISE EXCEPTION 'That price is below our price for this yard. Please start your booking again.';
  END IF;
  RETURN NEW;
END;
$$;

-- Check it worked: expect  50 | 105 | 75 | 0
SELECT public.ml_base_mow_price('medium', 'weekly') AS medium_weekly,
       public.ml_base_mow_price('large', 'one_time') AS large_one_time,
       public.ml_addon_price('hedge_trimming') AS hedge,
       public.ml_addon_price('edging') AS edging_now_included;

-- =============================================================================
-- 34_pay_at_booking_live.sql
--
--   • Customers pay once, at booking: the card is held right away, or (for a
--     visit more than 5 days out) saved and held 2 days before
--     (hold_scheduled → hold-plan-visits). Pros only see jobs that are paid
--     for or set to be held.
--   • Live updates: bookings changes are pushed to open screens (Realtime).
--
-- Run in the Supabase SQL Editor with "Run without RLS". Safe to re-run.
-- Requires 33_recurring_plans.sql.
-- =============================================================================

BEGIN;

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS hold_scheduled BOOLEAN NOT NULL DEFAULT false;

-- hold_scheduled is MowList's to set (via schedule_card_hold), not the browser's.
CREATE OR REPLACE FUNCTION public.guard_booking_plan_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF current_setting('mowlist.system_update', true) = 'on'
     OR COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.plan_id := NULL;
    NEW.top_rated_until := NULL;
    NEW.released_by_provider_id := NULL;
    NEW.hold_scheduled := false;
    RETURN NEW;
  END IF;
  IF NEW.plan_id IS DISTINCT FROM OLD.plan_id
     OR NEW.pro_preference IS DISTINCT FROM OLD.pro_preference
     OR NEW.top_rated_until IS DISTINCT FROM OLD.top_rated_until
     OR NEW.released_by_provider_id IS DISTINCT FROM OLD.released_by_provider_id
     OR NEW.hold_scheduled IS DISTINCT FROM OLD.hold_scheduled THEN
    RAISE EXCEPTION 'Plan and matching fields can only be changed by MowList';
  END IF;
  RETURN NEW;
END;
$$;

-- Is this job paid for (or set to be held)? Plan visits after the first are
-- held automatically, so they count too.
CREATE OR REPLACE FUNCTION public.ml_booking_payment_ready(p_booking_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.id = p_booking_id
      AND (
        b.payment_status IN ('authorized', 'captured')
        OR b.hold_scheduled
        OR (b.plan_id IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM public.service_plans sp WHERE sp.template_booking_id = b.id))
      )
  )
$$;

-- Customer: "save my card, hold it 2 days before the visit".
CREATE OR REPLACE FUNCTION public.schedule_card_hold(p_booking_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings
     SET hold_scheduled = true, updated_at = NOW()
   WHERE id = p_booking_id
     AND customer_id = auth.uid()
     AND payment_status IN ('pending', 'failed')
     AND booking_status IN ('requested', 'pushed_to_radar', 'matching_pending', 'searching_failed',
                            'booked', 'provider_assigned');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This booking can no longer be set up for payment';
  END IF;
  RETURN 'scheduled';
END;
$$;

-- Matching only starts once the job is paid for.
CREATE OR REPLACE FUNCTION public.push_booking_to_radar_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.booking_status = 'pushed_to_radar'
     AND COALESCE(auth.jwt() ->> 'role', 'service_role') <> 'service_role'
     AND NOT public.ml_booking_payment_ready(NEW.id) THEN
    NEW.booking_status := OLD.booking_status;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_bookings_aa_radar_needs_payment ON public.bookings;
-- "aa_" so it sorts (and runs) before tr_bookings_auto_match_standby.
CREATE TRIGGER tr_bookings_aa_radar_needs_payment
  BEFORE UPDATE OF booking_status ON public.bookings
  FOR EACH ROW
  WHEN (NEW.booking_status = 'pushed_to_radar')
  EXECUTE FUNCTION public.push_booking_to_radar_guard();

-- Job Board and claim: same as 33, plus paid-for jobs only.
DROP FUNCTION IF EXISTS public.get_job_board();

CREATE FUNCTION public.get_job_board()
RETURNS TABLE (
  id UUID,
  address_id UUID,
  service_type TEXT,
  service_frequency TEXT,
  yard_size_category TEXT,
  scheduled_date DATE,
  scheduled_time_window TEXT,
  estimated_price NUMERIC,
  provider_payout_amount NUMERIC,
  booking_status TEXT,
  payment_status TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ,
  selected_addons JSONB,
  address_city TEXT,
  address_state TEXT,
  address_zip TEXT,
  distance_miles DOUBLE PRECISION,
  gate_access TEXT,
  steep_slope BOOLEAN
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pp RECORD;
  v_has_areas BOOLEAN;
  v_top BOOLEAN;
BEGIN
  SELECT p.id, p.last_lat, p.last_lng, COALESCE(p.service_radius_miles, 15) AS radius,
         p.equipment, p.max_deck_inches
    INTO pp
  FROM public.provider_profiles p WHERE p.user_id = auth.uid();

  IF pp.id IS NULL THEN
    RETURN;
  END IF;

  v_top := public.ml_pro_is_top_rated(pp.id);

  SELECT EXISTS (
    SELECT 1 FROM public.service_areas sa WHERE sa.provider_id = pp.id AND sa.is_active = true
  ) INTO v_has_areas;

  RETURN QUERY
  SELECT
    b.id,
    b.address_id,
    b.service_type::TEXT,
    b.service_frequency::TEXT,
    b.yard_size_category::TEXT,
    b.scheduled_date,
    b.scheduled_time_window::TEXT,
    b.estimated_price::NUMERIC,
    COALESCE(b.provider_payout_amount, ROUND(b.estimated_price * 0.85, 2))::NUMERIC,
    b.booking_status::TEXT,
    b.payment_status::TEXT,
    b.notes::TEXT,
    b.created_at,
    to_jsonb(b.selected_addons),
    a.city::TEXT,
    a.state::TEXT,
    a.zip_code::TEXT,
    d.miles,
    b.gate_access::TEXT,
    COALESCE(b.steep_slope, false)
  FROM public.bookings b
  LEFT JOIN public.addresses a ON a.id = b.address_id
  CROSS JOIN LATERAL (
    SELECT public.ml_distance_miles(pp.last_lat, pp.last_lng,
                                    a.latitude::DOUBLE PRECISION, a.longitude::DOUBLE PRECISION) AS miles
  ) d
  WHERE b.provider_id IS NULL
    AND b.booking_status IN ('requested', 'searching_failed')
    AND (b.scheduled_date IS NULL OR b.scheduled_date >= CURRENT_DATE)
    AND b.customer_id IS DISTINCT FROM auth.uid()
    AND public.ml_equipment_fits(pp.equipment, pp.max_deck_inches,
                                 b.gate_access, b.steep_slope,
                                 b.yard_size_category::TEXT, to_jsonb(b.selected_addons))
    AND NOT public.ml_pro_excluded(b.id, b.customer_id, pp.id)
    AND public.ml_booking_payment_ready(b.id)
    AND (v_top OR b.pro_preference <> 'best_rated'
         OR b.top_rated_until IS NULL OR b.top_rated_until <= NOW())
    AND (
      (d.miles IS NOT NULL AND d.miles <= pp.radius)
      OR EXISTS (
        SELECT 1 FROM public.service_areas sa
        WHERE sa.provider_id = pp.id AND sa.is_active = true
          AND (
            (sa.zip_code IS NOT NULL AND sa.zip_code <> '' AND sa.zip_code = a.zip_code)
            OR (lower(sa.city) = lower(a.city) AND lower(sa.state) = lower(a.state))
          )
      )
      OR (NOT v_has_areas AND (pp.last_lat IS NULL OR d.miles IS NULL))
    )
  ORDER BY d.miles ASC NULLS LAST, b.scheduled_date ASC NULLS LAST, b.created_at ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_booking(p_booking_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pro UUID;
  v_equipment TEXT[];
  v_deck INTEGER;
  v_top BOOLEAN;
  v_claimed UUID;
BEGIN
  SELECT id, equipment, max_deck_inches INTO v_pro, v_equipment, v_deck
  FROM public.provider_profiles WHERE user_id = auth.uid();
  IF v_pro IS NULL THEN
    RAISE EXCEPTION 'Only pros can claim jobs';
  END IF;
  v_top := public.ml_pro_is_top_rated(v_pro);

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings b
     SET provider_id = v_pro, booking_status = 'provider_assigned', updated_at = NOW()
   WHERE b.id = p_booking_id
     AND b.provider_id IS NULL
     AND b.booking_status IN ('requested', 'searching_failed')
     AND public.ml_equipment_fits(v_equipment, v_deck, b.gate_access, b.steep_slope,
                                  b.yard_size_category::TEXT, to_jsonb(b.selected_addons))
     AND NOT public.ml_pro_excluded(b.id, b.customer_id, v_pro)
     AND public.ml_booking_payment_ready(b.id)
     AND (v_top OR b.pro_preference <> 'best_rated'
          OR b.top_rated_until IS NULL OR b.top_rated_until <= NOW())
  RETURNING b.id INTO v_claimed;

  IF v_claimed IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = p_booking_id
        AND b.provider_id IS NULL
        AND b.booking_status IN ('requested', 'searching_failed')
    ) THEN
      RETURN 'not_a_fit';
    END IF;
    RETURN 'already_claimed';
  END IF;

  INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
  VALUES (p_booking_id, 'provider_assigned', auth.uid(), jsonb_build_object('source', 'job_board_claim'));

  RETURN 'claimed';
END;
$$;

REVOKE ALL ON FUNCTION public.ml_booking_payment_ready(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.schedule_card_hold(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_job_board() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_booking(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_card_hold(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_job_board() TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_booking(UUID) TO authenticated;

COMMIT;

-- Live updates: push bookings changes to open screens. (Each person still
-- only receives rows they're allowed to read.)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.bookings;
EXCEPTION
  WHEN duplicate_object THEN NULL;   -- already added
  WHEN undefined_object THEN RAISE NOTICE 'supabase_realtime publication not found; live updates fall back to polling.';
END $$;

NOTIFY pgrst, 'reload schema';

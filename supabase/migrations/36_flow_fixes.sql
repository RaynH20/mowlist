-- =============================================================================
-- 36_flow_fixes.sql
--
-- Fixes found while testing the booking / plan / dispute / cancel flows.
--
--   1. Pros could assign themselves ANY unclaimed job with a plain update
--      (an old "accept unassigned" rule), skipping the blocked-pro,
--      best-rated and paid-for checks. Claims now only go through
--      claim_booking / offers.
--   2. Pros could change the price, payment fields and the 24-hour review
--      timer on their own jobs (e.g. jump straight to "waiting for OK" with
--      the timer already run out, then trigger the charge). Pros can now
--      only move a job forward step by step; MowList sets the 24-hour timer.
--      After a reported problem, the pro must take a new After photo before
--      sending it back.
--   3. Customers could push the 24-hour review timer out (pro never paid).
--   4. Reviews: anyone could post a review for any pro, and pros could edit
--      their own star rating. Now only the customer of a finished job can
--      review that job's pro, and pros can only flag a review.
--   5. Recurring plans:
--        • a plan whose first visit was never paid (checkout abandoned) no
--          longer creates visits;
--        • a visit whose card hold failed is taken off the job board;
--        • "keep my pro" visits now send the "pro booked" / "new job" emails;
--        • dates use Wilkes-Barre time (America/New_York), not UTC.
--   6. "Best rated": live offers during the first 6 hours go to top-rated
--      pros only (the job board already worked that way).
--   7. "Don't send this pro again" / "Try someone new": if that pro is
--      already booked on an upcoming visit, the visit goes back to matching.
--   8. A pro who hands a visit back is never offered it again, even if a
--      second pro hands it back too.
--   9. cancel_matching never cancels a job that already has a card hold (the
--      app then uses cancel-booking, which releases the hold).
--  10. Pros can replace photos while fixing a reported problem (they could
--      not delete the old one).
--  11. A booking made from the app always starts unpaid and unassigned, and
--      can't be priced below the base mow price (it could be created already
--      marked "paid", or at $1).
--
-- Run in the Supabase SQL Editor with "Run without RLS". Safe to re-run.
-- Requires 31–35.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Helper: today in Wilkes-Barre
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_today()
RETURNS DATE LANGUAGE sql STABLE
AS $$ SELECT (now() AT TIME ZONE 'America/New_York')::DATE $$;

-- -----------------------------------------------------------------------------
-- 1. Pros update only jobs that are already theirs
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Providers can update assigned or accept unassigned bookings" ON public.bookings;
DROP POLICY IF EXISTS "Providers can update assigned bookings" ON public.bookings;
CREATE POLICY "Providers can update assigned bookings" ON public.bookings
  FOR UPDATE
  USING (provider_id = public.current_provider_id())
  WITH CHECK (provider_id = public.current_provider_id());

-- -----------------------------------------------------------------------------
-- 2 + 3. What pros and customers may change on a booking themselves
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_booking_roles()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_is_pro BOOLEAN;
  v_since TIMESTAMPTZ;
BEGIN
  -- MowList's own functions, edge functions, cron and admins: trusted.
  IF current_setting('mowlist.system_update', true) = 'on'
     OR v_uid IS NULL
     OR COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role'
     OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role = 'admin') THEN
    RETURN NEW;
  END IF;

  -- ---------------- Customer ----------------
  IF v_uid = OLD.customer_id THEN
    IF NEW.auto_capture_at        IS DISTINCT FROM OLD.auto_capture_at
       OR NEW.ready_for_review_at IS DISTINCT FROM OLD.ready_for_review_at
       OR NEW.completed_at        IS DISTINCT FROM OLD.completed_at
       OR NEW.payment_captured_at IS DISTINCT FROM OLD.payment_captured_at
       OR NEW.payment_intent_id   IS DISTINCT FROM OLD.payment_intent_id
       OR NEW.stripe_transfer_id  IS DISTINCT FROM OLD.stripe_transfer_id
       OR NEW.provider_paid_at    IS DISTINCT FROM OLD.provider_paid_at
       OR NEW.dispute_resolution  IS DISTINCT FROM OLD.dispute_resolution
       OR NEW.dispute_resolved_at IS DISTINCT FROM OLD.dispute_resolved_at THEN
      RAISE EXCEPTION 'Only MowList can change the review timer or payment records';
    END IF;
    IF NEW.customer_approved_at IS DISTINCT FROM OLD.customer_approved_at
       AND OLD.booking_status <> 'pending_review' THEN
      RAISE EXCEPTION 'You can only approve a job that is waiting for your OK';
    END IF;
    -- No dates in the future (they time the pro's fix photo).
    IF NEW.disputed_at IS DISTINCT FROM OLD.disputed_at THEN
      NEW.disputed_at := LEAST(NEW.disputed_at, NOW());
    END IF;
    IF NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at THEN
      NEW.reviewed_at := LEAST(NEW.reviewed_at, NOW());
    END IF;
    RETURN NEW;
  END IF;

  -- ---------------- Pro ----------------
  v_is_pro := OLD.provider_id IS NOT NULL AND OLD.provider_id = public.current_provider_id();
  IF NOT v_is_pro THEN
    RETURN NEW;   -- RLS already stops everyone else
  END IF;

  IF NEW.estimated_price           IS DISTINCT FROM OLD.estimated_price
     OR NEW.final_price            IS DISTINCT FROM OLD.final_price
     OR NEW.platform_fee           IS DISTINCT FROM OLD.platform_fee
     OR NEW.provider_payout_amount IS DISTINCT FROM OLD.provider_payout_amount
     OR NEW.payment_status         IS DISTINCT FROM OLD.payment_status
     OR NEW.payment_intent_id      IS DISTINCT FROM OLD.payment_intent_id
     OR NEW.payment_captured_at    IS DISTINCT FROM OLD.payment_captured_at
     OR NEW.stripe_transfer_id     IS DISTINCT FROM OLD.stripe_transfer_id
     OR NEW.provider_paid_at       IS DISTINCT FROM OLD.provider_paid_at
     OR NEW.customer_id            IS DISTINCT FROM OLD.customer_id
     OR NEW.provider_id            IS DISTINCT FROM OLD.provider_id
     OR NEW.address_id             IS DISTINCT FROM OLD.address_id
     OR NEW.scheduled_date         IS DISTINCT FROM OLD.scheduled_date
     OR NEW.yard_size_category     IS DISTINCT FROM OLD.yard_size_category
     OR NEW.selected_addons::TEXT  IS DISTINCT FROM OLD.selected_addons::TEXT
     OR NEW.customer_approved_at   IS DISTINCT FROM OLD.customer_approved_at
     OR NEW.reviewed_at            IS DISTINCT FROM OLD.reviewed_at
     OR NEW.completed_at           IS DISTINCT FROM OLD.completed_at
     OR NEW.disputed_at            IS DISTINCT FROM OLD.disputed_at
     OR NEW.dispute_reason         IS DISTINCT FROM OLD.dispute_reason
     OR NEW.dispute_count          IS DISTINCT FROM OLD.dispute_count
     OR NEW.cancelled_at           IS DISTINCT FROM OLD.cancelled_at
     OR NEW.cancelled_by           IS DISTINCT FROM OLD.cancelled_by THEN
    RAISE EXCEPTION 'Pros can’t change the price, payment, schedule or customer details of a job';
  END IF;

  IF NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    IF NOT (
         (OLD.booking_status IN ('booked', 'provider_assigned') AND NEW.booking_status = 'on_the_way')
      OR (OLD.booking_status = 'on_the_way'  AND NEW.booking_status IN ('arrived', 'in_progress'))
      OR (OLD.booking_status = 'arrived'     AND NEW.booking_status IN ('in_progress', 'mowing'))
      OR (OLD.booking_status IN ('in_progress', 'mowing') AND NEW.booking_status IN ('in_progress', 'mowing', 'pending_review'))
      OR (OLD.booking_status = 'disputed'    AND NEW.booking_status = 'pending_review')
    ) THEN
      RAISE EXCEPTION 'A job can’t go from % to % that way', OLD.booking_status, NEW.booking_status;
    END IF;

    IF NEW.booking_status = 'pending_review' THEN
      -- Needs an After photo of the lawn.
      IF NEW.after_photo_url IS NULL AND NOT EXISTS (
        SELECT 1 FROM public.booking_photos p
        WHERE p.booking_id = NEW.id AND p.photo_role = 'after' AND p.addon_id IS NULL
      ) THEN
        RAISE EXCEPTION 'Take the After photo first';
      END IF;
      -- Sending a fix: needs an After photo taken since the problem was reported.
      IF OLD.booking_status = 'disputed' THEN
        v_since := COALESCE(OLD.disputed_at, OLD.reviewed_at);
        IF v_since IS NOT NULL
           AND COALESCE(NEW.after_photo_at, '-infinity'::TIMESTAMPTZ) <= v_since
           AND NOT EXISTS (
             SELECT 1 FROM public.booking_photos p
             WHERE p.booking_id = NEW.id AND p.photo_role = 'after' AND p.uploaded_at > v_since
           ) THEN
          RAISE EXCEPTION 'Take a new After photo of the fix first';
        END IF;
      END IF;
      -- The customer always gets a full 24 hours, timed by MowList.
      NEW.ready_for_review_at := NOW();
      NEW.auto_capture_at := NOW() + INTERVAL '24 hours';
      RETURN NEW;
    END IF;
  END IF;

  -- The review timer is MowList's.
  NEW.auto_capture_at := OLD.auto_capture_at;
  NEW.ready_for_review_at := OLD.ready_for_review_at;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_booking_roles ON public.bookings;
CREATE TRIGGER trg_guard_booking_roles
  BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_booking_roles();

-- New bookings made from the app: always start unpaid and unassigned
-- (a pro is found after checkout), and never below the base mow price.
-- (Before this, a booking could be created already marked "paid" — it then
-- showed on the job board with no card hold behind it — or at $1.)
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

  -- Base mow price (src/lib/pricing.ts BASE_PRICES); add-ons come on top.
  v_floor := CASE NEW.yard_size_category::TEXT
    WHEN 'small'    THEN CASE NEW.service_frequency WHEN 'weekly' THEN 35 WHEN 'biweekly' THEN 42 ELSE 55 END
    WHEN 'standard' THEN CASE NEW.service_frequency WHEN 'weekly' THEN 45 WHEN 'biweekly' THEN 52 ELSE 65 END
    WHEN 'medium'   THEN CASE NEW.service_frequency WHEN 'weekly' THEN 45 WHEN 'biweekly' THEN 52 ELSE 65 END
    WHEN 'large'    THEN CASE NEW.service_frequency WHEN 'weekly' THEN 60 WHEN 'biweekly' THEN 70 ELSE 85 END
    ELSE NULL
  END;
  IF v_floor IS NOT NULL AND COALESCE(NEW.estimated_price, 0) < v_floor THEN
    RAISE EXCEPTION 'That price is below our price for this yard. Please start your booking again.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_customer_booking_insert ON public.bookings;
CREATE TRIGGER trg_guard_customer_booking_insert
  BEFORE INSERT ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_customer_booking_insert();

-- -----------------------------------------------------------------------------
-- 4. Reviews
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Customers can create reviews" ON public.reviews;   -- schema.sql: no booking check
DROP POLICY IF EXISTS "Customers can submit reviews for their own bookings" ON public.reviews;
CREATE POLICY "Customers can submit reviews for their own bookings" ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK (
    reviews.customer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = reviews.booking_id
        AND b.customer_id = auth.uid()
        AND b.provider_id = reviews.provider_id
        AND b.booking_status IN ('completed', 'pending_review', 'disputed')
    )
  );

-- (Same as migration 22; the column rules are in guard_review_fields below.)
DROP POLICY IF EXISTS "Customers can update their own reviews" ON public.reviews;
CREATE POLICY "Customers can update their own reviews" ON public.reviews
  FOR UPDATE TO authenticated
  USING (customer_id = auth.uid())
  WITH CHECK (customer_id = auth.uid());

DROP POLICY IF EXISTS "Pros can dispute reviews of themselves" ON public.reviews;
CREATE POLICY "Pros can dispute reviews of themselves" ON public.reviews
  FOR UPDATE TO authenticated
  USING (provider_id = public.current_provider_id())
  WITH CHECK (provider_id = public.current_provider_id());

CREATE OR REPLACE FUNCTION public.guard_review_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL
     OR COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role'
     OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role = 'admin') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.dispute_status := 'none';
    NEW.dispute_reason := NULL;
    NEW.dispute_resolved_at := NULL;
    RETURN NEW;
  END IF;

  IF v_uid = OLD.customer_id THEN
    IF NEW.booking_id IS DISTINCT FROM OLD.booking_id
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
       OR NEW.dispute_status IS DISTINCT FROM OLD.dispute_status
       OR NEW.dispute_reason IS DISTINCT FROM OLD.dispute_reason
       OR NEW.dispute_resolved_at IS DISTINCT FROM OLD.dispute_resolved_at THEN
      RAISE EXCEPTION 'You can only change your stars and comment';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.provider_id = public.current_provider_id() THEN
    IF NEW.booking_id IS DISTINCT FROM OLD.booking_id
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
       OR NEW.rating IS DISTINCT FROM OLD.rating
       OR NEW.comment IS DISTINCT FROM OLD.comment
       OR NEW.dispute_resolved_at IS DISTINCT FROM OLD.dispute_resolved_at
       OR (NEW.dispute_status IS DISTINCT FROM OLD.dispute_status
           AND NOT (OLD.dispute_status = 'none' AND NEW.dispute_status = 'disputed')) THEN
      RAISE EXCEPTION 'Pros can only flag a review for MowList to check';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Not your review';
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_review_fields ON public.reviews;
CREATE TRIGGER trg_guard_review_fields
  BEFORE INSERT OR UPDATE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.guard_review_fields();

-- Status events: you can only add events for your own jobs, as yourself.
DROP POLICY IF EXISTS "Users can create booking status events" ON public.booking_status_events;
CREATE POLICY "Users can create booking status events" ON public.booking_status_events
  FOR INSERT
  WITH CHECK (
    (booking_status_events.changed_by_user_id IS NULL OR booking_status_events.changed_by_user_id = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_status_events.booking_id
        AND (b.customer_id = auth.uid() OR b.provider_id = public.current_provider_id())
    )
  );

-- -----------------------------------------------------------------------------
-- 5a. Paid for? A plan visit or a "hold later" booking whose card hold
--     failed is NOT ready (kept off the job board and away from offers).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_booking_payment_ready(p_booking_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.id = p_booking_id
      AND (
        b.payment_status IN ('authorized', 'captured')
        OR (b.payment_status IS DISTINCT FROM 'failed' AND (
              b.hold_scheduled
              OR (b.plan_id IS NOT NULL AND NOT EXISTS (
                    SELECT 1 FROM public.service_plans sp WHERE sp.template_booking_id = b.id))
           ))
      )
  )
$$;

-- -----------------------------------------------------------------------------
-- 8. Excluded pros: also anyone who ever handed this visit back.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_pro_excluded(
  p_booking_id UUID, p_customer_id UUID, p_provider_id UUID
) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.customer_pro_prefs c
           WHERE c.customer_id = p_customer_id AND c.provider_id = p_provider_id
         )
      OR EXISTS (
           SELECT 1 FROM public.bookings b
           WHERE b.id = p_booking_id
             AND (b.released_by_provider_id = p_provider_id
                  OR b.missed_by_provider_id = p_provider_id)
         )
      OR EXISTS (
           SELECT 1 FROM public.booking_status_events e
           JOIN public.provider_profiles pp ON pp.user_id = e.changed_by_user_id
           WHERE e.booking_id = p_booking_id
             AND pp.id = p_provider_id
             AND e.metadata_json ->> 'source' = 'pro_release'
         )
$$;

-- -----------------------------------------------------------------------------
-- 6. Live offers: during a "Best rated" visit's first 6 hours, top-rated
--    pros only. (Same as 33 otherwise.)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_find_standby_pro(
  p_booking_id UUID,
  p_customer_id UUID,
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_radius_miles DOUBLE PRECISION
) RETURNS TABLE (provider_id UUID, distance_miles DOUBLE PRECISION)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT pp.id, d.miles
  FROM public.provider_profiles pp
  CROSS JOIN (
    SELECT b.gate_access, b.steep_slope, b.yard_size_category::TEXT AS yard,
           to_jsonb(b.selected_addons) AS addons, b.pro_preference AS pref,
           b.top_rated_until
    FROM public.bookings b WHERE b.id = p_booking_id
  ) bk
  CROSS JOIN LATERAL (
    SELECT public.ml_distance_miles(pp.last_lat, pp.last_lng, p_lat, p_lng) AS miles
  ) d
  WHERE pp.is_on_standby = true
    AND COALESCE(pp.is_available, true) = true
    AND pp.stripe_connect_charges_enabled = true
    AND pp.last_heartbeat_at > NOW() - INTERVAL '2 minutes'
    AND pp.last_lat IS NOT NULL AND pp.last_lng IS NOT NULL
    AND pp.user_id IS DISTINCT FROM p_customer_id
    AND d.miles <= p_radius_miles
    AND public.ml_equipment_fits(pp.equipment, pp.max_deck_inches,
                                 bk.gate_access, bk.steep_slope, bk.yard, bk.addons)
    AND NOT public.ml_pro_excluded(p_booking_id, p_customer_id, pp.id)
    AND (bk.pref <> 'best_rated' OR bk.top_rated_until IS NULL OR bk.top_rated_until <= NOW()
         OR public.ml_pro_is_top_rated(pp.id))
    AND NOT EXISTS (
      SELECT 1 FROM public.pending_offers po
      WHERE po.booking_id = p_booking_id AND po.provider_id = pp.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.pending_offers po
      WHERE po.provider_id = pp.id AND po.response IS NULL AND po.expires_at > NOW()
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.provider_id = pp.id
        AND b.booking_status IN ('on_the_way', 'arrived', 'in_progress', 'mowing')
    )
  ORDER BY
    CASE WHEN bk.pref = 'best_rated' AND public.ml_pro_is_top_rated(pp.id) THEN 0 ELSE 1 END,
    CASE WHEN pp.equipment IS NULL OR cardinality(pp.equipment) = 0 THEN 1 ELSE 0 END,
    d.miles ASC
  LIMIT 1
$$;

-- -----------------------------------------------------------------------------
-- Job Board: same as 34, but "today" is Wilkes-Barre's today (a job for
-- today no longer vanishes at 7–8 pm when UTC rolls over).
-- -----------------------------------------------------------------------------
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
    NULL::TEXT,  -- customer notes (gate codes etc.) only shown after a pro claims the job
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
    AND (b.scheduled_date IS NULL OR b.scheduled_date >= public.ml_today())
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

-- -----------------------------------------------------------------------------
-- 7. After a visit: keep / try someone new / don't send again.
--    Same as 33, plus: an upcoming visit already booked with that pro (not
--    started yet) goes back to matching without them.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_unassign_upcoming(p_customer_id UUID, p_provider_id UUID, p_only_next BOOLEAN)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r RECORD;
  n INTEGER := 0;
BEGIN
  PERFORM set_config('mowlist.system_update', 'on', true);
  FOR r IN
    SELECT b.id FROM public.bookings b
    WHERE b.customer_id = p_customer_id
      AND b.provider_id = p_provider_id
      AND b.booking_status IN ('booked', 'provider_assigned')
      AND (b.scheduled_date IS NULL OR b.scheduled_date >= public.ml_today())
    ORDER BY b.scheduled_date ASC NULLS LAST
    LIMIT CASE WHEN p_only_next THEN 1 ELSE 1000 END
    FOR UPDATE
  LOOP
    UPDATE public.bookings
       SET provider_id = NULL, booking_status = 'requested', updated_at = NOW()
     WHERE id = r.id;
    INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
    VALUES (r.id, 'requested', auth.uid(), jsonb_build_object('source', 'customer_pro_choice', 'provider_id', p_provider_id));
    UPDATE public.bookings SET booking_status = 'pushed_to_radar' WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_pro_choice(p_provider_id UUID, p_action TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Sign in first';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.bookings
    WHERE customer_id = v_me AND provider_id = p_provider_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.customer_pro_prefs
    WHERE customer_id = v_me AND provider_id = p_provider_id
  ) THEN
    RAISE EXCEPTION 'You have not had a job with this pro';
  END IF;

  IF p_action = 'keep' THEN
    DELETE FROM public.customer_pro_prefs WHERE customer_id = v_me AND provider_id = p_provider_id;
    UPDATE public.service_plans
       SET preferred_provider_id = p_provider_id, pro_preference = 'keep', updated_at = NOW()
     WHERE customer_id = v_me AND status = 'active';

  ELSIF p_action = 'skip_next' THEN
    INSERT INTO public.customer_pro_prefs (customer_id, provider_id, kind)
    VALUES (v_me, p_provider_id, 'skip_next')
    ON CONFLICT (customer_id, provider_id, kind) DO NOTHING;
    PERFORM public.ml_unassign_upcoming(v_me, p_provider_id, true);

  ELSIF p_action = 'block' THEN
    INSERT INTO public.customer_pro_prefs (customer_id, provider_id, kind)
    VALUES (v_me, p_provider_id, 'blocked')
    ON CONFLICT (customer_id, provider_id, kind) DO NOTHING;
    DELETE FROM public.customer_pro_prefs
     WHERE customer_id = v_me AND provider_id = p_provider_id AND kind = 'skip_next';
    UPDATE public.service_plans
       SET preferred_provider_id = NULL, updated_at = NOW()
     WHERE customer_id = v_me AND preferred_provider_id = p_provider_id;
    PERFORM public.ml_unassign_upcoming(v_me, p_provider_id, false);

  ELSIF p_action = 'unblock' THEN
    DELETE FROM public.customer_pro_prefs WHERE customer_id = v_me AND provider_id = p_provider_id;

  ELSE
    RAISE EXCEPTION 'Unknown action';
  END IF;

  RETURN p_action;
END;
$$;

-- When another pro is assigned, "try someone new" marks are done — but only
-- once the skipped pro is actually off this customer's upcoming visits.
-- (Same as 33.) Nothing to change.

-- -----------------------------------------------------------------------------
-- 5b. Create the next visit for every plan that's due (2 days ahead).
--     Same as 33, plus:
--       • only for plans whose first visit was paid for (or set to be held);
--       • Wilkes-Barre dates;
--       • a "keep my pro" visit is created first and then given to the pro,
--         so the "pro booked" and "new job" emails go out.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_due_plan_visits()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  p RECORD;
  t RECORD;
  v_today DATE := public.ml_today();
  v_step INTEGER;
  v_price NUMERIC;
  v_keep UUID;
  v_new UUID;
  v_count INTEGER := 0;
BEGIN
  PERFORM set_config('mowlist.system_update', 'on', true);

  FOR p IN
    SELECT sp.* FROM public.service_plans sp
    WHERE sp.status = 'active' AND sp.next_visit_date <= v_today + 2
      -- The first visit must have been paid for at checkout (or set to be
      -- held). A plan from an abandoned checkout makes no visits.
      AND (
        sp.template_booking_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.bookings tb
          WHERE tb.id = sp.template_booking_id
            AND (tb.payment_status IN ('authorized', 'captured', 'refunded', 'partially_refunded')
                 OR tb.hold_scheduled
                 OR tb.payment_intent_id IS NOT NULL)
        )
      )
    FOR UPDATE SKIP LOCKED
  LOOP
    v_step := CASE p.frequency WHEN 'weekly' THEN 7 ELSE 14 END;

    WHILE p.next_visit_date < v_today LOOP
      p.next_visit_date := p.next_visit_date + v_step;
    END LOOP;

    IF p.next_visit_date <= v_today + 2
       AND NOT EXISTS (
         SELECT 1 FROM public.bookings
         WHERE plan_id = p.id AND scheduled_date = p.next_visit_date
       ) THEN

      SELECT * INTO t FROM public.bookings WHERE id = p.template_booking_id;
      v_price := public.ml_plan_visit_price(p.yard_size_category, p.frequency, p.recurring_addons);

      IF v_price IS NOT NULL THEN
        v_keep := NULL;
        IF p.pro_preference = 'keep' AND p.preferred_provider_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM public.customer_pro_prefs c
             WHERE c.customer_id = p.customer_id AND c.provider_id = p.preferred_provider_id
           )
           AND EXISTS (
             SELECT 1 FROM public.provider_profiles pp
             WHERE pp.id = p.preferred_provider_id
               AND pp.stripe_connect_charges_enabled = true
               AND COALESCE(pp.is_available, true) = true
           ) THEN
          v_keep := p.preferred_provider_id;
        END IF;

        INSERT INTO public.bookings (
          customer_id, address_id, plan_id, yard_size_category, service_type,
          service_frequency, scheduled_date, scheduled_time_window,
          estimated_price, platform_fee, provider_payout_amount, payment_status,
          booking_status, provider_id, notes, selected_addons,
          overgrown_surcharge_max, surcharge_terms_accepted_at,
          gate_access, steep_slope, pro_preference, top_rated_until
        ) VALUES (
          p.customer_id, p.address_id, p.id, p.yard_size_category, 'lawn_mowing',
          p.frequency, p.next_visit_date, p.scheduled_time_window,
          v_price, ROUND(v_price * 0.15, 2), ROUND(v_price * 0.85, 2), 'pending',
          CASE WHEN v_keep IS NOT NULL THEN 'provider_assigned' ELSE 'pushed_to_radar' END,
          NULL, t.notes, p.recurring_addons,
          FLOOR(v_price * 0.5), COALESCE(t.surcharge_terms_accepted_at, p.created_at),
          t.gate_access, t.steep_slope, p.pro_preference,
          CASE WHEN p.pro_preference = 'best_rated' THEN NOW() + INTERVAL '6 hours' END
        ) RETURNING id INTO v_new;

        IF v_keep IS NOT NULL THEN
          -- An UPDATE, so the email webhook (bookings UPDATE) tells the
          -- customer and the pro.
          UPDATE public.bookings SET provider_id = v_keep, updated_at = NOW() WHERE id = v_new;
        END IF;

        INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
        VALUES (v_new, CASE WHEN v_keep IS NOT NULL THEN 'provider_assigned' ELSE 'requested' END,
                NULL, jsonb_build_object('source', 'service_plan', 'plan_id', p.id));

        v_count := v_count + 1;
      END IF;

      p.next_visit_date := p.next_visit_date + v_step;
    END IF;

    UPDATE public.service_plans
       SET next_visit_date = p.next_visit_date, updated_at = NOW()
     WHERE id = p.id;
  END LOOP;

  RETURN v_count;
END;
$$;

-- -----------------------------------------------------------------------------
-- 9. cancel_matching: only for jobs with no card hold. (A held job goes
--    through cancel-booking, which releases the hold.) Same as 31 otherwise.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_matching(p_booking_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b RECORD;
BEGIN
  SELECT id, customer_id, provider_id, booking_status, payment_status, payment_intent_id INTO b
  FROM public.bookings WHERE id = p_booking_id FOR UPDATE;

  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;

  IF b.provider_id IS NOT NULL
     OR b.payment_intent_id IS NOT NULL
     OR b.payment_status IN ('authorized', 'captured')
     OR b.booking_status NOT IN ('requested', 'pushed_to_radar', 'matching_pending', 'searching_failed') THEN
    RETURN b.booking_status;
  END IF;

  UPDATE public.pending_offers
     SET response = 'expired', responded_at = NOW()
   WHERE booking_id = p_booking_id AND response IS NULL;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings
     SET booking_status = 'cancelled', cancelled_by = 'customer', updated_at = NOW()
   WHERE id = p_booking_id;

  INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
  VALUES (p_booking_id, 'cancelled', auth.uid(), jsonb_build_object('source', 'cancel_matching'));

  RETURN 'cancelled';
END;
$$;

-- -----------------------------------------------------------------------------
-- 10. Pros may remove their own photo before it's sent, or while fixing a
--     reported problem (never once the customer is reviewing it / paid).
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Providers can delete photos while working or fixing" ON public.booking_photos;
CREATE POLICY "Providers can delete photos while working or fixing" ON public.booking_photos
  FOR DELETE
  USING (
    booking_id IN (
      SELECT b.id FROM public.bookings b
      WHERE b.provider_id = public.current_provider_id()
        AND b.booking_status IN ('provider_assigned', 'on_the_way', 'arrived', 'in_progress', 'mowing', 'disputed')
    )
  );

-- -----------------------------------------------------------------------------
-- Permissions
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.ml_booking_payment_ready(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_pro_excluded(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_find_standby_pro(UUID, UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_unassign_upcoming(UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_due_plan_visits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_due_plan_visits() TO service_role;

REVOKE ALL ON FUNCTION public.get_job_board() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_pro_choice(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_matching(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_job_board() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_pro_choice(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_matching(UUID) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

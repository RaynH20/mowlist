-- =============================================================================
-- 33_recurring_plans.sql
--
-- Weekly / every-2-weeks plans, and letting customers choose who mows.
--
--   • service_plans: one row per recurring customer. Every visit after the
--     first is created automatically 2 days ahead (hold-plan-visits edge
--     function calls create_due_plan_visits()).
--   • Pro preference per plan (and per visit):
--       keep        – send my regular pro; a fill-in when they can't make it
--       best_rated  – top-rated pros (4.8+) get first look, then anyone nearby
--       fastest     – whoever is nearby and free (old behaviour)
--   • customer_pro_prefs: "Try someone new next time" (skip_next) and
--     "Don't send this pro again" (blocked). A review of 3 stars or less adds
--     skip_next automatically.
--   • Pros can release a visit they can't make; it goes back to matching
--     without them.
--
-- Run in the Supabase SQL Editor with "Run without RLS". Safe to re-run.
-- Requires 31_matching_flow.sql and 32_equipment_matching.sql.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tables and columns
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_plans (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id           UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  address_id            UUID NOT NULL REFERENCES public.addresses(id),
  template_booking_id   UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  frequency             TEXT NOT NULL CHECK (frequency IN ('weekly', 'biweekly')),
  yard_size_category    TEXT NOT NULL,
  scheduled_time_window TEXT,
  recurring_addons      JSONB NOT NULL DEFAULT '[]'::jsonb,
  pro_preference        TEXT NOT NULL DEFAULT 'keep'
                        CHECK (pro_preference IN ('keep', 'best_rated', 'fastest')),
  preferred_provider_id UUID REFERENCES public.provider_profiles(id) ON DELETE SET NULL,
  next_visit_date       DATE NOT NULL,
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'cancelled')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cancelled_at          TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_service_plans_customer ON public.service_plans(customer_id);
CREATE INDEX IF NOT EXISTS idx_service_plans_due ON public.service_plans(next_visit_date) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.customer_pro_prefs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider_id UUID NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('skip_next', 'blocked')),
  source      TEXT NOT NULL DEFAULT 'customer',   -- 'customer' | 'low_rating'
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (customer_id, provider_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_customer_pro_prefs_customer ON public.customer_pro_prefs(customer_id);

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS plan_id                 UUID REFERENCES public.service_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pro_preference          TEXT NOT NULL DEFAULT 'fastest',
  ADD COLUMN IF NOT EXISTS top_rated_until         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS released_by_provider_id UUID;

DO $$ BEGIN
  ALTER TABLE public.bookings ADD CONSTRAINT bookings_pro_preference_check
    CHECK (pro_preference IN ('keep', 'best_rated', 'fastest'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_bookings_plan ON public.bookings(plan_id) WHERE plan_id IS NOT NULL;

-- RLS: customers read their own rows; all writes go through the functions below.
ALTER TABLE public.service_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_pro_prefs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers read own plans" ON public.service_plans;
CREATE POLICY "Customers read own plans" ON public.service_plans
  FOR SELECT USING (customer_id = auth.uid());

DROP POLICY IF EXISTS "Customers read own pro prefs" ON public.customer_pro_prefs;
CREATE POLICY "Customers read own pro prefs" ON public.customer_pro_prefs
  FOR SELECT USING (customer_id = auth.uid());

-- The plan / matching fields on a booking are MowList's to set, not the browser's.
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
    RETURN NEW;
  END IF;
  IF NEW.plan_id IS DISTINCT FROM OLD.plan_id
     OR NEW.pro_preference IS DISTINCT FROM OLD.pro_preference
     OR NEW.top_rated_until IS DISTINCT FROM OLD.top_rated_until
     OR NEW.released_by_provider_id IS DISTINCT FROM OLD.released_by_provider_id THEN
    RAISE EXCEPTION 'Plan and matching fields can only be changed by MowList';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_booking_plan_fields ON public.bookings;
CREATE TRIGGER trg_guard_booking_plan_fields
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_booking_plan_fields();

-- -----------------------------------------------------------------------------
-- 2. Helpers
-- -----------------------------------------------------------------------------

-- Top rated = at least one review and an average of 4.8 or more
-- (reviews the pro won a dispute over don't count).
CREATE OR REPLACE FUNCTION public.ml_pro_is_top_rated(p_provider_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT count(*) >= 1 AND avg(r.rating) >= 4.8
    FROM public.reviews r
    WHERE r.provider_id = p_provider_id
      AND COALESCE(r.dispute_status, '') <> 'upheld'
  ), false)
$$;

-- Should this pro be kept away from this customer's job?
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
$$;

-- Per-visit price for a plan: base mow price + recurring add-ons (edging,
-- bagging). Keep in step with src/lib/pricing.ts BASE_PRICES and addons.ts.
CREATE OR REPLACE FUNCTION public.ml_plan_visit_price(
  p_yard TEXT, p_frequency TEXT, p_addons JSONB
) RETURNS NUMERIC LANGUAGE sql IMMUTABLE
AS $$
  SELECT (
    CASE p_yard
      WHEN 'small'    THEN CASE p_frequency WHEN 'weekly' THEN 35 ELSE 42 END
      WHEN 'standard' THEN CASE p_frequency WHEN 'weekly' THEN 45 ELSE 52 END
      WHEN 'medium'   THEN CASE p_frequency WHEN 'weekly' THEN 45 ELSE 52 END
      WHEN 'large'    THEN CASE p_frequency WHEN 'weekly' THEN 60 ELSE 70 END
      ELSE NULL
    END
    + 10 * COALESCE((
        SELECT count(*) FROM jsonb_array_elements(COALESCE(p_addons, '[]'::jsonb)) e
        WHERE e ->> 'id' IN ('edging', 'bagging')
      ), 0)
  )::NUMERIC
$$;

-- -----------------------------------------------------------------------------
-- 3. Live offers: same as 32, plus
--      • blocked / skipped / released / no-show pros are never offered the job
--      • "Best rated" visits offer top-rated pros first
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
           to_jsonb(b.selected_addons) AS addons, b.pro_preference AS pref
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
-- 4. Job Board: same as 32, plus
--      • hidden from blocked / skipped / released / no-show pros
--      • a "Best rated" job is shown only to top-rated pros until
--        top_rated_until, then to everyone nearby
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
-- 5. One-tap claim: same as 32, plus the same blocked / best-rated rules.
--    Returns 'claimed' | 'already_claimed' | 'not_a_fit'.
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 6. Automatic bookkeeping
-- -----------------------------------------------------------------------------

-- 6a. When a pro is assigned to a customer's job, any "try someone new"
--     marks for other pros have done their job and are cleared.
--     When a plan visit is completed and the plan has no regular pro yet,
--     this pro becomes the regular.
CREATE OR REPLACE FUNCTION public.trg_plan_booking_bookkeeping()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.provider_id IS NOT NULL AND OLD.provider_id IS NULL THEN
    DELETE FROM public.customer_pro_prefs
     WHERE customer_id = NEW.customer_id
       AND kind = 'skip_next'
       AND provider_id <> NEW.provider_id;
  END IF;

  IF NEW.booking_status = 'completed' AND OLD.booking_status IS DISTINCT FROM 'completed'
     AND NEW.plan_id IS NOT NULL AND NEW.provider_id IS NOT NULL THEN
    UPDATE public.service_plans sp
       SET preferred_provider_id = NEW.provider_id, updated_at = NOW()
     WHERE sp.id = NEW.plan_id
       AND sp.customer_id = NEW.customer_id
       AND sp.preferred_provider_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.customer_pro_prefs c
         WHERE c.customer_id = NEW.customer_id AND c.provider_id = NEW.provider_id
       );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_plan_booking_bookkeeping ON public.bookings;
CREATE TRIGGER trg_plan_booking_bookkeeping
  AFTER UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_plan_booking_bookkeeping();

-- 6b. A review of 3 stars or less: skip that pro next time, and stop
--     treating them as the customer's regular pro.
CREATE OR REPLACE FUNCTION public.trg_low_rating_skip()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.rating <= 3 AND NEW.provider_id IS NOT NULL AND NEW.customer_id IS NOT NULL THEN
    INSERT INTO public.customer_pro_prefs (customer_id, provider_id, kind, source)
    VALUES (NEW.customer_id, NEW.provider_id, 'skip_next', 'low_rating')
    ON CONFLICT (customer_id, provider_id, kind) DO NOTHING;

    UPDATE public.service_plans
       SET preferred_provider_id = NULL, updated_at = NOW()
     WHERE customer_id = NEW.customer_id AND preferred_provider_id = NEW.provider_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_low_rating_skip ON public.reviews;
CREATE TRIGGER trg_low_rating_skip
  AFTER INSERT OR UPDATE OF rating ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.trg_low_rating_skip();

-- -----------------------------------------------------------------------------
-- 7. Customer functions (called from the app)
-- -----------------------------------------------------------------------------

-- 7a. Turn a just-booked weekly / every-2-weeks booking into a plan.
--     Also stamps the first visit with the chosen pro preference before it
--     goes to matching. Returns the plan id.
CREATE OR REPLACE FUNCTION public.create_service_plan(p_booking_id UUID, p_preference TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  b RECORD;
  v_plan UUID;
  v_step INTEGER;
BEGIN
  IF p_preference NOT IN ('keep', 'best_rated', 'fastest') THEN
    RAISE EXCEPTION 'Unknown pro preference';
  END IF;

  SELECT * INTO b FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;
  IF b.plan_id IS NOT NULL THEN
    RETURN b.plan_id;
  END IF;
  IF b.service_frequency NOT IN ('weekly', 'biweekly') THEN
    RAISE EXCEPTION 'Only weekly or every-2-weeks bookings can repeat';
  END IF;
  v_step := CASE b.service_frequency WHEN 'weekly' THEN 7 ELSE 14 END;

  INSERT INTO public.service_plans (
    customer_id, address_id, template_booking_id, frequency, yard_size_category,
    scheduled_time_window, recurring_addons, pro_preference, preferred_provider_id,
    next_visit_date
  ) VALUES (
    b.customer_id, b.address_id, b.id, b.service_frequency, b.yard_size_category::TEXT,
    b.scheduled_time_window::TEXT,
    COALESCE((
      SELECT jsonb_agg(e) FROM jsonb_array_elements(COALESCE(to_jsonb(b.selected_addons), '[]'::jsonb)) e
      WHERE e ->> 'id' IN ('edging', 'bagging')
    ), '[]'::jsonb),
    p_preference,
    b.provider_id,                     -- a favorite picked at booking
    COALESCE(b.scheduled_date, CURRENT_DATE) + v_step
  ) RETURNING id INTO v_plan;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings
     SET plan_id = v_plan,
         pro_preference = p_preference,
         top_rated_until = CASE WHEN p_preference = 'best_rated'
                                THEN NOW() + INTERVAL '6 hours' END,
         updated_at = NOW()
   WHERE id = p_booking_id;

  RETURN v_plan;
END;
$$;

-- 7b. Change who mows future visits.
CREATE OR REPLACE FUNCTION public.set_plan_preference(p_plan_id UUID, p_preference TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF p_preference NOT IN ('keep', 'best_rated', 'fastest') THEN
    RAISE EXCEPTION 'Unknown pro preference';
  END IF;
  UPDATE public.service_plans
     SET pro_preference = p_preference, updated_at = NOW()
   WHERE id = p_plan_id AND customer_id = auth.uid() AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan not found';
  END IF;
  RETURN p_preference;
END;
$$;

-- 7c. Stop the plan. Visits already created stay on the customer's list,
--     where each can be cancelled free (that also releases its card hold).
CREATE OR REPLACE FUNCTION public.cancel_service_plan(p_plan_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE public.service_plans
     SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
   WHERE id = p_plan_id AND customer_id = auth.uid() AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan not found';
  END IF;
  RETURN 'cancelled';
END;
$$;

-- 7d. After a visit: what to do about this pro.
--     p_action: 'keep' (make them my regular), 'skip_next' (try someone new
--     next time), 'block' (don't send them again), 'unblock'.
--     The customer must have had a job with this pro.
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

  ELSIF p_action = 'block' THEN
    INSERT INTO public.customer_pro_prefs (customer_id, provider_id, kind)
    VALUES (v_me, p_provider_id, 'blocked')
    ON CONFLICT (customer_id, provider_id, kind) DO NOTHING;
    DELETE FROM public.customer_pro_prefs
     WHERE customer_id = v_me AND provider_id = p_provider_id AND kind = 'skip_next';
    UPDATE public.service_plans
       SET preferred_provider_id = NULL, updated_at = NOW()
     WHERE customer_id = v_me AND preferred_provider_id = p_provider_id;

  ELSIF p_action = 'unblock' THEN
    DELETE FROM public.customer_pro_prefs WHERE customer_id = v_me AND provider_id = p_provider_id;

  ELSE
    RAISE EXCEPTION 'Unknown action';
  END IF;

  RETURN p_action;
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. Pro function: "Can't make this one" — release an upcoming job back to
--    matching. Only before heading out. The customer's card hold stays; the
--    job goes to other pros (never back to this one).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pro_release_visit(p_booking_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pro UUID;
  v_status TEXT;
BEGIN
  SELECT id INTO v_pro FROM public.provider_profiles WHERE user_id = auth.uid();
  IF v_pro IS NULL THEN
    RAISE EXCEPTION 'Only pros can release jobs';
  END IF;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings
     SET provider_id = NULL,
         released_by_provider_id = v_pro,
         booking_status = 'requested',
         updated_at = NOW()
   WHERE id = p_booking_id
     AND provider_id = v_pro
     AND booking_status IN ('provider_assigned', 'booked');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This job can no longer be released';
  END IF;

  INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
  VALUES (p_booking_id, 'requested', auth.uid(), jsonb_build_object('source', 'pro_release'));

  -- Back to matching (trigger turns this into matching_pending / searching_failed).
  UPDATE public.bookings SET booking_status = 'pushed_to_radar'
   WHERE id = p_booking_id
  RETURNING booking_status INTO v_status;

  RETURN v_status;
END;
$$;

-- -----------------------------------------------------------------------------
-- 9. Create the next visit for every plan that's due (2 days ahead).
--    Called by the hold-plan-visits edge function (service role).
--    Returns how many visits were created.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_due_plan_visits()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  p RECORD;
  t RECORD;
  v_step INTEGER;
  v_price NUMERIC;
  v_keep UUID;
  v_new UUID;
  v_count INTEGER := 0;
BEGIN
  PERFORM set_config('mowlist.system_update', 'on', true);

  FOR p IN
    SELECT * FROM public.service_plans
    WHERE status = 'active' AND next_visit_date <= CURRENT_DATE + 2
    FOR UPDATE SKIP LOCKED
  LOOP
    v_step := CASE p.frequency WHEN 'weekly' THEN 7 ELSE 14 END;

    -- If the plan fell behind (e.g. this job didn't run for a while), skip
    -- past dates rather than creating visits in the past.
    WHILE p.next_visit_date < CURRENT_DATE LOOP
      p.next_visit_date := p.next_visit_date + v_step;
    END LOOP;

    IF p.next_visit_date <= CURRENT_DATE + 2
       AND NOT EXISTS (
         SELECT 1 FROM public.bookings
         WHERE plan_id = p.id AND scheduled_date = p.next_visit_date
       ) THEN

      SELECT * INTO t FROM public.bookings WHERE id = p.template_booking_id;
      v_price := public.ml_plan_visit_price(p.yard_size_category, p.frequency, p.recurring_addons);

      IF v_price IS NOT NULL THEN
        -- Regular pro, unless they've been skipped / blocked or can't take payouts.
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
          v_keep, t.notes, p.recurring_addons,
          FLOOR(v_price * 0.5), COALESCE(t.surcharge_terms_accepted_at, p.created_at),
          t.gate_access, t.steep_slope, p.pro_preference,
          CASE WHEN p.pro_preference = 'best_rated' THEN NOW() + INTERVAL '6 hours' END
        ) RETURNING id INTO v_new;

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
-- 10. Permissions
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.ml_pro_is_top_rated(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_pro_excluded(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_find_standby_pro(UUID, UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_due_plan_visits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_due_plan_visits() TO service_role;

REVOKE ALL ON FUNCTION public.get_job_board() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_booking(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_service_plan(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_plan_preference(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_service_plan(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_pro_choice(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pro_release_visit(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_job_board() TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_booking(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_service_plan(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_plan_preference(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_service_plan(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_pro_choice(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pro_release_visit(UUID) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

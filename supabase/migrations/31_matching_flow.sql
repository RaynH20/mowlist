-- =============================================================================
-- 31_matching_flow.sql — "Post a job, pros grab it" (auto-match + job board)
-- =============================================================================
--
-- WHAT THIS DOES (plain English)
--   1. When a customer books, their job goes on the "radar". The closest pro
--      who is ON STANDBY (within 15 miles, online in the last 2 minutes, and
--      Stripe payouts set up) gets a 60-second offer.
--   2. If that pro declines or lets it time out, the next-closest standby pro
--      gets an offer. Up to 3 pros in total.
--   3. If nobody takes it (or nobody is on standby), the job is posted to the
--      Job Board, where any pro in the area can tap "Claim". Claims are
--      first-come-first-served — two pros can never both get the same job.
--
-- SAFE TO RUN MORE THAN ONCE. Everything uses IF NOT EXISTS / CREATE OR
-- REPLACE / DO $$ blocks. It also covers everything migrations 29 and 30 were
-- meant to do, so it works whether or not those were ever run (and it fixes
-- two bugs in them: 30 looked for bookings.lat/lng, which don't exist — the
-- coordinates live on addresses — and 29 left pending_offers with no
-- row-level security, i.e. readable/writable by anyone with the public key).
--
-- It does NOT need PostGIS — distance uses the haversine formula in plain SQL.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Standby columns on provider_profiles (same as migration 29)
-- -----------------------------------------------------------------------------
ALTER TABLE public.provider_profiles
  ADD COLUMN IF NOT EXISTS is_on_standby BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS standby_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS last_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS stripe_connect_charges_enabled BOOLEAN DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_provider_profiles_standby
  ON public.provider_profiles(is_on_standby) WHERE is_on_standby = true;

-- -----------------------------------------------------------------------------
-- 2. pending_offers (same as migration 29, plus two helper columns)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pending_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  provider_id UUID NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE,
  offered_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  response TEXT CHECK (response IN ('accepted', 'declined', 'expired')) DEFAULT NULL,
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.pending_offers
  ADD COLUMN IF NOT EXISTS distance_miles DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS attempt_number INTEGER;

CREATE INDEX IF NOT EXISTS idx_pending_offers_booking  ON public.pending_offers(booking_id);
CREATE INDEX IF NOT EXISTS idx_pending_offers_provider ON public.pending_offers(provider_id);
CREATE INDEX IF NOT EXISTS idx_pending_offers_status   ON public.pending_offers(response);

-- Only ONE open (unanswered) offer per booking at a time.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pending_offers_one_open_per_booking
  ON public.pending_offers(booking_id) WHERE response IS NULL;

-- Lock the table down. Pros can READ their own offers (needed for the live
-- pop-up). Nobody can insert/update/delete directly — that only happens
-- through the functions below.
ALTER TABLE public.pending_offers ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.pending_offers FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pending_offers FROM authenticated;
GRANT SELECT ON public.pending_offers TO authenticated;

DROP POLICY IF EXISTS "Providers can view own offers" ON public.pending_offers;
CREATE POLICY "Providers can view own offers" ON public.pending_offers
  FOR SELECT USING (
    provider_id IN (SELECT id FROM public.provider_profiles WHERE user_id = auth.uid())
  );

-- -----------------------------------------------------------------------------
-- 3. Booking status CHECK constraint — allow the new matching statuses.
--    Drops whatever booking_status check exists (schema.sql's original, or the
--    "25" fix) and re-adds one complete list. NOT VALID = existing rows are
--    not re-checked, so this can't fail on old data; new writes are enforced.
-- -----------------------------------------------------------------------------
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.bookings'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%booking_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.bookings DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_booking_status_check CHECK (booking_status IN (
    'requested', 'booked', 'provider_assigned', 'on_the_way', 'arrived',
    'in_progress', 'mowing', 'pending_review', 'completed', 'cancelled',
    'disputed', 'refunded',
    -- new for auto-match:
    'pushed_to_radar', 'matching_pending', 'searching_failed'
  )) NOT VALID;

DO $$
BEGIN
  ALTER TABLE public.bookings VALIDATE CONSTRAINT bookings_booking_status_check;
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Some old bookings have a status outside the list; constraint left NOT VALID (new rows are still checked).';
END $$;

-- -----------------------------------------------------------------------------
-- 4. Distance helper (miles, haversine — no PostGIS needed)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_distance_miles(
  lat1 DOUBLE PRECISION, lng1 DOUBLE PRECISION,
  lat2 DOUBLE PRECISION, lng2 DOUBLE PRECISION
) RETURNS DOUBLE PRECISION
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN lat1 IS NULL OR lng1 IS NULL OR lat2 IS NULL OR lng2 IS NULL THEN NULL
    ELSE 3958.7613 * 2 * asin(LEAST(1, sqrt(
      power(sin(radians(lat2 - lat1) / 2), 2)
      + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
    )))
  END
$$;

-- -----------------------------------------------------------------------------
-- 5. Find the next-closest eligible standby pro for a booking (internal)
--    Excludes any pro already offered THIS booking (declined/expired), pros
--    holding another open offer, and pros actively working a job right now.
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
    -- never re-offer the same booking to the same pro
    AND NOT EXISTS (
      SELECT 1 FROM public.pending_offers po
      WHERE po.booking_id = p_booking_id AND po.provider_id = pp.id
    )
    -- one live offer per pro at a time
    AND NOT EXISTS (
      SELECT 1 FROM public.pending_offers po
      WHERE po.provider_id = pp.id AND po.response IS NULL AND po.expires_at > NOW()
    )
    -- not in the middle of mowing another lawn
    AND NOT EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.provider_id = pp.id
        AND b.booking_status IN ('on_the_way', 'arrived', 'in_progress', 'mowing')
    )
  ORDER BY d.miles ASC
  LIMIT 1
$$;

-- -----------------------------------------------------------------------------
-- 6. Create the next offer for a booking (internal). Returns the status the
--    booking should move to: 'matching_pending' (offer sent) or
--    'searching_failed' (no one left → job board).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_dispatch_offer(
  p_booking_id UUID,
  p_address_id UUID,
  p_customer_id UUID
) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lat DOUBLE PRECISION;
  v_lng DOUBLE PRECISION;
  v_attempts INTEGER;
  v_pro RECORD;
BEGIN
  SELECT a.latitude::DOUBLE PRECISION, a.longitude::DOUBLE PRECISION
    INTO v_lat, v_lng
  FROM public.addresses a WHERE a.id = p_address_id;

  -- No coordinates (address couldn't be geocoded) → straight to job board.
  IF v_lat IS NULL OR v_lng IS NULL THEN
    RETURN 'searching_failed';
  END IF;

  SELECT count(*) INTO v_attempts FROM public.pending_offers WHERE booking_id = p_booking_id;
  IF v_attempts >= 3 THEN
    RETURN 'searching_failed';
  END IF;

  SELECT * INTO v_pro
  FROM public.ml_find_standby_pro(p_booking_id, p_customer_id, v_lat, v_lng, 15.0);

  IF v_pro.provider_id IS NULL THEN
    RETURN 'searching_failed';
  END IF;

  INSERT INTO public.pending_offers (booking_id, provider_id, expires_at, distance_miles, attempt_number)
  VALUES (p_booking_id, v_pro.provider_id, NOW() + INTERVAL '60 seconds', v_pro.distance_miles, v_attempts + 1);

  RETURN 'matching_pending';
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Trigger: whenever a booking is set to 'pushed_to_radar', run matching.
--    Replaces migration 30's trigger (same name), which read NEW.lat/NEW.lng —
--    columns bookings doesn't have.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_auto_match_standby()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.booking_status = 'pushed_to_radar' THEN
    IF NEW.provider_id IS NOT NULL THEN
      -- Already has a pro; nothing to match.
      NEW.booking_status := 'provider_assigned';
    ELSE
      NEW.booking_status := public.ml_dispatch_offer(NEW.id, NEW.address_id, NEW.customer_id);
    END IF;
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_bookings_auto_match_standby ON public.bookings;
CREATE TRIGGER tr_bookings_auto_match_standby
  BEFORE UPDATE OF booking_status ON public.bookings
  FOR EACH ROW
  WHEN (NEW.booking_status = 'pushed_to_radar')
  EXECUTE FUNCTION public.trigger_auto_match_standby();

-- A booking INSERTED directly as 'pushed_to_radar' can't get an offer in a
-- BEFORE INSERT trigger (the row doesn't exist yet for the foreign key), so we
-- re-touch it right after insert, which runs the UPDATE trigger above.
CREATE OR REPLACE FUNCTION public.trigger_auto_match_after_insert()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings SET booking_status = 'pushed_to_radar' WHERE id = NEW.id;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS tr_bookings_auto_match_on_insert ON public.bookings;
CREATE TRIGGER tr_bookings_auto_match_on_insert
  AFTER INSERT ON public.bookings
  FOR EACH ROW
  WHEN (NEW.booking_status = 'pushed_to_radar')
  EXECUTE FUNCTION public.trigger_auto_match_after_insert();

-- -----------------------------------------------------------------------------
-- 8. Customer-update guardrail (from 2026-08-18_customer_booking_update_rls)
--    Same rules as before, plus:
--      • our own server functions can bypass it (flag set inside them only;
--        it can't be set from the browser);
--      • customers may cancel while we're still searching for a pro.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_customer_booking_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  is_admin BOOLEAN;
BEGIN
  -- Trusted server-side matching functions (31_matching_flow.sql).
  IF current_setting('mowlist.system_update', true) = 'on' THEN
    RETURN NEW;
  END IF;

  -- Service role (edge functions, pg_cron, the Stripe webhook) has no
  -- auth.uid(). Those callers are trusted — let them through untouched.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Only police updates made BY the booking's own customer. Pro and admin
  -- updates are governed by their own policies.
  IF auth.uid() IS DISTINCT FROM OLD.customer_id THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin'
  ) INTO is_admin;

  IF is_admin THEN
    RETURN NEW;
  END IF;

  -- A customer may NEVER change money or assignment.
  IF NEW.estimated_price        IS DISTINCT FROM OLD.estimated_price
     OR NEW.final_price            IS DISTINCT FROM OLD.final_price
     OR NEW.platform_fee           IS DISTINCT FROM OLD.platform_fee
     OR NEW.provider_payout_amount IS DISTINCT FROM OLD.provider_payout_amount
     OR NEW.payment_status         IS DISTINCT FROM OLD.payment_status
     OR NEW.customer_id            IS DISTINCT FROM OLD.customer_id
     OR NEW.provider_id            IS DISTINCT FROM OLD.provider_id
  THEN
    RAISE EXCEPTION
      'Customers cannot modify pricing, payment status, or job assignment';
  END IF;

  -- A customer may only make these status transitions.
  IF NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    IF NOT (
         (OLD.booking_status = 'pending_review'
            AND NEW.booking_status IN ('completed', 'disputed'))
      OR (OLD.booking_status IN ('requested', 'booked', 'provider_assigned',
                                 'pushed_to_radar', 'matching_pending', 'searching_failed')
            AND NEW.booking_status = 'cancelled')
    ) THEN
      RAISE EXCEPTION
        'Customers cannot change booking status from % to %',
        OLD.booking_status, NEW.booking_status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- (trigger trg_enforce_customer_booking_update already points at this function)

-- -----------------------------------------------------------------------------
-- 9. Re-offer helper (internal): if a booking is still waiting on the radar
--    with no live offer, send the next offer (or fall back to job board).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_redispatch(p_booking_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status TEXT;
  v_provider UUID;
BEGIN
  -- Lock the booking so two re-offers can't race each other.
  SELECT booking_status, provider_id INTO v_status, v_provider
  FROM public.bookings WHERE id = p_booking_id FOR UPDATE;

  IF v_status IS DISTINCT FROM 'matching_pending' OR v_provider IS NOT NULL THEN
    RETURN v_status;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.pending_offers
    WHERE booking_id = p_booking_id AND response IS NULL AND expires_at > NOW()
  ) THEN
    RETURN v_status; -- someone is still looking at it
  END IF;

  -- Close any stale open offer so the "one open offer" index is free.
  UPDATE public.pending_offers
     SET response = 'expired', responded_at = NOW()
   WHERE booking_id = p_booking_id AND response IS NULL;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings SET booking_status = 'pushed_to_radar'
   WHERE id = p_booking_id
  RETURNING booking_status INTO v_status;  -- trigger turns this into matching_pending / searching_failed

  RETURN v_status;
END;
$$;

-- -----------------------------------------------------------------------------
-- 10. PUBLIC FUNCTIONS (called from the app)
-- -----------------------------------------------------------------------------

-- 10a. Customer: put my new booking on the radar.
CREATE OR REPLACE FUNCTION public.push_booking_to_radar(p_booking_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b RECORD;
  v_status TEXT;
BEGIN
  SELECT id, customer_id, provider_id, booking_status INTO b
  FROM public.bookings WHERE id = p_booking_id FOR UPDATE;

  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;

  -- Only fresh, unassigned requests go on the radar. Anything else: no-op.
  IF b.provider_id IS NOT NULL OR b.booking_status <> 'requested' THEN
    RETURN b.booking_status;
  END IF;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings SET booking_status = 'pushed_to_radar'
   WHERE id = p_booking_id
  RETURNING booking_status INTO v_status;

  INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
  VALUES (p_booking_id, v_status, auth.uid(), jsonb_build_object('source', 'push_booking_to_radar'));

  RETURN v_status;
END;
$$;

-- 10b. Customer: cancel while we're still searching.
CREATE OR REPLACE FUNCTION public.cancel_matching(p_booking_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b RECORD;
BEGIN
  SELECT id, customer_id, provider_id, booking_status INTO b
  FROM public.bookings WHERE id = p_booking_id FOR UPDATE;

  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;

  IF b.provider_id IS NOT NULL
     OR b.booking_status NOT IN ('requested', 'pushed_to_radar', 'matching_pending', 'searching_failed') THEN
    RETURN b.booking_status;
  END IF;

  UPDATE public.pending_offers
     SET response = 'expired', responded_at = NOW()
   WHERE booking_id = p_booking_id AND response IS NULL;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings SET booking_status = 'cancelled', updated_at = NOW() WHERE id = p_booking_id;

  INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
  VALUES (p_booking_id, 'cancelled', auth.uid(), jsonb_build_object('source', 'cancel_matching'));

  RETURN 'cancelled';
END;
$$;

-- 10c. Pro: accept or decline my live offer.
--      Returns 'accepted' | 'declined' | 'expired' | 'unavailable'.
CREATE OR REPLACE FUNCTION public.respond_to_offer(p_offer_id UUID, p_accept BOOLEAN)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pro UUID;
  o RECORD;
  v_claimed UUID;
BEGIN
  SELECT id INTO v_pro FROM public.provider_profiles WHERE user_id = auth.uid();
  IF v_pro IS NULL THEN
    RAISE EXCEPTION 'Only pros can respond to offers';
  END IF;

  SELECT * INTO o FROM public.pending_offers WHERE id = p_offer_id FOR UPDATE;
  IF o.id IS NULL OR o.provider_id <> v_pro THEN
    RAISE EXCEPTION 'Offer not found';
  END IF;

  IF o.response IS NOT NULL THEN
    RETURN o.response;
  END IF;

  IF NOT p_accept THEN
    UPDATE public.pending_offers SET response = 'declined', responded_at = NOW() WHERE id = o.id;
    PERFORM public.ml_redispatch(o.booking_id);
    RETURN 'declined';
  END IF;

  -- Small grace period for network lag on the 60-second timer.
  IF o.expires_at < NOW() - INTERVAL '5 seconds' THEN
    UPDATE public.pending_offers SET response = 'expired', responded_at = NOW() WHERE id = o.id;
    PERFORM public.ml_redispatch(o.booking_id);
    RETURN 'expired';
  END IF;

  -- Atomic assignment: only succeeds if nobody else has the booking.
  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings
     SET provider_id = v_pro, booking_status = 'provider_assigned', updated_at = NOW()
   WHERE id = o.booking_id
     AND provider_id IS NULL
     AND booking_status = 'matching_pending'
  RETURNING id INTO v_claimed;

  IF v_claimed IS NULL THEN
    UPDATE public.pending_offers SET response = 'expired', responded_at = NOW() WHERE id = o.id;
    RETURN 'unavailable';
  END IF;

  UPDATE public.pending_offers SET response = 'accepted', responded_at = NOW() WHERE id = o.id;

  INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
  VALUES (o.booking_id, 'provider_assigned', auth.uid(), jsonb_build_object('source', 'standby_offer', 'offer_id', o.id));

  RETURN 'accepted';
END;
$$;

-- 10d. Expire timed-out offers and move each booking on to the next pro.
--      Safe for anyone to call (it only does what the clock already decided);
--      the app calls it while a timer hits 0, and pg_cron calls it every minute.
CREATE OR REPLACE FUNCTION public.expire_stale_offers(p_booking_id UUID DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
  n INTEGER := 0;
BEGIN
  FOR r IN
    UPDATE public.pending_offers
       SET response = 'expired', responded_at = NOW()
     WHERE response IS NULL
       AND expires_at < NOW()
       AND (p_booking_id IS NULL OR booking_id = p_booking_id)
    RETURNING booking_id
  LOOP
    n := n + 1;
    PERFORM public.ml_redispatch(r.booking_id);
  END LOOP;

  -- Safety net: any booking stuck in matching_pending with no live offer.
  FOR r IN
    SELECT b.id FROM public.bookings b
    WHERE b.booking_status = 'matching_pending'
      AND b.provider_id IS NULL
      AND (p_booking_id IS NULL OR b.id = p_booking_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.pending_offers po
        WHERE po.booking_id = b.id AND po.response IS NULL AND po.expires_at > NOW()
      )
  LOOP
    PERFORM public.ml_redispatch(r.id);
  END LOOP;

  RETURN n;
END;
$$;

-- 10e. Pro: my current live offer, with the details the pop-up shows.
--      General area only (city/state/ZIP) — street address is revealed after accepting.
CREATE OR REPLACE FUNCTION public.get_my_active_offer()
RETURNS TABLE (
  offer_id UUID,
  booking_id UUID,
  expires_at TIMESTAMPTZ,
  seconds_left INTEGER,
  payout NUMERIC,
  distance_miles DOUBLE PRECISION,
  yard_size_category TEXT,
  service_type TEXT,
  service_frequency TEXT,
  scheduled_date DATE,
  scheduled_time_window TEXT,
  city TEXT,
  state TEXT,
  zip_code TEXT,
  selected_addons JSONB
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pro UUID;
BEGIN
  SELECT id INTO v_pro FROM public.provider_profiles WHERE user_id = auth.uid();
  IF v_pro IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    o.id,
    o.booking_id,
    o.expires_at,
    GREATEST(0, EXTRACT(EPOCH FROM (o.expires_at - NOW()))::INTEGER),
    COALESCE(b.provider_payout_amount, ROUND(b.estimated_price * 0.85, 2))::NUMERIC,
    o.distance_miles,
    b.yard_size_category::TEXT,
    b.service_type::TEXT,
    b.service_frequency::TEXT,
    b.scheduled_date,
    b.scheduled_time_window::TEXT,
    a.city::TEXT,
    a.state::TEXT,
    a.zip_code::TEXT,
    to_jsonb(b.selected_addons)
  FROM public.pending_offers o
  JOIN public.bookings b ON b.id = o.booking_id
  LEFT JOIN public.addresses a ON a.id = b.address_id
  WHERE o.provider_id = v_pro
    AND o.response IS NULL
    AND o.expires_at > NOW()
  ORDER BY o.offered_at DESC
  LIMIT 1;
END;
$$;

-- 10f. Pro: the Job Board — unassigned jobs in my area.
--      "My area" = within my service radius of my last known location, OR in
--      one of my active Service Area zones (ZIP or city+state). Pros who have
--      set neither see every open job (so new pros aren't staring at nothing).
CREATE OR REPLACE FUNCTION public.get_job_board()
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
  distance_miles DOUBLE PRECISION
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pp RECORD;
  v_has_areas BOOLEAN;
BEGIN
  SELECT p.id, p.last_lat, p.last_lng, COALESCE(p.service_radius_miles, 15) AS radius
    INTO pp
  FROM public.provider_profiles p WHERE p.user_id = auth.uid();

  IF pp.id IS NULL THEN
    RETURN;
  END IF;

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
    d.miles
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
    AND (
      -- within my radius of where I last was
      (d.miles IS NOT NULL AND d.miles <= pp.radius)
      -- or in one of my service-area zones
      OR EXISTS (
        SELECT 1 FROM public.service_areas sa
        WHERE sa.provider_id = pp.id AND sa.is_active = true
          AND (
            (sa.zip_code IS NOT NULL AND sa.zip_code <> '' AND sa.zip_code = a.zip_code)
            OR (lower(sa.city) = lower(a.city) AND lower(sa.state) = lower(a.state))
          )
      )
      -- or I haven't told MowList where I work yet
      OR (NOT v_has_areas AND (pp.last_lat IS NULL OR d.miles IS NULL))
    )
  ORDER BY d.miles ASC NULLS LAST, b.scheduled_date ASC NULLS LAST, b.created_at ASC;
END;
$$;

-- 10g. Pro: one-tap claim from the Job Board. Atomic — the UPDATE only
--      succeeds while provider_id is still empty, so no double claims.
--      Returns 'claimed' or 'already_claimed'.
CREATE OR REPLACE FUNCTION public.claim_booking(p_booking_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pro UUID;
  v_claimed UUID;
BEGIN
  SELECT id INTO v_pro FROM public.provider_profiles WHERE user_id = auth.uid();
  IF v_pro IS NULL THEN
    RAISE EXCEPTION 'Only pros can claim jobs';
  END IF;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings
     SET provider_id = v_pro, booking_status = 'provider_assigned', updated_at = NOW()
   WHERE id = p_booking_id
     AND provider_id IS NULL
     AND booking_status IN ('requested', 'searching_failed')
  RETURNING id INTO v_claimed;

  IF v_claimed IS NULL THEN
    RETURN 'already_claimed';
  END IF;

  INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
  VALUES (p_booking_id, 'provider_assigned', auth.uid(), jsonb_build_object('source', 'job_board_claim'));

  RETURN 'claimed';
END;
$$;

-- -----------------------------------------------------------------------------
-- 11. Permissions: app-facing functions → signed-in users only.
--     Internal helpers → nobody from the browser.
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.ml_find_standby_pro(UUID, UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_dispatch_offer(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_redispatch(UUID) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.push_booking_to_radar(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_matching(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.respond_to_offer(UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.expire_stale_offers(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_active_offer() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_job_board() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_booking(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.push_booking_to_radar(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_matching(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_to_offer(UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_offers(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_active_offer() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_job_board() TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_booking(UUID) TO authenticated;

-- Migration 29's match_standby_provider() (if it exists) could be called by
-- anyone with the public key and reveals which pros are near a point. The app
-- doesn't use it — lock it down.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'match_standby_provider'
  ) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.match_standby_provider(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 12. Live updates: let the pro's browser hear about new offers instantly.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'pending_offers'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.pending_offers;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 13. Every minute, expire timed-out offers and move on (only if pg_cron is
--     enabled — it is, for the 24h escrow job). The app also does this itself
--     when a timer runs out, so offers move on within seconds when someone's
--     looking; this is the backstop when nobody is.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'mowlist-expire-offers';
    PERFORM cron.schedule('mowlist-expire-offers', '* * * * *', 'SELECT public.expire_stale_offers();');
  ELSE
    RAISE NOTICE 'pg_cron not enabled — offers will still expire when the app is open, but enable pg_cron for a backstop.';
  END IF;
END $$;

COMMIT;

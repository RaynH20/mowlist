-- =============================================================================
-- 32_equipment_matching.sql — Equipment-aware matching
-- =============================================================================
--
-- RUN AFTER 31_matching_flow.sql. Safe to run more than once.
--
-- WHAT THIS DOES (plain English)
--   1. Pros can list their equipment (push mower, riding mower, trimmer, ...),
--      their widest mower deck, and whether they have a trailer.
--   2. Customers tell us if the lawn is behind a fence gate (and roughly how
--      wide the gate is) and whether there are steep slopes.
--   3. Matching only sends a job to pros whose equipment can actually do it:
--        • A riding / zero-turn mower can't get through a narrow gate, and
--          isn't safe on steep slopes — those jobs need a push or
--          walk-behind mower.
--        • Gate 36–48 in: a riding / zero-turn only counts if the pro's deck
--          is 46 in or less (and they told us their deck size).
--        • Large yards (10,000+ sq ft) need more than a push mower
--          (walk-behind, riding, or zero-turn).
--        • Hedge Trimming add-on needs a hedge trimmer; Edging needs an edger
--          or a string trimmer.
--   4. Pros who haven't filled in their equipment yet are NOT locked out —
--      they still get offers and see the Job Board, but pros whose equipment
--      is a confirmed fit get offered first.
--   5. Offers and the Job Board now include the gate / slope info so pros know
--      before they accept.
--
-- Does NOT edit migration 31; it replaces some of 31's functions with
-- equipment-aware versions (same names, same security checks).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. New columns
-- -----------------------------------------------------------------------------
ALTER TABLE public.provider_profiles
  ADD COLUMN IF NOT EXISTS equipment TEXT[],
  ADD COLUMN IF NOT EXISTS max_deck_inches INTEGER,
  ADD COLUMN IF NOT EXISTS has_trailer BOOLEAN;

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS gate_access TEXT,
  ADD COLUMN IF NOT EXISTS steep_slope BOOLEAN DEFAULT false;

-- Keep the values tidy. Added only if missing (re-runnable).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.provider_profiles'::regclass
                   AND conname = 'provider_profiles_equipment_check') THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT provider_profiles_equipment_check CHECK (
        equipment IS NULL OR equipment <@ ARRAY[
          'push_mower', 'walk_behind_mower', 'riding_mower', 'zero_turn_mower',
          'string_trimmer', 'edger', 'leaf_blower', 'hedge_trimmer'
        ]::TEXT[]
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.provider_profiles'::regclass
                   AND conname = 'provider_profiles_max_deck_inches_check') THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT provider_profiles_max_deck_inches_check CHECK (
        max_deck_inches IS NULL OR max_deck_inches BETWEEN 10 AND 120
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.bookings'::regclass
                   AND conname = 'bookings_gate_access_check') THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_gate_access_check CHECK (
        gate_access IS NULL OR gate_access IN ('none', 'under_36', '36_48', 'over_48', 'not_sure')
      );
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. The fit rules, in one place (internal helper)
--    Returns true when a pro's equipment can do the job.
--    A pro with NO equipment listed always "fits" (not locked out).
--    gate_access NULL (older bookings) is treated as "no gate".
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_equipment_fits(
  p_equipment TEXT[],
  p_max_deck  INTEGER,
  p_gate      TEXT,
  p_slope     BOOLEAN,
  p_yard      TEXT,
  p_addons    JSONB
) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_equipment IS NULL OR cardinality(p_equipment) = 0 THEN true
    ELSE (
      -- At least one mower they own can do this lawn:
      (
        -- push mower: any gate, any slope — but not a large yard
        ('push_mower' = ANY(p_equipment) AND COALESCE(p_yard, '') <> 'large')
        -- walk-behind / self-propelled: any gate, any slope, any size
        OR 'walk_behind_mower' = ANY(p_equipment)
        -- riding / zero-turn: no steep slopes, and must fit through the gate
        OR (
          p_equipment && ARRAY['riding_mower', 'zero_turn_mower']::TEXT[]
          AND NOT COALESCE(p_slope, false)
          AND (
            COALESCE(p_gate, 'none') IN ('none', 'over_48')
            OR (p_gate = '36_48' AND p_max_deck IS NOT NULL AND p_max_deck <= 46)
          )
        )
      )
      -- Add-ons need the right tool:
      AND (
        NOT COALESCE(p_addons @> '[{"id": "hedge_trimming"}]'::JSONB, false)
        OR 'hedge_trimmer' = ANY(p_equipment)
      )
      AND (
        NOT COALESCE(p_addons @> '[{"id": "edging"}]'::JSONB, false)
        OR p_equipment && ARRAY['edger', 'string_trimmer']::TEXT[]
      )
    )
  END
$$;

-- -----------------------------------------------------------------------------
-- 3. Live offers: next-closest standby pro whose equipment fits.
--    Same checks as 31, plus the equipment fit. Pros with equipment listed
--    (and a fit) are offered first; pros who haven't listed equipment come
--    after them, each group closest-first.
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
           to_jsonb(b.selected_addons) AS addons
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
    -- equipment can do this job (always true for pros with no equipment listed)
    AND public.ml_equipment_fits(pp.equipment, pp.max_deck_inches,
                                 bk.gate_access, bk.steep_slope, bk.yard, bk.addons)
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
  ORDER BY
    CASE WHEN pp.equipment IS NULL OR cardinality(pp.equipment) = 0 THEN 1 ELSE 0 END,
    d.miles ASC
  LIMIT 1
$$;

-- -----------------------------------------------------------------------------
-- 4. Pro: my live offer — now includes gate / slope info.
--    (Return columns changed, so the old version must be dropped first.)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_my_active_offer();

CREATE FUNCTION public.get_my_active_offer()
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
  selected_addons JSONB,
  gate_access TEXT,
  steep_slope BOOLEAN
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
    to_jsonb(b.selected_addons),
    b.gate_access::TEXT,
    COALESCE(b.steep_slope, false)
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

-- -----------------------------------------------------------------------------
-- 5. Pro: the Job Board — same area rules as 31, plus:
--      • jobs my listed equipment can't do are hidden (pros with no equipment
--        listed still see everything);
--      • includes gate / slope info.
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
BEGIN
  SELECT p.id, p.last_lat, p.last_lng, COALESCE(p.service_radius_miles, 15) AS radius,
         p.equipment, p.max_deck_inches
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

-- -----------------------------------------------------------------------------
-- 6. Pro: one-tap claim — same atomic claim as 31, but a pro whose listed
--    equipment can't do the job gets 'not_a_fit' (the Job Board already hides
--    these; this stops a direct call from getting around it).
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
  v_claimed UUID;
BEGIN
  SELECT id, equipment, max_deck_inches INTO v_pro, v_equipment, v_deck
  FROM public.provider_profiles WHERE user_id = auth.uid();
  IF v_pro IS NULL THEN
    RAISE EXCEPTION 'Only pros can claim jobs';
  END IF;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings b
     SET provider_id = v_pro, booking_status = 'provider_assigned', updated_at = NOW()
   WHERE b.id = p_booking_id
     AND b.provider_id IS NULL
     AND b.booking_status IN ('requested', 'searching_failed')
     AND public.ml_equipment_fits(v_equipment, v_deck, b.gate_access, b.steep_slope,
                                  b.yard_size_category::TEXT, to_jsonb(b.selected_addons))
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
-- 7. Permissions (same model as 31)
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.ml_equipment_fits(TEXT[], INTEGER, TEXT, BOOLEAN, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_find_standby_pro(UUID, UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.get_my_active_offer() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_job_board() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_booking(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_my_active_offer() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_job_board() TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_booking(UUID) TO authenticated;

COMMIT;

-- Tell the API layer (PostgREST) to pick up the new columns / function shapes
-- right away instead of waiting for its next automatic refresh.
NOTIFY pgrst, 'reload schema';

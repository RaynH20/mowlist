-- =============================================================================
-- 39_job_map.sql — Job map pins (approximate) + customer instruction photos
-- =============================================================================
--
-- RUN AFTER 38_entry_details.sql. Safe to run more than once.
-- Run it in Supabase → SQL Editor (paste the whole file, click Run).
--
-- WHAT THIS DOES (plain English)
--   1. The Job Board gets two new columns, approx_lat / approx_lng, so the
--      "Map" view on Find Jobs can drop a pin for each open job.
--      The pin is NOT the house. It is moved a random-looking 0.1–0.25 mile
--      away from the real address and rounded, so a pro who has not claimed
--      the job only sees the neighborhood. The move is the same every time
--      for the same house (the pin doesn't jump around on refresh, and weekly
--      visits can't be averaged to find the house) and it uses a secret number
--      stored in the database, so nobody can work backwards to the house
--      from the app's code.
--      EVERYTHING ELSE about the Job Board is exactly the same as in 38:
--      same checks (your area, equipment fit, card hold in place, blocked
--      pros, best-rated window), notes still hidden, same three yes/no flags.
--   2. A new PRIVATE photo folder ("booking-instructions") for the optional
--      photos a customer adds at booking step 4 (e.g. hidden sprinkler heads).
--      Who can see them: the customer who booked, the pro ASSIGNED to that
--      job (and to later visits of the same weekly / every-2-weeks plan),
--      and admins. Nobody else. Not public. Max 3 photos per booking, 5 MB each.
--
-- Does not touch prices, card holds, charges or payouts.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Secret used to scramble the map pins. Created once; never readable from
--    the app (no grants, RLS on with no policies).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ml_private_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
ALTER TABLE public.ml_private_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ml_private_settings FROM PUBLIC, anon, authenticated;

INSERT INTO public.ml_private_settings (key, value)
VALUES ('map_jitter_salt', md5(gen_random_uuid()::text || clock_timestamp()::text || random()::text))
ON CONFLICT (key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Approximate point: 0.10–0.25 mi from the real spot, in a direction
--    picked from (secret + the ADDRESS id), then rounded to 3 decimals.
--    Keyed on the address, not the booking, so every visit to the same house
--    gets the SAME pin — otherwise a pro could average many weekly-visit pins
--    to find the house. Returns NULL when the address has no coordinates.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_approx_point(p_key UUID, p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION)
RETURNS DOUBLE PRECISION[]
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_salt  TEXT;
  v_h     TEXT;
  v_angle DOUBLE PRECISION;
  v_miles DOUBLE PRECISION;
  v_lat   DOUBLE PRECISION;
  v_lng   DOUBLE PRECISION;
BEGIN
  IF p_lat IS NULL OR p_lng IS NULL OR p_key IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT value INTO v_salt FROM public.ml_private_settings WHERE key = 'map_jitter_salt';
  v_h := md5(COALESCE(v_salt, '') || ':' || p_key::text);
  -- two independent 32-bit numbers from the hash → 0..1
  v_angle := (('x' || substr(v_h, 1, 8))::bit(32)::bigint)::DOUBLE PRECISION / 4294967295.0 * 2 * pi();
  v_miles := 0.10 + 0.15 * (('x' || substr(v_h, 9, 8))::bit(32)::bigint)::DOUBLE PRECISION / 4294967295.0;
  v_lat := p_lat + (v_miles * sin(v_angle)) / 69.0;
  v_lng := p_lng + (v_miles * cos(v_angle)) / (69.172 * GREATEST(cos(radians(p_lat)), 0.01));
  RETURN ARRAY[round(v_lat::NUMERIC, 3)::DOUBLE PRECISION, round(v_lng::NUMERIC, 3)::DOUBLE PRECISION];
END;
$$;

REVOKE ALL ON FUNCTION public.ml_approx_point(UUID, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Pro: the Job Board — identical to 38, plus approx_lat / approx_lng.
--    (Return columns changed, so the old version must be dropped first.)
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
  steep_slope BOOLEAN,
  has_pets_in_yard BOOLEAN,
  has_locked_gate BOOLEAN,
  customer_says_overgrown BOOLEAN,
  approx_lat DOUBLE PRECISION,
  approx_lng DOUBLE PRECISION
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
    -- rounded to the nearest 0.5 mi so exact distance can't be used to find the house
    CASE WHEN d.miles IS NULL THEN NULL ELSE GREATEST(0.5, ROUND((d.miles * 2)::numeric) / 2)::DOUBLE PRECISION END,
    b.gate_access::TEXT,
    COALESCE(b.steep_slope, false),
    public.ml_entry_flag(b.entry_details, b.notes, 'pets_in_yard'),
    public.ml_entry_flag(b.entry_details, b.notes, 'locked_gate'),
    public.ml_entry_flag(b.entry_details, b.notes, 'overgrown'),
    ap.pt[1],   -- approximate only (see ml_approx_point); never the real spot
    ap.pt[2]
  FROM public.bookings b
  LEFT JOIN public.addresses a ON a.id = b.address_id
  CROSS JOIN LATERAL (
    SELECT public.ml_distance_miles(pp.last_lat, pp.last_lng,
                                    a.latitude::DOUBLE PRECISION, a.longitude::DOUBLE PRECISION) AS miles
  ) d
  CROSS JOIN LATERAL (
    SELECT public.ml_approx_point(COALESCE(b.address_id, b.id), a.latitude::DOUBLE PRECISION, a.longitude::DOUBLE PRECISION) AS pt
  ) ap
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

REVOKE ALL ON FUNCTION public.get_job_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_job_board() TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. Customer instruction photos — private bucket
--    Files live at  booking-instructions/<booking id>/<random>.jpg
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('booking-instructions', 'booking-instructions', false, 5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Text → UUID without erroring on junk folder names.
CREATE OR REPLACE FUNCTION public.ml_try_uuid(p TEXT)
RETURNS UUID
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN p::uuid END
$$;

-- Can the signed-in user READ the photos in this booking's folder?
--   customer of the booking, the pro assigned to it, the pro assigned to a
--   later visit of the same plan (this booking is the plan's first one), admin.
CREATE OR REPLACE FUNCTION public.ml_can_read_instruction_photos(p_folder TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_bid UUID := public.ml_try_uuid(p_folder);
BEGIN
  IF v_uid IS NULL OR v_bid IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = v_bid AND b.customer_id = v_uid)
      OR EXISTS (
        SELECT 1 FROM public.bookings b
        JOIN public.provider_profiles pp ON pp.id = b.provider_id
        WHERE b.id = v_bid AND pp.user_id = v_uid)
      OR EXISTS (
        SELECT 1 FROM public.service_plans sp
        JOIN public.bookings t ON t.id = sp.template_booking_id
        JOIN public.bookings v ON v.plan_id = sp.id AND v.customer_id = t.customer_id
        JOIN public.provider_profiles pp ON pp.id = v.provider_id
        WHERE sp.template_booking_id = v_bid AND pp.user_id = v_uid)
      OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role = 'admin');
END;
$$;

-- Can the signed-in user ADD a photo to this booking's folder?
--   only the customer who booked it, max 3 files, not after it's finished.
CREATE OR REPLACE FUNCTION public.ml_can_add_instruction_photo(p_folder TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_bid UUID := public.ml_try_uuid(p_folder);
BEGIN
  IF v_uid IS NULL OR v_bid IS NULL THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.id = v_bid AND b.customer_id = v_uid
      AND b.booking_status::TEXT NOT IN ('completed', 'cancelled')
  ) THEN
    RETURN false;
  END IF;
  RETURN (SELECT count(*) FROM storage.objects o
          WHERE o.bucket_id = 'booking-instructions'
            AND split_part(o.name, '/', 1) = p_folder) < 3;
END;
$$;

-- For a recurring visit: which booking's folder holds the plan's photos
-- (the plan's first booking). NULL if none / not allowed.
CREATE OR REPLACE FUNCTION public.get_instruction_photo_folder(p_booking_id UUID)
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tpl UUID;
BEGIN
  SELECT sp.template_booking_id INTO v_tpl
  FROM public.bookings b
  JOIN public.service_plans sp ON sp.id = b.plan_id
  JOIN public.bookings t ON t.id = sp.template_booking_id AND t.customer_id = b.customer_id
  WHERE b.id = p_booking_id;
  IF v_tpl IS NULL OR NOT public.ml_can_read_instruction_photos(v_tpl::text) THEN
    RETURN NULL;
  END IF;
  RETURN v_tpl;
END;
$$;

REVOKE ALL ON FUNCTION public.ml_try_uuid(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ml_can_read_instruction_photos(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ml_can_add_instruction_photo(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_instruction_photo_folder(UUID) FROM PUBLIC, anon;
-- (storage policies run as the signed-in user, so these must be callable by them)
GRANT EXECUTE ON FUNCTION public.ml_try_uuid(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ml_can_read_instruction_photos(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ml_can_add_instruction_photo(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_instruction_photo_folder(UUID) TO authenticated;

DROP POLICY IF EXISTS "Instruction photos: customer uploads" ON storage.objects;
CREATE POLICY "Instruction photos: customer uploads" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'booking-instructions'
    AND public.ml_can_add_instruction_photo(split_part(name, '/', 1))
  );

DROP POLICY IF EXISTS "Instruction photos: customer, assigned pro, admin read" ON storage.objects;
CREATE POLICY "Instruction photos: customer, assigned pro, admin read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'booking-instructions'
    AND public.ml_can_read_instruction_photos(split_part(name, '/', 1))
  );

DROP POLICY IF EXISTS "Instruction photos: customer deletes own" ON storage.objects;
CREATE POLICY "Instruction photos: customer deletes own" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'booking-instructions'
    AND EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = public.ml_try_uuid(split_part(name, '/', 1))
        AND b.customer_id = auth.uid()
    )
  );

COMMIT;

NOTIFY pgrst, 'reload schema';

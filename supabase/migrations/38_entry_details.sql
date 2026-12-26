-- =============================================================================
-- 38_entry_details.sql — Entry tags with follow-up answers
-- =============================================================================
--
-- RUN AFTER 37_auto_capture.sql. Safe to run more than once.
-- Run it in Supabase → SQL Editor (paste the whole file, click Run).
--
-- WHAT THIS DOES (plain English)
--   1. Bookings get a new "entry_details" box that holds what the customer
--      said at booking: how the pro gets through a locked gate (and the gate
--      code), where pets will be, whether the lawn is overgrown, and where
--      the water features / fragile beds / obstacles are.
--   2. Who can read it: the customer, the pro ASSIGNED to the job, and
--      admins — the same rule as the rest of the booking. (Bookings row
--      security already works this way; nothing about that changes here.)
--   3. The Job Board and the 60-second offer (shown BEFORE a pro accepts)
--      never return the gate code or any typed notes. They only get three
--      yes/no flags: pets in the yard, locked gate, customer says overgrown.
--      Everything else they return, and every check they do (your area,
--      equipment fit, card hold in place, blocked pros, best-rated window),
--      is exactly the same as in migrations 32 and 36.
--   4. Weekly / every-2-weeks visits copy the access answers (gate code,
--      pets, where-notes) from the first booking — but not "overgrown",
--      since that is about the first mow only.
--
-- Does not touch prices, card holds, charges or payouts.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. New column
-- -----------------------------------------------------------------------------
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS entry_details JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'bookings_entry_details_is_object'
      AND conrelid = 'public.bookings'::regclass
  ) THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_entry_details_is_object
      CHECK (jsonb_typeof(entry_details) = 'object' AND length(entry_details::text) <= 4000);
  END IF;
END
$$;

COMMENT ON COLUMN public.bookings.entry_details IS
  'Customer entry answers (locked_gate.access, gate_code, pets, overgrown, water/fragile/obstacles.where, call_first). '
  'Readable by the customer, the assigned pro and admins only. Never copied into notes.';

-- -----------------------------------------------------------------------------
-- 2. Safe yes/no flags for pros who have NOT claimed the job yet.
--    Reads entry_details first; falls back to the old "Tags: …" line in notes
--    for bookings made before this migration. Returns booleans only.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_entry_flag(p_details JSONB, p_notes TEXT, p_flag TEXT)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE p_flag
    WHEN 'pets_in_yard' THEN
      CASE WHEN COALESCE(p_details, '{}'::jsonb) ? 'pets'
           THEN COALESCE(p_details ->> 'pets', '') <> 'inside'
           ELSE COALESCE(p_notes, '') ~* '(^|\n)Tags:[^\n]*Pets on property' END
    WHEN 'locked_gate' THEN
      COALESCE(p_details, '{}'::jsonb) ? 'locked_gate'
      OR COALESCE(p_notes, '') ~* '(^|\n)Tags:[^\n]*Locked gate'
    WHEN 'overgrown' THEN
      COALESCE(p_details -> 'overgrown' = 'true'::jsonb, false)
      OR COALESCE(p_notes, '') ~* '(^|\n)Tags:[^\n]*Overgrown / tall grass'
    ELSE false
  END
$$;

REVOKE ALL ON FUNCTION public.ml_entry_flag(JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Pro: my live offer — same as 32, plus the three flags.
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
  steep_slope BOOLEAN,
  has_pets_in_yard BOOLEAN,
  has_locked_gate BOOLEAN,
  customer_says_overgrown BOOLEAN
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
    COALESCE(b.steep_slope, false),
    public.ml_entry_flag(b.entry_details, b.notes, 'pets_in_yard'),
    public.ml_entry_flag(b.entry_details, b.notes, 'locked_gate'),
    public.ml_entry_flag(b.entry_details, b.notes, 'overgrown')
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
-- 4. Pro: the Job Board — same as 36 (notes still hidden), plus the flags.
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
  customer_says_overgrown BOOLEAN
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
    COALESCE(b.steep_slope, false),
    public.ml_entry_flag(b.entry_details, b.notes, 'pets_in_yard'),
    public.ml_entry_flag(b.entry_details, b.notes, 'locked_gate'),
    public.ml_entry_flag(b.entry_details, b.notes, 'overgrown')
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
-- 5. Recurring visits: copy the access answers from the plan's first booking
--    (made by create_due_plan_visits). "overgrown" is left off on purpose.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.copy_plan_entry_details()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_tpl JSONB;
BEGIN
  IF NEW.plan_id IS NOT NULL
     AND COALESCE(NEW.entry_details, '{}'::jsonb) = '{}'::jsonb THEN
    SELECT b.entry_details INTO v_tpl
    FROM public.service_plans p
    JOIN public.bookings b ON b.id = p.template_booking_id
    WHERE p.id = NEW.plan_id
      AND b.customer_id = NEW.customer_id;
    IF v_tpl IS NOT NULL THEN
      NEW.entry_details := v_tpl - 'overgrown';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.copy_plan_entry_details() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_copy_plan_entry_details ON public.bookings;
CREATE TRIGGER trg_copy_plan_entry_details
  BEFORE INSERT ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.copy_plan_entry_details();

-- -----------------------------------------------------------------------------
-- 6. Permissions (same model as 32 / 36)
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_my_active_offer() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_job_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_active_offer() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_job_board() TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- MowList: trust features (2026-12-21)
--   1. Overgrown-lawn surcharge (disclosed at booking, pro flags with photo)
--   2. Founding-pro rate (10% instead of 15% until a date you set)
--   3. No-show recovery (missed jobs go back to other pros automatically)
-- Safe to run more than once. Run it in Supabase → SQL Editor.

-- ---------------------------------------------------------------------------
-- 1. New columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS overgrown_surcharge_max     NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS surcharge_amount            NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS surcharge_terms_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS overgrown_flagged_at        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS missed_by_provider_id       UUID,
  ADD COLUMN IF NOT EXISTS missed_at                   TIMESTAMPTZ;

ALTER TABLE public.provider_profiles
  ADD COLUMN IF NOT EXISTS founding_rate_until DATE,
  ADD COLUMN IF NOT EXISTS no_show_count       INTEGER NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- 2. Fee rate for a booking: 10% while the pro's founding rate is active,
--    otherwise 15%. Edge functions call this so there is one source of truth.
--    To make a pro a founding pro: Table Editor → provider_profiles →
--    set founding_rate_until (e.g. 2027-12-31).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.booking_fee_percent(p_booking_id UUID)
RETURNS NUMERIC
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT CASE
           WHEN pp.founding_rate_until IS NOT NULL
                AND pp.founding_rate_until >= CURRENT_DATE THEN 10
           ELSE 15
         END::NUMERIC
  FROM public.bookings b
  LEFT JOIN public.provider_profiles pp ON pp.id = b.provider_id
  WHERE b.id = p_booking_id
$$;

-- ---------------------------------------------------------------------------
-- 3. Guard the money columns.
--    - On a new booking, the surcharge cap can't exceed half the price and
--      no surcharge can be pre-applied.
--    - After that, only the pro_flag_overgrown() function (or the server)
--      may change the surcharge.
--    - Pros can't give themselves the founding rate or reset no-shows.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_booking_surcharge()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  is_server BOOLEAN := COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role';
  via_fn    BOOLEAN := COALESCE(current_setting('mowlist.allow_surcharge', true), '') = 'on';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT is_server THEN
      NEW.surcharge_amount := 0;
      NEW.overgrown_flagged_at := NULL;
      IF NEW.overgrown_surcharge_max < 0
         OR NEW.overgrown_surcharge_max > ROUND(COALESCE(NEW.estimated_price, 0) * 0.5, 2) THEN
        RAISE EXCEPTION 'Invalid overgrown surcharge cap';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF is_server OR via_fn THEN
    RETURN NEW;
  END IF;

  IF NEW.surcharge_amount        IS DISTINCT FROM OLD.surcharge_amount
     OR NEW.overgrown_surcharge_max IS DISTINCT FROM OLD.overgrown_surcharge_max
     OR NEW.overgrown_flagged_at  IS DISTINCT FROM OLD.overgrown_flagged_at
     OR NEW.surcharge_terms_accepted_at IS DISTINCT FROM OLD.surcharge_terms_accepted_at
     OR NEW.missed_by_provider_id IS DISTINCT FROM OLD.missed_by_provider_id
     OR NEW.missed_at             IS DISTINCT FROM OLD.missed_at
  THEN
    RAISE EXCEPTION 'Surcharge and no-show fields can only be changed by MowList';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_booking_surcharge ON public.bookings;
CREATE TRIGGER trg_guard_booking_surcharge
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_booking_surcharge();

CREATE OR REPLACE FUNCTION public.guard_provider_rate()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin') THEN
    RETURN NEW;
  END IF;
  IF NEW.founding_rate_until IS DISTINCT FROM OLD.founding_rate_until
     OR NEW.no_show_count    IS DISTINCT FROM OLD.no_show_count THEN
    RAISE EXCEPTION 'Only MowList can change the founding rate or no-show count';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_provider_rate ON public.provider_profiles;
CREATE TRIGGER trg_guard_provider_rate
  BEFORE UPDATE ON public.provider_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_provider_rate();

-- ---------------------------------------------------------------------------
-- 4. Pro flags (or un-flags) a lawn as overgrown.
--    Only the assigned pro, only on site, only with a "before" photo, and
--    only up to the cap the customer agreed to at booking.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pro_flag_overgrown(p_booking_id UUID, p_flag BOOLEAN)
RETURNS public.bookings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  b public.bookings;
BEGIN
  SELECT bk.* INTO b
  FROM public.bookings bk
  JOIN public.provider_profiles pp ON pp.id = bk.provider_id
  WHERE bk.id = p_booking_id AND pp.user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This job is not assigned to you';
  END IF;
  IF b.booking_status NOT IN ('arrived', 'in_progress') THEN
    RAISE EXCEPTION 'You can only flag a lawn as overgrown while you are on site';
  END IF;
  IF p_flag THEN
    IF COALESCE(b.overgrown_surcharge_max, 0) <= 0 THEN
      RAISE EXCEPTION 'This booking has no overgrown surcharge on file';
    END IF;
    IF b.before_photo_url IS NULL AND NOT EXISTS (
      SELECT 1 FROM public.booking_photos p
      WHERE p.booking_id = b.id AND p.photo_role = 'before'
    ) THEN
      RAISE EXCEPTION 'Take a before photo showing the grass height first';
    END IF;
  END IF;

  PERFORM set_config('mowlist.allow_surcharge', 'on', true);
  UPDATE public.bookings
     SET surcharge_amount     = CASE WHEN p_flag THEN b.overgrown_surcharge_max ELSE 0 END,
         overgrown_flagged_at = CASE WHEN p_flag THEN now() ELSE NULL END
   WHERE id = b.id
   RETURNING * INTO b;
  PERFORM set_config('mowlist.allow_surcharge', 'off', true);

  RETURN b;
END;
$$;

REVOKE ALL ON FUNCTION public.pro_flag_overgrown(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pro_flag_overgrown(UUID, BOOLEAN) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. No-show recovery. Any job still not started after its scheduled date
--    goes back to the open job list for today, the pro gets a no-show
--    strike, and the customer's card hold stays in place.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recover_no_show_bookings()
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  today_et DATE := (now() AT TIME ZONE 'America/New_York')::DATE;
  n INTEGER := 0;
BEGIN
  WITH missed AS (
    SELECT id, provider_id
    FROM public.bookings
    WHERE booking_status IN ('booked', 'provider_assigned', 'on_the_way')
      AND provider_id IS NOT NULL
      AND scheduled_date IS NOT NULL
      AND scheduled_date < today_et
    FOR UPDATE SKIP LOCKED
  ),
  strikes AS (
    UPDATE public.provider_profiles pp
       SET no_show_count = pp.no_show_count + c.cnt
      FROM (SELECT provider_id, COUNT(*) AS cnt FROM missed GROUP BY provider_id) c
     WHERE pp.id = c.provider_id
    RETURNING pp.id
  ),
  moved AS (
    UPDATE public.bookings b
       SET missed_by_provider_id = m.provider_id,
           missed_at             = now(),
           provider_id           = NULL,
           booking_status        = 'requested',
           scheduled_date        = today_et,
           scheduled_time_window = NULL
      FROM missed m
     WHERE b.id = m.id
    RETURNING b.id
  )
  SELECT COUNT(*) INTO n FROM moved;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.recover_no_show_bookings() FROM PUBLIC, anon, authenticated;

-- Run it every hour at :20. Needs pg_cron enabled (it already is for the
-- 24-hour auto-capture job).
DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'recover-no-shows';
  PERFORM cron.schedule('recover-no-shows', '20 * * * *',
                        'SELECT public.recover_no_show_bookings()');
END $$;

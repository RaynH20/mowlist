-- 57_unclaimed_and_strikes.sql  (2027-01-01)
--
-- A. Jobs no pro claims
--    * The evening before the visit (5 pm or later), if no pro has claimed a
--      paid job yet, the customer gets one "still looking" email
--      (unclaimed_warned_at). The hourly hold-plan-visits job sets it.
--    * Once the visit day is over with no pro, hold-plan-visits releases the
--      card hold and cancels that visit (no_pro_found_at). The customer is
--      emailed a link to pick a new day; MowList is emailed too. A weekly or
--      every-2-weeks plan keeps going: only that visit is dropped.
--    * Bookings that were never paid (abandoned checkouts) are quietly
--      cancelled once their day passes, with no email.
--
-- B. No-show strikes
--    * Each missed job is a strike (pro_strikes).
--    * 3 strikes within 90 days: the pro is PAUSED. They can't see or take
--      jobs, their upcoming jobs go back to other pros, and MowList is
--      emailed to decide:
--          SELECT public.ml_reinstate_pro('pro@email.com');  -- probation
--          SELECT public.ml_remove_pro('pro@email.com');     -- out
--    * Probation lasts 90 days with a clean slate. One miss on probation
--      and the pro is removed automatically.
--
-- Safe to run more than once. Run in Supabase -> SQL Editor.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Columns and the strike list
-- ---------------------------------------------------------------------------
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS unclaimed_warned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS no_pro_found_at     TIMESTAMPTZ;

ALTER TABLE public.provider_profiles
  ADD COLUMN IF NOT EXISTS paused_at        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pause_reason     TEXT,
  ADD COLUMN IF NOT EXISTS probation_until  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS strikes_reset_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.pro_strikes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id UUID NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE,
  booking_id  UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL DEFAULT 'no_show',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pro_strikes_provider ON public.pro_strikes(provider_id, created_at);
-- No policies: only MowList (edge functions, SQL Editor) can read or write it.
ALTER TABLE public.pro_strikes ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 2. Only MowList can set these fields
-- ---------------------------------------------------------------------------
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
     OR NEW.no_show_count    IS DISTINCT FROM OLD.no_show_count
     OR NEW.paused_at        IS DISTINCT FROM OLD.paused_at
     OR NEW.pause_reason     IS DISTINCT FROM OLD.pause_reason
     OR NEW.probation_until  IS DISTINCT FROM OLD.probation_until
     OR NEW.strikes_reset_at IS DISTINCT FROM OLD.strikes_reset_at THEN
    RAISE EXCEPTION 'Only MowList can change the founding rate, no-shows or account pause';
  END IF;
  -- A paused pro can't go on standby.
  IF NEW.paused_at IS NOT NULL AND NEW.is_on_standby IS TRUE THEN
    NEW.is_on_standby := false;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_unclaimed_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- A new day gets its own "still looking" email.
  IF TG_OP = 'UPDATE' AND NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date
     AND NEW.unclaimed_warned_at IS NOT DISTINCT FROM OLD.unclaimed_warned_at THEN
    NEW.unclaimed_warned_at := NULL;
  END IF;
  IF COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role'
     OR current_setting('mowlist.system_update', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.unclaimed_warned_at := NULL;
    NEW.no_pro_found_at := NULL;
    RETURN NEW;
  END IF;
  IF NEW.unclaimed_warned_at IS DISTINCT FROM OLD.unclaimed_warned_at
     OR NEW.no_pro_found_at IS DISTINCT FROM OLD.no_pro_found_at THEN
    RAISE EXCEPTION 'These fields can only be changed by MowList';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_unclaimed_fields ON public.bookings;
CREATE TRIGGER trg_guard_unclaimed_fields
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_unclaimed_fields();

-- ---------------------------------------------------------------------------
-- 3. Paused pros: off the job board, no offers, can't be given a job
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_pro_excluded(
  p_booking_id UUID, p_customer_id UUID, p_provider_id UUID
) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.customer_pro_prefs c
           WHERE c.customer_id = p_customer_id AND c.provider_id = p_provider_id
             AND c.kind = 'blocked'
         )
      OR EXISTS (
           SELECT 1 FROM public.customer_pro_prefs c
           JOIN public.bookings bk ON bk.id = p_booking_id
           WHERE c.customer_id = p_customer_id AND c.provider_id = p_provider_id
             AND c.kind = 'skip_next'
             AND NOW() < LEAST(
                   GREATEST(c.created_at, bk.created_at) + INTERVAL '24 hours',
                   CASE WHEN bk.scheduled_date IS NULL THEN 'infinity'::timestamptz
                        ELSE ((bk.scheduled_date::timestamp - INTERVAL '12 hours') AT TIME ZONE 'America/New_York') END
                 )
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
      -- A paused or removed pro (3 no-shows) can't see or take any job.
      OR EXISTS (
           SELECT 1 FROM public.provider_profiles pp
           WHERE pp.id = p_provider_id AND pp.paused_at IS NOT NULL
         )
$$;


REVOKE ALL ON FUNCTION public.ml_pro_excluded(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;

-- Catches every other way a job could land on a paused pro (a plan's
-- "keep my pro" visit, an old offer). New plan visits go to other pros.
CREATE OR REPLACE FUNCTION public.ml_block_paused_pro()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.provider_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.provider_id IS NOT DISTINCT FROM OLD.provider_id THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.provider_profiles pp
             WHERE pp.id = NEW.provider_id AND pp.paused_at IS NOT NULL) THEN
    IF TG_OP = 'INSERT' THEN
      NEW.provider_id := NULL;
      IF NEW.booking_status IN ('booked', 'provider_assigned') THEN
        NEW.booking_status := 'pushed_to_radar';
      END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'This pro account is paused, so it can’t take jobs right now.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_paused_pro ON public.bookings;
CREATE TRIGGER trg_block_paused_pro
  BEFORE INSERT OR UPDATE OF provider_id ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.ml_block_paused_pro();

-- ---------------------------------------------------------------------------
-- 4. Strikes, pause, probation, remove
-- ---------------------------------------------------------------------------
-- Strikes in the last 90 days (or since the pro was put on probation).
CREATE OR REPLACE FUNCTION public.ml_recent_strikes(p_provider_id UUID)
RETURNS INTEGER LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COUNT(*)::INTEGER
    FROM public.pro_strikes s
    JOIN public.provider_profiles pp ON pp.id = s.provider_id
   WHERE s.provider_id = p_provider_id
     AND s.created_at > GREATEST(now() - INTERVAL '90 days',
                                 COALESCE(pp.strikes_reset_at, '-infinity'::timestamptz))
$$;

-- Pause a pro and hand their upcoming jobs to other pros (customers are
-- emailed "your pro can't make this one, we're finding another").
CREATE OR REPLACE FUNCTION public.ml_pause_pro(p_provider_id UUID, p_reason TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r RECORD;
  n INTEGER := 0;
BEGIN
  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.provider_profiles
     SET paused_at = now(), pause_reason = p_reason, probation_until = NULL, is_on_standby = false
   WHERE id = p_provider_id;

  UPDATE public.pending_offers
     SET response = 'expired', responded_at = now()
   WHERE provider_id = p_provider_id AND response IS NULL;

  FOR r IN
    SELECT b.id FROM public.bookings b
     WHERE b.provider_id = p_provider_id
       AND b.booking_status IN ('booked', 'provider_assigned')
       AND (b.scheduled_date IS NULL OR b.scheduled_date >= public.ml_today())
     FOR UPDATE
  LOOP
    UPDATE public.bookings
       SET provider_id = NULL, booking_status = 'requested',
           released_by_provider_id = p_provider_id, updated_at = now()
     WHERE id = r.id;
    INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
    VALUES (r.id, 'requested', NULL, jsonb_build_object('source', 'pro_paused', 'provider_id', p_provider_id));
    UPDATE public.bookings SET booking_status = 'pushed_to_radar' WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- You decide after a pause: probation (90 days, clean slate) ...
CREATE OR REPLACE FUNCTION public.ml_reinstate_pro(p_email TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  SELECT pp.id INTO v_id
    FROM public.provider_profiles pp JOIN public.users u ON u.id = pp.user_id
   WHERE lower(u.email) = lower(trim(p_email));
  IF v_id IS NULL THEN RETURN 'No pro found with that email.'; END IF;
  UPDATE public.provider_profiles
     SET paused_at = NULL, pause_reason = NULL,
         probation_until = now() + INTERVAL '90 days', strikes_reset_at = now()
   WHERE id = v_id;
  RETURN 'Back on: on probation until ' || to_char(now() + INTERVAL '90 days', 'Mon DD, YYYY')
         || '. One more missed job and they are removed.';
END;
$$;

-- ... or out.
CREATE OR REPLACE FUNCTION public.ml_remove_pro(p_email TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id UUID;
  n INTEGER;
BEGIN
  SELECT pp.id INTO v_id
    FROM public.provider_profiles pp JOIN public.users u ON u.id = pp.user_id
   WHERE lower(u.email) = lower(trim(p_email));
  IF v_id IS NULL THEN RETURN 'No pro found with that email.'; END IF;
  n := public.ml_pause_pro(v_id, 'removed');
  RETURN 'Removed. ' || n || ' upcoming job(s) went back to other pros.';
END;
$$;

-- No-show recovery (from 2026-12-21), now with strikes.
CREATE OR REPLACE FUNCTION public.recover_no_show_bookings()
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  today_et DATE := (now() AT TIME ZONE 'America/New_York')::DATE;
  r RECORD;
  pp RECORD;
  n INTEGER := 0;
BEGIN
  FOR r IN
    SELECT id, provider_id
      FROM public.bookings
     WHERE booking_status IN ('booked', 'provider_assigned', 'on_the_way')
       AND provider_id IS NOT NULL
       AND scheduled_date IS NOT NULL
       AND scheduled_date < today_et
     ORDER BY scheduled_date
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.provider_profiles SET no_show_count = no_show_count + 1 WHERE id = r.provider_id;
    INSERT INTO public.pro_strikes (provider_id, booking_id) VALUES (r.provider_id, r.id);

    -- Decide before the job moves, so its email can tell the pro.
    SELECT * INTO pp FROM public.provider_profiles WHERE id = r.provider_id;
    IF pp.paused_at IS NULL THEN
      IF pp.probation_until IS NOT NULL AND pp.probation_until > now() THEN
        PERFORM public.ml_pause_pro(r.provider_id, 'probation_no_show');
      ELSIF public.ml_recent_strikes(r.provider_id) >= 3 THEN
        PERFORM public.ml_pause_pro(r.provider_id, 'no_shows');
      END IF;
    END IF;

    UPDATE public.bookings
       SET missed_by_provider_id = r.provider_id,
           missed_at             = now(),
           provider_id           = NULL,
           booking_status        = 'requested',
           scheduled_date        = today_et,
           scheduled_time_window = NULL
     WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.ml_recent_strikes(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_pause_pro(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_reinstate_pro(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_remove_pro(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recover_no_show_bookings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_block_paused_pro() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_unclaimed_fields() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ml_recent_strikes(UUID) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Check (optional): should list the 4 new pro columns.
-- SELECT column_name FROM information_schema.columns
--  WHERE table_name = 'provider_profiles'
--    AND column_name IN ('paused_at','pause_reason','probation_until','strikes_reset_at');

-- 46_skip_and_on_the_way.sql
-- 1) "Try someone new" (skip_next) now only skips a pro for a short time:
--    the skipped pro can't see the customer's job for its first 24 hours
--    (less if the job is soon), so another pro gets first pick. The skip
--    ends for good once another pro takes one of the customer's jobs (as
--    before) or once a job booked after the skip is completed.
--    Before this, with only one pro nearby, one tap hid every future job
--    from that pro. "Don't send this pro again" (blocked) is unchanged.
-- 2) "On my way" can't be tapped before the job's day (Wilkes-Barre time).
--    The app already hid the button; now the database enforces it too.
-- Safe to run more than once.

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
$$;
REVOKE ALL ON FUNCTION public.ml_pro_excluded(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;

-- A job booked after the skip got done: the skip has been used up.
CREATE OR REPLACE FUNCTION public.ml_clear_used_skips()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.booking_status = 'completed' AND OLD.booking_status IS DISTINCT FROM 'completed' THEN
    DELETE FROM public.customer_pro_prefs
     WHERE customer_id = NEW.customer_id
       AND kind = 'skip_next'
       AND created_at < NEW.created_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_zz_clear_used_skips ON public.bookings;
CREATE TRIGGER trg_zz_clear_used_skips
  AFTER UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.ml_clear_used_skips();

-- "On my way" only on (or after) the job's day.
CREATE OR REPLACE FUNCTION public.ml_on_the_way_day_rule()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.booking_status = 'on_the_way'
     AND NEW.booking_status IS DISTINCT FROM OLD.booking_status
     AND NEW.scheduled_date IS NOT NULL
     AND NEW.scheduled_date > (NOW() AT TIME ZONE 'America/New_York')::date THEN
    RAISE EXCEPTION 'This job is on %. You can tap "On my way" that day.', to_char(NEW.scheduled_date, 'FMDay, Mon FMDD');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_zz_on_the_way_day ON public.bookings;
CREATE TRIGGER trg_zz_on_the_way_day
  BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.ml_on_the_way_day_rule();

SELECT
  (SELECT count(*) FROM pg_trigger WHERE tgname IN ('trg_zz_clear_used_skips','trg_zz_on_the_way_day')) AS new_triggers,
  (SELECT count(*) FROM public.customer_pro_prefs WHERE kind = 'skip_next') AS active_skips,
  (SELECT count(*) FROM public.customer_pro_prefs WHERE kind = 'blocked') AS blocks;

-- 52_change_day.sql
-- Moving a mow to another day.
--
--   * Customer "Change day": done by the change-day edge function (it may
--     also need to move the card hold, which only an edge function can do).
--   * Pro "Ask to move" (rain, equipment, sick, other): pro_request_move()
--     below. The customer then accepts or declines in the change-day edge
--     function. Accept = the mow moves to that day with the same pro.
--     Decline = the date stays and the job goes back to other pros.
--   * Emails: send-job-email tells the other side about each step.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS move_request_status TEXT CHECK (move_request_status IN ('pending', 'accepted', 'declined', 'withdrawn')),
  ADD COLUMN IF NOT EXISTS move_request_date   DATE,
  ADD COLUMN IF NOT EXISTS move_request_time   TEXT,
  ADD COLUMN IF NOT EXISTS move_request_reason TEXT CHECK (move_request_reason IN ('rain', 'equipment', 'sick', 'other')),
  ADD COLUMN IF NOT EXISTS move_request_note   TEXT CHECK (move_request_note IS NULL OR char_length(move_request_note) <= 200),
  ADD COLUMN IF NOT EXISTS move_requested_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS date_changed_by     TEXT CHECK (date_changed_by IN ('customer', 'pro_request')),
  ADD COLUMN IF NOT EXISTS date_changed_at     TIMESTAMPTZ;

-- Pro asks to move a job they have, up to 7 days ahead.
CREATE OR REPLACE FUNCTION public.pro_request_move(
  p_booking_id UUID, p_date DATE, p_time TEXT, p_reason TEXT, p_note TEXT DEFAULT NULL)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_pro UUID;
  v_today DATE := (now() AT TIME ZONE 'America/New_York')::date;
  b RECORD;
BEGIN
  SELECT id INTO v_pro FROM public.provider_profiles WHERE user_id = auth.uid();
  IF v_pro IS NULL THEN RAISE EXCEPTION 'Only pros can ask to move a job.'; END IF;

  SELECT * INTO b FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR b.provider_id IS DISTINCT FROM v_pro THEN
    RAISE EXCEPTION 'This isn''t your job.';
  END IF;
  IF b.booking_status NOT IN ('booked', 'provider_assigned', 'on_the_way', 'arrived') THEN
    RAISE EXCEPTION 'This job can''t be moved now.';
  END IF;
  IF b.move_request_status = 'pending' THEN
    RAISE EXCEPTION 'You already asked to move this job. Wait for the customer, or withdraw it first.';
  END IF;
  IF p_reason NOT IN ('rain', 'equipment', 'sick', 'other') THEN
    RAISE EXCEPTION 'Pick a reason.';
  END IF;
  IF p_date IS NULL OR p_date < v_today OR p_date > v_today + 7 THEN
    RAISE EXCEPTION 'Pick a day in the next 7 days.';
  END IF;
  IF p_date = b.scheduled_date AND coalesce(p_time, '') = coalesce(b.scheduled_time_window, '') THEN
    RAISE EXCEPTION 'That''s the day it''s already booked for.';
  END IF;
  IF p_time IS NOT NULL AND p_time !~ '^(1[0-2]|[1-9]):00 (AM|PM)$' THEN
    RAISE EXCEPTION 'Pick a time.';
  END IF;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings SET
    move_request_status = 'pending',
    move_request_date = p_date,
    move_request_time = p_time,
    move_request_reason = p_reason,
    move_request_note = nullif(left(trim(coalesce(p_note, '')), 200), ''),
    move_requested_at = now(),
    updated_at = now()
  WHERE id = p_booking_id;

  INSERT INTO public.booking_status_events (booking_id, status, changed_by_user_id, metadata_json)
  VALUES (p_booking_id, b.booking_status, auth.uid(),
          jsonb_build_object('source', 'pro_request_move', 'date', p_date, 'time', p_time, 'reason', p_reason));
  RETURN 'pending';
END $$;

-- Pro takes the request back (before the customer answers).
CREATE OR REPLACE FUNCTION public.pro_withdraw_move(p_booking_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_pro UUID;
BEGIN
  SELECT id INTO v_pro FROM public.provider_profiles WHERE user_id = auth.uid();
  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings SET move_request_status = 'withdrawn', updated_at = now()
   WHERE id = p_booking_id AND provider_id = v_pro AND move_request_status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'There''s no request to withdraw.'; END IF;
  RETURN 'withdrawn';
END $$;

REVOKE ALL ON FUNCTION public.pro_request_move(UUID, DATE, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pro_request_move(UUID, DATE, TEXT, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.pro_withdraw_move(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pro_withdraw_move(UUID) TO authenticated;

-- A request still open when the job is done or cancelled is just closed.
CREATE OR REPLACE FUNCTION public.ml_close_stale_move()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.move_request_status = 'pending'
     AND NEW.booking_status IN ('mowing', 'in_progress', 'pending_review', 'completed', 'cancelled', 'refunded') THEN
    NEW.move_request_status := 'withdrawn';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_zz_close_stale_move ON public.bookings;
CREATE TRIGGER trg_zz_close_stale_move BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.ml_close_stale_move();

NOTIFY pgrst, 'reload schema';

-- Check it worked: expect  2 | 1
SELECT (SELECT count(*) FROM pg_proc WHERE proname IN ('pro_request_move', 'pro_withdraw_move')) AS functions,
       (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_zz_close_stale_move') AS trigger;

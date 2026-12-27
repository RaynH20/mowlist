-- 45_yard_size_check.sql
-- "Yard is bigger than booked": on site, after the Before photo, the pro can
-- say the yard is really Medium, Large, or over half an acre. The customer
-- then approves the right price (the resize-booking edge function swaps the
-- card hold for the new amount) or keeps the booking as is. While waiting,
-- the pro can wait or mow at the booked price. Safe to run more than once.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS size_flag_to text,
  ADD COLUMN IF NOT EXISTS size_flag_status text,
  ADD COLUMN IF NOT EXISTS size_flagged_at timestamptz,
  ADD COLUMN IF NOT EXISTS size_answered_at timestamptz,
  ADD COLUMN IF NOT EXISTS size_flag_old_size text,
  ADD COLUMN IF NOT EXISTS size_flag_old_price numeric(10,2);

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_size_flag_to_check;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_size_flag_to_check
  CHECK (size_flag_to IS NULL OR size_flag_to IN ('medium','large','over'));
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_size_flag_status_check;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_size_flag_status_check
  CHECK (size_flag_status IS NULL OR size_flag_status IN ('pending','accepted','declined','withdrawn','expired'));

-- Size order (standard is the old name for medium).
CREATE OR REPLACE FUNCTION public.ml_size_rank(p_size text)
RETURNS int LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_size WHEN 'small' THEN 1 WHEN 'standard' THEN 2 WHEN 'medium' THEN 2
                     WHEN 'large' THEN 3 WHEN 'over' THEN 4 ELSE 0 END;
$$;

-- Base mow price per visit (same table as src/lib/pricing.ts BASE_PRICES).
CREATE OR REPLACE FUNCTION public.ml_base_mow_price(p_size text, p_frequency text)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_size
    WHEN 'small'    THEN CASE p_frequency WHEN 'weekly' THEN 35 WHEN 'biweekly' THEN 42 ELSE 55 END
    WHEN 'standard' THEN CASE p_frequency WHEN 'weekly' THEN 45 WHEN 'biweekly' THEN 52 ELSE 65 END
    WHEN 'medium'   THEN CASE p_frequency WHEN 'weekly' THEN 45 WHEN 'biweekly' THEN 52 ELSE 65 END
    WHEN 'large'    THEN CASE p_frequency WHEN 'weekly' THEN 60 WHEN 'biweekly' THEN 70 ELSE 85 END
    ELSE NULL END::numeric;
$$;

-- Only the functions below (or MowList's server) may change the size-check
-- columns; a plain update from the app can't.
CREATE OR REPLACE FUNCTION public.ml_guard_size_flag()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- A job sent for review while the customer hadn't answered: the pro mowed
  -- at the booked price.
  IF NEW.size_flag_status = 'pending'
     AND NEW.booking_status IN ('pending_review','completed','cancelled')
     AND NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
    NEW.size_flag_status := 'expired';
    RETURN NEW;
  END IF;

  IF current_setting('mowlist.size_check', true) = 'on'
     OR auth.uid() IS NULL
     OR COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role'
     OR public.ml_is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.size_flag_to IS DISTINCT FROM OLD.size_flag_to
     OR NEW.size_flag_status IS DISTINCT FROM OLD.size_flag_status
     OR NEW.size_flagged_at IS DISTINCT FROM OLD.size_flagged_at
     OR NEW.size_answered_at IS DISTINCT FROM OLD.size_answered_at
     OR NEW.size_flag_old_size IS DISTINCT FROM OLD.size_flag_old_size
     OR NEW.size_flag_old_price IS DISTINCT FROM OLD.size_flag_old_price THEN
    RAISE EXCEPTION 'Use the yard size buttons to change this';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_zz_guard_size_flag ON public.bookings;
CREATE TRIGGER trg_zz_guard_size_flag
  BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.ml_guard_size_flag();

-- Pro: "Yard is bigger than booked". Needs the Before photo first.
CREATE OR REPLACE FUNCTION public.pro_flag_yard_size(p_booking_id uuid, p_size text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  b public.bookings%ROWTYPE;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR b.provider_id IS DISTINCT FROM public.ml_my_provider_id() THEN
    RAISE EXCEPTION 'This isn''t your job';
  END IF;
  IF b.booking_status NOT IN ('arrived','in_progress','mowing') THEN
    RAISE EXCEPTION 'You can only do this at the job, before you send it to the customer';
  END IF;
  IF b.size_flag_status IS NOT NULL THEN
    RAISE EXCEPTION 'You already reported the yard size for this job';
  END IF;
  IF p_size NOT IN ('medium','large','over') OR public.ml_size_rank(p_size) <= public.ml_size_rank(b.yard_size_category::text) THEN
    RAISE EXCEPTION 'Pick a size bigger than what was booked';
  END IF;
  IF b.before_photo_url IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.booking_photos ph WHERE ph.booking_id = b.id AND ph.photo_role = 'before'
  ) THEN
    RAISE EXCEPTION 'Take the Before photo first, so the customer can see the yard';
  END IF;

  PERFORM set_config('mowlist.size_check', 'on', true);
  UPDATE public.bookings
     SET size_flag_to = p_size, size_flag_status = 'pending', size_flagged_at = NOW(),
         size_answered_at = NULL, size_flag_old_size = b.yard_size_category::text,
         size_flag_old_price = b.estimated_price, updated_at = NOW()
   WHERE id = b.id;
  PERFORM set_config('mowlist.size_check', 'off', true);
  RETURN 'pending';
END;
$$;

-- Pro: stop waiting and mow at the booked price.
CREATE OR REPLACE FUNCTION public.pro_withdraw_size_flag(p_booking_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('mowlist.size_check', 'on', true);
  UPDATE public.bookings SET size_flag_status = 'withdrawn', updated_at = NOW()
   WHERE id = p_booking_id AND provider_id = public.ml_my_provider_id() AND size_flag_status = 'pending';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('mowlist.size_check', 'off', true);
  IF n = 0 THEN RAISE EXCEPTION 'Nothing to change'; END IF;
  RETURN 'withdrawn';
END;
$$;

-- Customer: keep the booking as booked.
CREATE OR REPLACE FUNCTION public.customer_decline_size_flag(p_booking_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('mowlist.size_check', 'on', true);
  UPDATE public.bookings SET size_flag_status = 'declined', size_answered_at = NOW(), updated_at = NOW()
   WHERE id = p_booking_id AND customer_id = auth.uid() AND size_flag_status = 'pending';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('mowlist.size_check', 'off', true);
  IF n = 0 THEN RAISE EXCEPTION 'Nothing to change'; END IF;
  RETURN 'declined';
END;
$$;

REVOKE ALL ON FUNCTION public.pro_flag_yard_size(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pro_withdraw_size_flag(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.customer_decline_size_flag(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pro_flag_yard_size(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pro_withdraw_size_flag(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.customer_decline_size_flag(uuid) TO authenticated;

SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_name = 'bookings' AND column_name LIKE 'size_flag%') AS size_columns,
  (SELECT count(*) FROM pg_proc WHERE proname IN ('pro_flag_yard_size','pro_withdraw_size_flag','customer_decline_size_flag','ml_base_mow_price','ml_size_rank')) AS functions,
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_zz_guard_size_flag') AS guard_trigger;

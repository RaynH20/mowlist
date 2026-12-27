-- MowList migration 42: gate codes only while the job is happening
--
-- Before: the gate code sat in bookings.entry_details, which the assigned pro
-- can read forever (even months after the job).
-- After:  gate codes live in their own table, booking_gate_codes.
--   • The customer can always read their own code.
--   • The assigned pro can read it only from the job's day (Wilkes-Barre
--     time) until they send the job for review: statuses booked /
--     provider_assigned / on_the_way / arrived / in_progress / mowing.
--     Before the day, after the job, or once it's cancelled: no code.
--   • Admins can read all.
-- Nothing else in entry_details changes (gate access type, pets, etc.).
--
-- The app keeps sending the code inside entry_details when a booking is made;
-- a trigger moves it into the new table before the row is saved, so the code
-- is never stored in bookings again. Recurring plan visits copy the code from
-- the plan's first booking.
--
-- Existing codes are moved once at the end. Safe to run more than once.

-- 1. The table
CREATE TABLE IF NOT EXISTS public.booking_gate_codes (
  booking_id UUID PRIMARY KEY,
  gate_code  TEXT NOT NULL CHECK (length(gate_code) BETWEEN 1 AND 40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The trigger writes the code before the new booking row exists, so the link
-- to bookings is checked at the end of the transaction.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_gate_codes_booking_fk') THEN
    ALTER TABLE public.booking_gate_codes
      ADD CONSTRAINT booking_gate_codes_booking_fk
      FOREIGN KEY (booking_id) REFERENCES public.bookings(id)
      ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;

ALTER TABLE public.booking_gate_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_gate_codes FROM anon, authenticated;
GRANT SELECT ON public.booking_gate_codes TO authenticated;

-- 2. Who may read a code
CREATE OR REPLACE FUNCTION public.ml_may_read_gate_code(p_booking_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.id = p_booking_id
      AND (
        b.customer_id = auth.uid()
        OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin')
        OR (
          b.provider_id IS NOT NULL
          AND b.provider_id = (SELECT pp.id FROM public.provider_profiles pp WHERE pp.user_id = auth.uid() LIMIT 1)
          AND b.booking_status IN ('booked', 'provider_assigned', 'on_the_way', 'arrived', 'in_progress', 'mowing')
          AND b.scheduled_date IS NOT NULL
          AND b.scheduled_date <= (now() AT TIME ZONE 'America/New_York')::date
        )
      )
  );
$$;

DROP POLICY IF EXISTS "Gate code: customer, pro on the job's day, admin" ON public.booking_gate_codes;
CREATE POLICY "Gate code: customer, pro on the job's day, admin" ON public.booking_gate_codes
  FOR SELECT TO authenticated
  USING (public.ml_may_read_gate_code(booking_id));

-- 3. Move a code out of entry_details whenever a booking is saved
CREATE OR REPLACE FUNCTION public.ml_move_gate_code()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_code TEXT;
BEGIN
  IF NEW.entry_details IS NOT NULL AND NEW.entry_details ? 'gate_code' THEN
    v_code := NULLIF(left(btrim(NEW.entry_details->>'gate_code'), 40), '');
    NEW.entry_details := NEW.entry_details - 'gate_code';
  END IF;

  -- A new recurring visit with no code of its own: use the plan's first booking's.
  IF v_code IS NULL AND TG_OP = 'INSERT' AND NEW.plan_id IS NOT NULL THEN
    SELECT g.gate_code INTO v_code
    FROM public.service_plans p
    JOIN public.bookings tb ON tb.id = p.template_booking_id
    JOIN public.booking_gate_codes g ON g.booking_id = tb.id
    WHERE p.id = NEW.plan_id AND tb.customer_id = NEW.customer_id;
  END IF;

  IF v_code IS NOT NULL THEN
    INSERT INTO public.booking_gate_codes (booking_id, gate_code)
    VALUES (NEW.id, v_code)
    ON CONFLICT (booking_id) DO UPDATE SET gate_code = EXCLUDED.gate_code, updated_at = now();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.ml_move_gate_code() FROM PUBLIC, anon, authenticated;

-- Named "zz" so it runs after the trigger that copies plan entry details.
DROP TRIGGER IF EXISTS trg_zz_move_gate_code ON public.bookings;
CREATE TRIGGER trg_zz_move_gate_code
  BEFORE INSERT OR UPDATE OF entry_details ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.ml_move_gate_code();

-- 4. Move the codes already saved. Other booking triggers (emails, timestamps,
--    matching) are paused for this one step so nothing is re-sent or re-dated;
--    if anything fails, the whole step is undone.
DO $$
BEGIN
  INSERT INTO public.booking_gate_codes (booking_id, gate_code)
  SELECT b.id, left(btrim(b.entry_details->>'gate_code'), 40)
  FROM public.bookings b
  WHERE b.entry_details ? 'gate_code'
    AND NULLIF(btrim(b.entry_details->>'gate_code'), '') IS NOT NULL
  ON CONFLICT (booking_id) DO NOTHING;

  ALTER TABLE public.bookings DISABLE TRIGGER USER;
  UPDATE public.bookings
  SET entry_details = entry_details - 'gate_code'
  WHERE entry_details ? 'gate_code';
  ALTER TABLE public.bookings ENABLE TRIGGER USER;
END $$;

-- 5. Show the result: codes moved, and codes still in bookings (should be 0).
SELECT
  (SELECT count(*) FROM public.booking_gate_codes) AS gate_codes_saved,
  (SELECT count(*) FROM public.bookings WHERE entry_details ? 'gate_code') AS codes_left_in_bookings;

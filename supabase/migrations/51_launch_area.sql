-- 51_launch_area.sql
-- MowList only takes bookings inside its launch area (Northeast PA for now).
--
-- 1. service_zip_prefixes: ZIP codes (or the start of them) where booking is
--    open. A booking whose address is outside them is refused by the
--    database, so no card is ever held for a mow no pro can reach.
--    To open a new area later:
--      INSERT INTO service_zip_prefixes (prefix, area) VALUES ('191', 'Philadelphia');
-- 2. area_waitlist: emails from people outside the area ("Tell me when you
--    launch"), customers and pros. Anyone can add themselves; only admins
--    can read the list (Table Editor in Supabase also shows it).

CREATE TABLE IF NOT EXISTS public.service_zip_prefixes (
  prefix     TEXT PRIMARY KEY CHECK (prefix ~ '^[0-9]{3,5}$'),
  area       TEXT NOT NULL,
  accepting  BOOLEAN NOT NULL DEFAULT true
);
INSERT INTO public.service_zip_prefixes (prefix, area) VALUES
  ('187',  'Wilkes-Barre, Kingston, Mountain Top'),
  ('185',  'Scranton'),
  ('1864', 'Pittston'),
  ('18201', 'Hazleton'),
  ('18202', 'Hazleton')
ON CONFLICT (prefix) DO NOTHING;

ALTER TABLE public.service_zip_prefixes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can read service area" ON public.service_zip_prefixes;
CREATE POLICY "Anyone can read service area" ON public.service_zip_prefixes
  FOR SELECT TO anon, authenticated USING (true);

CREATE OR REPLACE FUNCTION public.ml_zip_in_launch_area(p_zip TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.service_zip_prefixes s
    WHERE s.accepting AND left(regexp_replace(coalesce(p_zip, ''), '[^0-9]', '', 'g'), 5) LIKE s.prefix || '%'
  )
$$;

CREATE OR REPLACE FUNCTION public.ml_booking_in_launch_area()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_zip TEXT;
BEGIN
  IF NEW.address_id IS NULL THEN RETURN NEW; END IF;
  SELECT a.zip_code INTO v_zip FROM public.addresses a WHERE a.id = NEW.address_id;
  IF v_zip IS NOT NULL AND NOT public.ml_zip_in_launch_area(v_zip) THEN
    RAISE EXCEPTION 'MowList isn''t booking in ZIP code % yet.', v_zip
      USING ERRCODE = 'P0001', HINT = 'outside_launch_area';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_zz_booking_launch_area ON public.bookings;
CREATE TRIGGER trg_zz_booking_launch_area
  BEFORE INSERT ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.ml_booking_in_launch_area();

CREATE TABLE IF NOT EXISTS public.area_waitlist (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  email       TEXT NOT NULL CHECK (char_length(email) BETWEEN 5 AND 200 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  zip         TEXT NOT NULL CHECK (zip ~ '^[0-9]{5}$'),
  kind        TEXT NOT NULL DEFAULT 'customer' CHECK (kind IN ('customer', 'pro')),
  page        TEXT CHECK (page IS NULL OR char_length(page) <= 200)
);
CREATE UNIQUE INDEX IF NOT EXISTS area_waitlist_one_per_email ON public.area_waitlist (lower(email), zip, kind);

ALTER TABLE public.area_waitlist ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can join the waitlist" ON public.area_waitlist;
CREATE POLICY "Anyone can join the waitlist" ON public.area_waitlist
  FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "Admins read the waitlist" ON public.area_waitlist;
CREATE POLICY "Admins read the waitlist" ON public.area_waitlist
  FOR SELECT TO authenticated USING (public.ml_is_admin());

-- Check it worked: expect  t | f | 1 | 1
SELECT public.ml_zip_in_launch_area('18702') AS wilkes_barre_open,
       public.ml_zip_in_launch_area('78701') AS austin_open,
       (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_zz_booking_launch_area') AS area_trigger,
       (SELECT count(*) FROM pg_tables WHERE tablename = 'area_waitlist') AS waitlist_table;

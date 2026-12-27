-- 44_yard_areas_and_tips.sql
-- 1) Yard areas: the customer picks which parts of the yard to mow (front,
--    back, side). The pro takes a Before and an After photo of each area.
-- 2) Tips: customers can tip after approving a mow. 100% goes to the pro.
--    Rows are written only by the create-tip edge function (service role).
-- Safe to run more than once.

-- ============ 1. YARD AREAS ============

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS yard_areas text[];

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_yard_areas_check;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_yard_areas_check
  CHECK (yard_areas IS NULL OR (yard_areas <@ ARRAY['front','back','side']::text[] AND cardinality(yard_areas) BETWEEN 1 AND 3));

ALTER TABLE public.booking_photos
  ADD COLUMN IF NOT EXISTS area text;

ALTER TABLE public.booking_photos DROP CONSTRAINT IF EXISTS booking_photos_area_check;
ALTER TABLE public.booking_photos ADD CONSTRAINT booking_photos_area_check
  CHECK (area IS NULL OR area IN ('front','back','side'));

-- Rules:
--  * Pros can't change which areas were booked.
--  * New plan visits copy the areas from the plan's first booking.
--  * A job with more than one area can only be sent for review once every
--    area has an After photo (the main guard already requires one After).
CREATE OR REPLACE FUNCTION public.ml_yard_area_rules()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_area text;
  v_first text;
  v_is_pro boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.yard_areas IS NULL AND NEW.plan_id IS NOT NULL THEN
      SELECT tb.yard_areas INTO NEW.yard_areas
      FROM public.service_plans p
      JOIN public.bookings tb ON tb.id = p.template_booking_id
      WHERE p.id = NEW.plan_id AND tb.customer_id = NEW.customer_id;
    END IF;
    RETURN NEW;
  END IF;

  v_is_pro := OLD.provider_id IS NOT NULL
    AND OLD.provider_id = public.ml_my_provider_id()
    AND NOT public.ml_is_admin();

  IF v_is_pro AND NEW.yard_areas IS DISTINCT FROM OLD.yard_areas THEN
    RAISE EXCEPTION 'Pros can''t change which parts of the yard were booked';
  END IF;

  IF NEW.booking_status = 'pending_review'
     AND NEW.booking_status IS DISTINCT FROM OLD.booking_status
     AND cardinality(COALESCE(NEW.yard_areas, '{}')) > 1 THEN
    v_first := NEW.yard_areas[1];
    FOREACH v_area IN ARRAY NEW.yard_areas LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.booking_photos ph
        WHERE ph.booking_id = NEW.id AND ph.addon_id IS NULL AND ph.photo_role = 'after'
          AND (ph.area = v_area OR (v_area = v_first AND ph.area IS NULL))
      ) THEN
        RAISE EXCEPTION 'Take the After photo of the % yard first', v_area;
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_zz_yard_area_rules ON public.bookings;
CREATE TRIGGER trg_zz_yard_area_rules
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.ml_yard_area_rules();

-- ============ 2. TIPS ============

CREATE TABLE IF NOT EXISTS public.tips (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  booking_id         uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  customer_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider_id        uuid NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE,
  amount             numeric(10,2) NOT NULL CHECK (amount >= 1 AND amount <= 100),
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed')),
  payment_intent_id  text UNIQUE,
  transfer_id        text,
  paid_out_at        timestamptz,
  failure_reason     text
);

-- One successful tip per mow.
CREATE UNIQUE INDEX IF NOT EXISTS tips_one_per_booking ON public.tips (booking_id) WHERE status = 'succeeded';
CREATE INDEX IF NOT EXISTS tips_provider_idx ON public.tips (provider_id, created_at DESC);

ALTER TABLE public.tips ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers read own tips" ON public.tips;
CREATE POLICY "Customers read own tips" ON public.tips
  FOR SELECT TO authenticated USING (customer_id = auth.uid());

DROP POLICY IF EXISTS "Pros read their tips" ON public.tips;
CREATE POLICY "Pros read their tips" ON public.tips
  FOR SELECT TO authenticated USING (provider_id = public.ml_my_provider_id());

DROP POLICY IF EXISTS "Admins read tips" ON public.tips;
CREATE POLICY "Admins read tips" ON public.tips
  FOR SELECT TO authenticated USING (public.ml_is_admin());

-- No INSERT/UPDATE policies: only the create-tip function writes tips.

SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_name = 'bookings' AND column_name = 'yard_areas') AS bookings_yard_areas,
  (SELECT count(*) FROM information_schema.columns WHERE table_name = 'booking_photos' AND column_name = 'area') AS photos_area,
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_zz_yard_area_rules') AS area_trigger,
  (SELECT count(*) FROM pg_policies WHERE tablename = 'tips') AS tip_policies;

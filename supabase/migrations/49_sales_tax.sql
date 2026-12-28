-- 49_sales_tax.sql
-- Pennsylvania sales tax on lawn care (61 Pa. Code § 55.6): 6% on the whole
-- service charge (mow + add-ons + overgrown charge). Tips are not taxed.
--
-- How it works
--   * tax_settings has one row per state. MowList only works in PA for now.
--     Turn collection off/on with:  UPDATE tax_settings SET collecting = false WHERE state = 'PA';
--   * Every new booking gets the rate of its address's state, stamped by the
--     database (customers can't set or change it).
--   * The card hold and the final charge include the tax. The pro's payout
--     and MowList's fee are worked out on the price before tax, so the pro
--     gets exactly what they got before. MowList keeps the tax and pays it to PA.
--   * Bookings made before this have a rate of 0 and are charged as before.
--
-- Not handled yet: Allegheny County (+1%) and Philadelphia (+2%) local tax.
-- Needed only before MowList opens in Pittsburgh or Philadelphia.

CREATE TABLE IF NOT EXISTS public.tax_settings (
  state       TEXT PRIMARY KEY,
  rate        NUMERIC(6,4) NOT NULL CHECK (rate >= 0 AND rate < 0.2),
  collecting  BOOLEAN NOT NULL DEFAULT false,
  note        TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.tax_settings (state, rate, collecting, note)
VALUES ('PA', 0.06, true, 'PA sales tax on lawn care, 61 Pa. Code 55.6. Local add-ons (Allegheny, Philadelphia) not handled.')
ON CONFLICT (state) DO NOTHING;

ALTER TABLE public.tax_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can read tax rates" ON public.tax_settings;
CREATE POLICY "Anyone can read tax rates" ON public.tax_settings
  FOR SELECT TO anon, authenticated USING (true);
-- No insert/update/delete policies: only the dashboard (service role) changes it.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS sales_tax_rate   NUMERIC(6,4)  NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sales_tax_amount NUMERIC(10,2) NOT NULL DEFAULT 0;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS sales_tax NUMERIC(10,2) NOT NULL DEFAULT 0;

-- The rate for a state ('PA', 'pa', 'Pennsylvania'); 0 where MowList isn't collecting.
CREATE OR REPLACE FUNCTION public.ml_sales_tax_rate(p_state TEXT)
RETURNS NUMERIC
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT ts.rate FROM public.tax_settings ts
    WHERE ts.collecting
      AND ts.state = CASE
        WHEN upper(trim(coalesce(p_state, ''))) IN ('PA', 'PENNSYLVANIA') THEN 'PA'
        ELSE upper(trim(coalesce(p_state, '')))
      END
  ), 0)::NUMERIC
$$;

-- Stamp the rate on new bookings; keep customers from changing the tax columns.
CREATE OR REPLACE FUNCTION public.ml_booking_sales_tax()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_state TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT a.state INTO v_state FROM public.addresses a WHERE a.id = NEW.address_id;
    -- No address yet: MowList only serves PA today.
    NEW.sales_tax_rate := public.ml_sales_tax_rate(COALESCE(v_state, 'PA'));
    NEW.sales_tax_amount := 0;
  ELSIF auth.uid() IS NOT NULL THEN
    -- Signed-in users (customers, pros) can't touch the tax. Edge functions
    -- run as the service role (no auth.uid()) and record the tax at capture.
    NEW.sales_tax_rate := OLD.sales_tax_rate;
    NEW.sales_tax_amount := OLD.sales_tax_amount;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_zz_booking_sales_tax ON public.bookings;
CREATE TRIGGER trg_zz_booking_sales_tax
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.ml_booking_sales_tax();

-- Check it worked: expect  PA | 0.0600 | t   and   1
SELECT state, rate, collecting FROM public.tax_settings;
SELECT count(*) AS tax_trigger FROM pg_trigger WHERE tgname = 'trg_zz_booking_sales_tax';

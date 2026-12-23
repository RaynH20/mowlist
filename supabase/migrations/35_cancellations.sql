-- =============================================================================
-- 35_cancellations.sql
--
-- Who cancelled, when, and any trip fee — so the pro sees "Cancelled by
-- customer" (with the $15 trip fee when they were already on the way).
--
-- Run in the Supabase SQL Editor with "Run without RLS". Safe to re-run.
-- =============================================================================

BEGIN;

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS cancelled_by     TEXT,          -- 'customer' | 'system' | 'admin'
  ADD COLUMN IF NOT EXISTS cancelled_at     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancellation_fee NUMERIC(10,2) NOT NULL DEFAULT 0;

-- Any path that cancels (the app, the matching cancel, MowList) gets a time
-- stamp, and a customer-made cancel is marked as theirs.
CREATE OR REPLACE FUNCTION public.trg_stamp_cancellation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.booking_status = 'cancelled' AND OLD.booking_status IS DISTINCT FROM 'cancelled' THEN
    NEW.cancelled_at := COALESCE(NEW.cancelled_at, NOW());
    IF NEW.cancelled_by IS NULL THEN
      NEW.cancelled_by := CASE WHEN auth.uid() = NEW.customer_id THEN 'customer' ELSE 'system' END;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_cancellation ON public.bookings;
CREATE TRIGGER trg_stamp_cancellation
  BEFORE UPDATE OF booking_status ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_stamp_cancellation();

-- Customers can't write these themselves (only MowList's functions do).
CREATE OR REPLACE FUNCTION public.guard_cancellation_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role'
     OR current_setting('mowlist.system_update', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.cancellation_fee IS DISTINCT FROM OLD.cancellation_fee THEN
    RAISE EXCEPTION 'Cancellation fees can only be set by MowList';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_cancellation_fields ON public.bookings;
CREATE TRIGGER trg_guard_cancellation_fields
  BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_cancellation_fields();

COMMIT;

NOTIFY pgrst, 'reload schema';

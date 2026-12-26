-- =============================================================================
-- 37_auto_capture.sql
--
-- The 24-hour auto-release now really charges the card and pays the pro.
--
-- Before: the hourly job (auto-capture-pending-bookings) only marked jobs
-- "completed / captured" in the database. Stripe was never told, so the card
-- hold just expired and the pro was never paid. Only the customer's Approve
-- button charged.
--
-- Now: every hour the job finds jobs whose 24-hour window has passed (not
-- disputed, not already paid) and asks the capture-payment edge function to
-- charge them. capture-payment marks the job completed only after Stripe
-- succeeds. Each job is tried at most once an hour, and after 5 failed tries
-- it stops and flags the job (auto_capture_gave_up_at) and MowList gets an
-- email.
--
-- ONE-TIME SETUP (before or after running this file), in the SQL Editor:
--   select vault.create_secret('<your CRON_SECRET>', 'mowlist_cron_secret');
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/capture-payment',
--                              'mowlist_capture_url');
-- (Same CRON_SECRET the hold-plan-visits cron already sends.) Until both
-- exist, the job does nothing and changes nothing.
--
-- The existing cron command keeps working unchanged:
--   SELECT booking_id FROM auto_capture_pending_bookings();
--
-- Run in the Supabase SQL Editor with "Run without RLS". Safe to re-run.
-- Requires 36_flow_fixes.sql.
-- =============================================================================

BEGIN;

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS auto_capture_attempts      INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS auto_capture_attempted_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS auto_capture_last_error    TEXT,
  ADD COLUMN IF NOT EXISTS auto_capture_gave_up_at    TIMESTAMPTZ;

-- Customers and pros can't touch these (only MowList's functions).
CREATE OR REPLACE FUNCTION public.guard_auto_capture_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF current_setting('mowlist.system_update', true) = 'on'
     OR auth.uid() IS NULL
     OR COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF NEW.auto_capture_attempts IS DISTINCT FROM OLD.auto_capture_attempts
     OR NEW.auto_capture_attempted_at IS DISTINCT FROM OLD.auto_capture_attempted_at
     OR NEW.auto_capture_last_error IS DISTINCT FROM OLD.auto_capture_last_error
     OR NEW.auto_capture_gave_up_at IS DISTINCT FROM OLD.auto_capture_gave_up_at THEN
    RAISE EXCEPTION 'Only MowList can change auto-release fields';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_auto_capture_fields ON public.bookings;
CREATE TRIGGER trg_guard_auto_capture_fields
  BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_auto_capture_fields();

-- Same name and result columns as before, so the cron command doesn't change.
DROP FUNCTION IF EXISTS public.auto_capture_pending_bookings();

CREATE FUNCTION public.auto_capture_pending_bookings()
RETURNS TABLE (booking_id UUID, auto_capture_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_secret TEXT;
  v_url    TEXT;
  r        RECORD;
  c_max_attempts CONSTANT INTEGER := 5;
BEGIN
  BEGIN
    SELECT ds.decrypted_secret INTO v_secret FROM vault.decrypted_secrets ds WHERE ds.name = 'mowlist_cron_secret' LIMIT 1;
    SELECT ds.decrypted_secret INTO v_url    FROM vault.decrypted_secrets ds WHERE ds.name = 'mowlist_capture_url' LIMIT 1;
  EXCEPTION WHEN undefined_table OR invalid_schema_name OR insufficient_privilege THEN
    v_secret := NULL;
  END;
  IF COALESCE(v_secret, '') = '' OR COALESCE(v_url, '') = '' THEN
    RAISE WARNING 'auto_capture_pending_bookings: Vault secrets mowlist_cron_secret / mowlist_capture_url not set; nothing charged';
    RETURN;
  END IF;

  PERFORM set_config('mowlist.system_update', 'on', true);

  -- Give up (and flag for MowList) after too many failed tries.
  UPDATE public.bookings b
     SET auto_capture_gave_up_at = NOW()
   WHERE b.booking_status = 'pending_review'
     AND b.payment_status IS DISTINCT FROM 'captured'
     AND b.auto_capture_gave_up_at IS NULL
     AND b.auto_capture_attempts >= c_max_attempts;

  FOR r IN
    SELECT b.id, b.auto_capture_at
      FROM public.bookings b
     WHERE b.booking_status = 'pending_review'            -- never disputed / completed / cancelled
       AND b.payment_status IS DISTINCT FROM 'captured'
       AND b.auto_capture_at IS NOT NULL
       AND b.auto_capture_at <= NOW()
       AND b.auto_capture_gave_up_at IS NULL
       AND b.auto_capture_attempts < c_max_attempts
       AND (b.auto_capture_attempted_at IS NULL
            OR b.auto_capture_attempted_at < NOW() - INTERVAL '50 minutes')
     ORDER BY b.auto_capture_at
     LIMIT 100
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.bookings
       SET auto_capture_attempts = auto_capture_attempts + 1,
           auto_capture_attempted_at = NOW()
     WHERE id = r.id;

    -- capture-payment charges in Stripe, pays the pro, and only then marks
    -- the job completed. (pg_net sends this after the transaction commits.)
    PERFORM net.http_post(
      url := v_url,
      body := jsonb_build_object('booking_id', r.id, 'reason', 'auto_capture'),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
      timeout_milliseconds := 30000
    );

    booking_id := r.id;
    auto_capture_at := r.auto_capture_at;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.auto_capture_pending_bookings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_auto_capture_fields() FROM PUBLIC, anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- =============================================================================
-- 55_referrals_mowbucks.sql (first written as 36_referrals_mowbucks.sql; already run on live Dec 27, 2026)
--
-- Give $10, get $10 — and yard sign codes for pros.
--
--   • Every customer and every pro has a referral code.
--   • A new customer enters a code at booking → $10 off their first mow.
--   • When that first mow is approved and paid:
--       – a customer's code earns its owner $10 in MowBucks (credit), used
--         automatically on their next mow;
--       – a pro's code (yard sign) earns the pro a $10 bonus, paid to their
--         Stripe account.
--   • MowList pays every discount. The pro's payout is always worked out on
--     the full price. Where the discount is bigger than MowList's cut, the
--     difference is sent to the pro from MowList's balance (pending_transfers,
--     paid by the hourly hold-plan-visits job).
--   • Abuse rules: one referral per customer and per address; no own code;
--     only a customer's first mow; rewards only after it's approved and paid.
--
-- Run in the Supabase SQL Editor with "Run without RLS". Safe to re-run.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tables and columns
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referral_codes (
  code          TEXT PRIMARY KEY,                 -- upper case, e.g. JANE7K2Q / PRO-GOMOW
  owner_user_id UUID NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('customer', 'pro')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.referrals (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code              TEXT NOT NULL REFERENCES public.referral_codes(code),
  referrer_user_id  UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  referred_user_id  UUID NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  first_booking_id  UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  address_key       TEXT NOT NULL,                -- normalized street + zip
  discount_amount   NUMERIC(10,2) NOT NULL DEFAULT 10,
  reward_amount     NUMERIC(10,2) NOT NULL DEFAULT 10,
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'rewarded', 'void')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rewarded_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON public.referrals(referrer_user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_referrals_address ON public.referrals(address_key) WHERE status <> 'void';

-- MowBucks: a ledger. +10 earned, −X spent on a mow, +X back if that mow is cancelled.
CREATE TABLE IF NOT EXISTS public.mowbucks_ledger (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  amount      NUMERIC(10,2) NOT NULL,
  reason      TEXT NOT NULL CHECK (reason IN ('referral_reward', 'spent', 'returned', 'adjustment')),
  booking_id  UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  referral_id UUID REFERENCES public.referrals(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mowbucks_user ON public.mowbucks_ledger(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mowbucks_reward ON public.mowbucks_ledger(referral_id) WHERE reason = 'referral_reward';

-- Money MowList owes a pro outside a normal payout: a yard sign bonus, or the
-- part of a discounted mow that MowList's cut didn't cover.
CREATE TABLE IF NOT EXISTS public.pending_transfers (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id        UUID NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE,
  amount             NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  kind               TEXT NOT NULL CHECK (kind IN ('referral_bonus', 'discount_topup')),
  booking_id         UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  referral_id        UUID REFERENCES public.referrals(id) ON DELETE SET NULL,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  stripe_transfer_id TEXT,
  attempts           INTEGER NOT NULL DEFAULT 0,
  last_error         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at            TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pending_transfer_once
  ON public.pending_transfers(kind, COALESCE(referral_id, booking_id));

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_source TEXT,           -- 'referral' | 'mowbucks'
  ADD COLUMN IF NOT EXISTS referral_id     UUID REFERENCES public.referrals(id) ON DELETE SET NULL;

-- RLS: read your own; all writes go through the functions below.
ALTER TABLE public.referral_codes   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mowbucks_ledger  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pending_transfers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Own referral code" ON public.referral_codes;
CREATE POLICY "Own referral code" ON public.referral_codes FOR SELECT USING (owner_user_id = auth.uid());
DROP POLICY IF EXISTS "Own referrals" ON public.referrals;
CREATE POLICY "Own referrals" ON public.referrals FOR SELECT
  USING (referrer_user_id = auth.uid() OR referred_user_id = auth.uid());
DROP POLICY IF EXISTS "Own MowBucks" ON public.mowbucks_ledger;
CREATE POLICY "Own MowBucks" ON public.mowbucks_ledger FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Own pending transfers" ON public.pending_transfers;
CREATE POLICY "Own pending transfers" ON public.pending_transfers FOR SELECT
  USING (provider_id IN (SELECT id FROM public.provider_profiles WHERE user_id = auth.uid()));

-- Discount fields are MowList's to set.
CREATE OR REPLACE FUNCTION public.guard_booking_discount()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF current_setting('mowlist.system_update', true) = 'on'
     OR COALESCE(auth.jwt() ->> 'role', 'service_role') = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.discount_amount := 0; NEW.discount_source := NULL; NEW.referral_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
     OR NEW.discount_source IS DISTINCT FROM OLD.discount_source
     OR NEW.referral_id IS DISTINCT FROM OLD.referral_id THEN
    RAISE EXCEPTION 'Discounts can only be set by MowList';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_booking_discount ON public.bookings;
CREATE TRIGGER trg_guard_booking_discount
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_booking_discount();

-- -----------------------------------------------------------------------------
-- 2. Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ml_address_key(p_address_id UUID)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT regexp_replace(lower(COALESCE(street_1, '')), '[^a-z0-9]', '', 'g') || '|' || COALESCE(left(zip_code, 5), '')
  FROM public.addresses WHERE id = p_address_id
$$;

CREATE OR REPLACE FUNCTION public.ml_mowbucks_balance(p_user_id UUID)
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(SUM(amount), 0)::NUMERIC FROM public.mowbucks_ledger WHERE user_id = p_user_id
$$;

-- The most MowBucks a booking can use: all of the balance, leaving at least $1 to charge.
CREATE OR REPLACE FUNCTION public.ml_apply_mowbucks(p_booking_id UUID)
RETURNS NUMERIC LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  b RECORD;
  v_bal NUMERIC;
  v_use NUMERIC;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF b.id IS NULL OR b.discount_amount > 0 OR b.payment_intent_id IS NOT NULL
     OR b.booking_status IN ('cancelled', 'completed', 'refunded') THEN
    RETURN COALESCE(b.discount_amount, 0);
  END IF;
  v_bal := public.ml_mowbucks_balance(b.customer_id);
  v_use := LEAST(v_bal, GREATEST(b.estimated_price - 1, 0));
  IF v_use <= 0 THEN RETURN 0; END IF;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings SET discount_amount = v_use, discount_source = 'mowbucks', updated_at = NOW()
   WHERE id = p_booking_id;
  INSERT INTO public.mowbucks_ledger (user_id, amount, reason, booking_id)
  VALUES (b.customer_id, -v_use, 'spent', p_booking_id);
  RETURN v_use;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Customer and pro functions
-- -----------------------------------------------------------------------------

-- My code (made on first call). Customers: first name + 4 letters/digits.
-- Pros: PRO- + the start of their business name.
CREATE OR REPLACE FUNCTION public.my_referral_code()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_code TEXT;
  v_kind TEXT;
  v_base TEXT;
  v_try INTEGER := 0;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  SELECT code INTO v_code FROM public.referral_codes WHERE owner_user_id = v_me;
  IF v_code IS NOT NULL THEN RETURN v_code; END IF;

  IF EXISTS (SELECT 1 FROM public.provider_profiles WHERE user_id = v_me) THEN
    v_kind := 'pro';
    SELECT 'PRO-' || left(regexp_replace(upper(COALESCE(display_name, 'MOWLIST')), '[^A-Z0-9]', '', 'g'), 8)
      INTO v_base FROM public.provider_profiles WHERE user_id = v_me;
  ELSE
    v_kind := 'customer';
    SELECT left(regexp_replace(upper(COALESCE(first_name, 'MOW')), '[^A-Z]', '', 'g'), 8)
      INTO v_base FROM public.customer_profiles WHERE user_id = v_me;
    v_base := COALESCE(NULLIF(v_base, ''), 'MOW');
  END IF;

  LOOP
    v_try := v_try + 1;
    v_code := v_base || CASE WHEN v_kind = 'pro' AND v_try = 1 THEN ''
                             ELSE upper(substr(md5(random()::text), 1, 4)) END;
    BEGIN
      INSERT INTO public.referral_codes (code, owner_user_id, kind) VALUES (v_code, v_me, v_kind);
      RETURN v_code;
    EXCEPTION WHEN unique_violation THEN
      IF v_try > 8 THEN RAISE; END IF;
    END;
  END LOOP;
END;
$$;

-- Enter a code on a new customer's first booking (before checkout).
-- Returns the discount applied.
CREATE OR REPLACE FUNCTION public.apply_referral_code(p_booking_id UUID, p_code TEXT)
RETURNS NUMERIC LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
  b RECORD;
  c RECORD;
  v_key TEXT;
  v_ref UUID;
  v_disc NUMERIC;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF b.id IS NULL OR b.customer_id IS DISTINCT FROM v_me THEN RAISE EXCEPTION 'Booking not found'; END IF;
  IF b.payment_intent_id IS NOT NULL OR b.hold_scheduled THEN
    RAISE EXCEPTION 'Add your code before you add your card';
  END IF;
  IF b.discount_amount > 0 THEN
    IF b.discount_source = 'referral'
       AND upper(trim(p_code)) = (SELECT code FROM public.referrals WHERE id = b.referral_id) THEN
      RETURN b.discount_amount;   -- same code entered twice
    END IF;
    RAISE EXCEPTION 'This mow already has a discount.';
  END IF;

  SELECT * INTO c FROM public.referral_codes WHERE code = upper(trim(p_code));
  IF c.code IS NULL THEN RAISE EXCEPTION 'That code doesn''t exist. Check the spelling.'; END IF;
  IF c.owner_user_id = v_me THEN RAISE EXCEPTION 'You can''t use your own code. Share it with a friend instead.'; END IF;
  IF EXISTS (SELECT 1 FROM public.referrals WHERE referred_user_id = v_me) THEN
    RAISE EXCEPTION 'You''ve already used a referral code.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings
             WHERE customer_id = v_me AND id <> p_booking_id
               AND (payment_status IN ('authorized', 'captured') OR booking_status = 'completed')) THEN
    RAISE EXCEPTION 'Referral codes are for a first mow.';
  END IF;
  v_key := public.ml_address_key(b.address_id);
  IF EXISTS (SELECT 1 FROM public.referrals WHERE address_key = v_key AND status <> 'void') THEN
    RAISE EXCEPTION 'A referral code has already been used for this address.';
  END IF;

  v_disc := LEAST(10, GREATEST(b.estimated_price - 1, 0));
  INSERT INTO public.referrals (code, referrer_user_id, referred_user_id, first_booking_id, address_key, discount_amount)
  VALUES (c.code, c.owner_user_id, v_me, p_booking_id, v_key, v_disc)
  RETURNING id INTO v_ref;

  PERFORM set_config('mowlist.system_update', 'on', true);
  UPDATE public.bookings
     SET discount_amount = v_disc, discount_source = 'referral', referral_id = v_ref, updated_at = NOW()
   WHERE id = p_booking_id;
  RETURN v_disc;
END;
$$;

-- Use my MowBucks on this booking (checkout calls this before the card hold).
CREATE OR REPLACE FUNCTION public.apply_my_mowbucks(p_booking_id UUID)
RETURNS NUMERIC LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND customer_id = auth.uid()) THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;
  RETURN public.ml_apply_mowbucks(p_booking_id);
END;
$$;

-- My referral summary for the dashboard.
CREATE OR REPLACE FUNCTION public.my_referral_summary()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_me UUID := auth.uid();
BEGIN
  RETURN jsonb_build_object(
    'code', public.my_referral_code(),
    'mowbucks', public.ml_mowbucks_balance(v_me),
    'invited', (SELECT count(*) FROM public.referrals WHERE referrer_user_id = v_me AND status <> 'void'),
    'rewarded', (SELECT count(*) FROM public.referrals WHERE referrer_user_id = v_me AND status = 'rewarded'),
    'bonuses_paid', (SELECT COALESCE(SUM(amount), 0) FROM public.pending_transfers pt
                     JOIN public.provider_profiles pp ON pp.id = pt.provider_id
                     WHERE pp.user_id = v_me AND pt.kind = 'referral_bonus' AND pt.status = 'paid'),
    'bonuses_pending', (SELECT COALESCE(SUM(amount), 0) FROM public.pending_transfers pt
                        JOIN public.provider_profiles pp ON pp.id = pt.provider_id
                        WHERE pp.user_id = v_me AND pt.kind = 'referral_bonus' AND pt.status = 'pending')
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Rewards and refunds, automatically
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_referral_bookkeeping()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r RECORD;
  v_pro UUID;
BEGIN
  -- First mow approved and paid → reward whoever referred them.
  IF NEW.booking_status = 'completed' AND OLD.booking_status IS DISTINCT FROM 'completed'
     AND NEW.referral_id IS NOT NULL THEN
    SELECT rf.*, rc.kind INTO r
      FROM public.referrals rf JOIN public.referral_codes rc ON rc.code = rf.code
     WHERE rf.id = NEW.referral_id AND rf.status = 'pending';
    IF r.id IS NOT NULL THEN
      UPDATE public.referrals SET status = 'rewarded', rewarded_at = NOW() WHERE id = r.id;
      IF r.kind = 'pro' THEN
        SELECT id INTO v_pro FROM public.provider_profiles WHERE user_id = r.referrer_user_id;
        IF v_pro IS NOT NULL THEN
          INSERT INTO public.pending_transfers (provider_id, amount, kind, booking_id, referral_id)
          VALUES (v_pro, r.reward_amount, 'referral_bonus', NEW.id, r.id)
          ON CONFLICT DO NOTHING;
        END IF;
      ELSE
        INSERT INTO public.mowbucks_ledger (user_id, amount, reason, booking_id, referral_id)
        VALUES (r.referrer_user_id, r.reward_amount, 'referral_reward', NEW.id, r.id)
        ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END IF;

  -- Cancelled → give back MowBucks spent on it, and free up the referral so
  -- the code can be used on the next first mow. (A late-cancel trip fee is a
  -- flat $15 and never uses the discount.)
  IF NEW.booking_status = 'cancelled' AND OLD.booking_status IS DISTINCT FROM 'cancelled' THEN
    IF NEW.discount_source = 'mowbucks' AND NEW.discount_amount > 0
       AND NOT EXISTS (SELECT 1 FROM public.mowbucks_ledger WHERE booking_id = NEW.id AND reason = 'returned') THEN
      INSERT INTO public.mowbucks_ledger (user_id, amount, reason, booking_id)
      VALUES (NEW.customer_id, NEW.discount_amount, 'returned', NEW.id);
    END IF;
    IF NEW.referral_id IS NOT NULL THEN
      DELETE FROM public.referrals WHERE id = NEW.referral_id AND status = 'pending';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_referral_bookkeeping ON public.bookings;
CREATE TRIGGER trg_referral_bookkeeping
  AFTER UPDATE OF booking_status ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_referral_bookkeeping();

-- Plan visits use MowBucks automatically when they're created.
CREATE OR REPLACE FUNCTION public.trg_plan_visit_mowbucks()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.plan_id IS NOT NULL AND NEW.payment_intent_id IS NULL
     AND public.ml_mowbucks_balance(NEW.customer_id) > 0 THEN
    PERFORM public.ml_apply_mowbucks(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_plan_visit_mowbucks ON public.bookings;
CREATE TRIGGER trg_plan_visit_mowbucks
  AFTER INSERT ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.trg_plan_visit_mowbucks();

-- -----------------------------------------------------------------------------
-- 5. Permissions
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.ml_address_key(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_mowbucks_balance(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ml_apply_mowbucks(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_referral_code() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.apply_referral_code(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.apply_my_mowbucks(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_referral_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_referral_code() TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_referral_code(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_my_mowbucks(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_referral_summary() TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

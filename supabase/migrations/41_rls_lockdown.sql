-- MowList migration 41: lock down public read access (Ticket 1, Task B)
--
-- What was wrong (from the live policy list, 2026-12-26):
--   Four SELECT policies on users, customer_profiles, addresses and bookings
--   let anyone, signed in or NOT, read every customer who has a job that no
--   pro has claimed yet ("... OR provider_id IS NULL"). That exposed names,
--   emails, phones, street addresses and gate notes to the public key.
--   provider_profiles had no policies for its own rows, which means row
--   protection is off there: anyone could read (and, with the default
--   grants, change) any pro's row.
--
-- What this does:
--   • Pros see a customer's details only for jobs assigned to THEM.
--     (Unclaimed jobs are shown through get_job_board / get_my_active_offer,
--     which already hide notes, gate codes and the exact address.)
--   • Admins can read these tables.
--   • provider_profiles gets row protection: a pro reads and edits their
--     own row; customers see pros they have booked or saved; admins see all;
--     visitors who are not signed in see only public directory columns.
--   • reviews: visitors who are not signed in no longer see which customer
--     wrote a review.
--
-- Changes no data. Safe to run more than once.

-- ── Helper checks (SECURITY DEFINER so policies never loop into each other) ──

CREATE OR REPLACE FUNCTION public.ml_is_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin');
$$;

CREATE OR REPLACE FUNCTION public.ml_my_provider_id()
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT pp.id FROM public.provider_profiles pp WHERE pp.user_id = auth.uid() LIMIT 1;
$$;

-- Is this customer on a job assigned to me (the signed-in pro)?
CREATE OR REPLACE FUNCTION public.ml_pro_serves_customer(p_customer_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.bookings b
    JOIN public.provider_profiles pp ON pp.id = b.provider_id
    WHERE pp.user_id = auth.uid() AND b.customer_id = p_customer_id
  );
$$;

-- Is this address on a job assigned to me (the signed-in pro)?
CREATE OR REPLACE FUNCTION public.ml_pro_serves_address(p_address_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.bookings b
    JOIN public.provider_profiles pp ON pp.id = b.provider_id
    WHERE pp.user_id = auth.uid() AND b.address_id = p_address_id
  );
$$;

-- Has the signed-in customer booked or saved this pro?
CREATE OR REPLACE FUNCTION public.ml_customer_knows_pro(p_provider_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.bookings b WHERE b.customer_id = auth.uid() AND b.provider_id = p_provider_id)
    OR EXISTS (SELECT 1 FROM public.favorites f WHERE f.customer_id = auth.uid() AND f.provider_id = p_provider_id)
  );
$$;

-- ── users ──
DROP POLICY IF EXISTS "Pros can view customer users" ON public.users;
DROP POLICY IF EXISTS "Pros can view their customers" ON public.users;
CREATE POLICY "Pros can view their customers" ON public.users
  FOR SELECT TO authenticated
  USING (public.ml_pro_serves_customer(id));
DROP POLICY IF EXISTS "Admins can view all users" ON public.users;
CREATE POLICY "Admins can view all users" ON public.users
  FOR SELECT TO authenticated
  USING (public.ml_is_admin());

-- ── customer_profiles ──
DROP POLICY IF EXISTS "Pros can view customer profiles" ON public.customer_profiles;
DROP POLICY IF EXISTS "Pros can view their customers" ON public.customer_profiles;
CREATE POLICY "Pros can view their customers" ON public.customer_profiles
  FOR SELECT TO authenticated
  USING (public.ml_pro_serves_customer(user_id));
-- (admin_view_customers and customer_view_own stay as they are)

-- ── addresses ──
DROP POLICY IF EXISTS "Pros can view booking addresses" ON public.addresses;
DROP POLICY IF EXISTS "Pros can view their job addresses" ON public.addresses;
CREATE POLICY "Pros can view their job addresses" ON public.addresses
  FOR SELECT TO authenticated
  USING (public.ml_pro_serves_address(id));
DROP POLICY IF EXISTS "Admins can view all addresses" ON public.addresses;
CREATE POLICY "Admins can view all addresses" ON public.addresses
  FOR SELECT TO authenticated
  USING (public.ml_is_admin());

-- ── bookings ──
-- The assigned pro still reads notes and entry_details for their own jobs.
DROP POLICY IF EXISTS "Providers can view assigned bookings" ON public.bookings;
CREATE POLICY "Providers can view assigned bookings" ON public.bookings
  FOR SELECT TO authenticated
  USING (provider_id IS NOT NULL AND provider_id = public.ml_my_provider_id());
DROP POLICY IF EXISTS "Admins can view all bookings" ON public.bookings;
CREATE POLICY "Admins can view all bookings" ON public.bookings
  FOR SELECT TO authenticated
  USING (public.ml_is_admin());

-- ── provider_profiles ──
ALTER TABLE public.provider_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Pros can view own profile" ON public.provider_profiles;
CREATE POLICY "Pros can view own profile" ON public.provider_profiles
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Pros can update own profile" ON public.provider_profiles;
CREATE POLICY "Pros can update own profile" ON public.provider_profiles
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Customers can view their assigned provider" ON public.provider_profiles;
DROP POLICY IF EXISTS "Customers can view pros they booked or saved" ON public.provider_profiles;
CREATE POLICY "Customers can view pros they booked or saved" ON public.provider_profiles
  FOR SELECT TO authenticated
  USING (public.ml_customer_knows_pro(id));

DROP POLICY IF EXISTS "Admins can view all provider profiles" ON public.provider_profiles;
CREATE POLICY "Admins can view all provider profiles" ON public.provider_profiles
  FOR SELECT TO authenticated
  USING (public.ml_is_admin());

DROP POLICY IF EXISTS "Admins can update provider profiles" ON public.provider_profiles;
CREATE POLICY "Admins can update provider profiles" ON public.provider_profiles
  FOR UPDATE TO authenticated
  USING (public.ml_is_admin())
  WITH CHECK (public.ml_is_admin());

-- Public pro directory: visitors who are not signed in see these columns only.
DROP POLICY IF EXISTS "Public pro directory" ON public.provider_profiles;
CREATE POLICY "Public pro directory" ON public.provider_profiles
  FOR SELECT TO anon
  USING (true);
REVOKE ALL ON public.provider_profiles FROM anon;
GRANT SELECT (id, display_name, bio, profile_image_url, average_rating, review_count,
              service_radius_miles, is_available, is_on_standby)
  ON public.provider_profiles TO anon;

-- ── reviews ──
-- Ratings and comments stay public; who wrote them does not.
REVOKE SELECT ON public.reviews FROM anon;
GRANT SELECT (id, provider_id, rating, comment, dispute_status, created_at)
  ON public.reviews TO anon;

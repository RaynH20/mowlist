-- 47_customer_avatars.sql
-- Customer profile pictures (Account Settings → "Your photo").
-- Makes sure the columns exist, that customers can update their own profile
-- row, and adds an "avatars" storage folder where each customer can only
-- write inside their own folder. Safe to run more than once.

ALTER TABLE public.customer_profiles
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS avatar_source text;

-- Customers update their own profile row (name, picture).
DROP POLICY IF EXISTS "Customers update own profile" ON public.customer_profiles;
CREATE POLICY "Customers update own profile" ON public.customer_profiles
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Storage: public bucket for profile pictures, 5 MB, images only.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 5242880, ARRAY['image/jpeg','image/png','image/gif','image/webp','image/heic'])
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg','image/png','image/gif','image/webp','image/heic'];

DROP POLICY IF EXISTS "Avatar upload to own folder" ON storage.objects;
CREATE POLICY "Avatar upload to own folder" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Avatar update own folder" ON storage.objects;
CREATE POLICY "Avatar update own folder" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text)
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "Avatar delete own folder" ON storage.objects;
CREATE POLICY "Avatar delete own folder" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_name = 'customer_profiles' AND column_name IN ('avatar_url','avatar_source')) AS avatar_columns,
  (SELECT count(*) FROM pg_policies WHERE tablename = 'customer_profiles' AND cmd = 'UPDATE') AS update_policies,
  (SELECT count(*) FROM storage.buckets WHERE id = 'avatars') AS avatars_bucket,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND policyname LIKE 'Avatar%') AS avatar_storage_policies;

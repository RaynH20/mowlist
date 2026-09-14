-- ============================================================================
-- MowList login diagnostic (READ ONLY)
--
-- Run in the Supabase SQL Editor after an Auth login returns:
--   "Database error querying schema"
--
-- The frontend's immediate post-login lookup is:
--   public.users (id, email, role), filtered by id = auth user id.
-- The Lawn Pro portal does not query profiles, mowers, lawn_pros, or
-- provider_profiles during sign-in.
-- ============================================================================

-- 1. Verify the application tables and exact login columns exist in public.
SELECT
  required.table_name,
  required.column_name,
  CASE WHEN columns.column_name IS NULL THEN 'MISSING' ELSE 'ok' END AS status,
  columns.data_type,
  columns.is_nullable
FROM (VALUES
  ('users', 'id'),
  ('users', 'email'),
  ('users', 'role'),
  ('provider_profiles', 'id'),
  ('provider_profiles', 'user_id')
) AS required(table_name, column_name)
LEFT JOIN information_schema.columns AS columns
  ON columns.table_schema = 'public'
 AND columns.table_name = required.table_name
 AND columns.column_name = required.column_name
ORDER BY required.table_name, required.column_name;

-- 2. Verify authenticated users can select their own public.users row.
SELECT schemaname, tablename, policyname, roles, cmd, qual
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'users'
  AND cmd IN ('ALL', 'SELECT')
ORDER BY policyname;

-- 3. Inspect custom triggers attached to auth.users. A broken trigger/function
-- can produce an Auth 500, though INSERT triggers normally affect signup.
SELECT
  trigger_name,
  action_timing,
  event_manipulation,
  action_statement
FROM information_schema.triggers
WHERE event_object_schema = 'auth'
  AND event_object_table = 'users'
ORDER BY trigger_name, event_manipulation;

-- 4. Find Auth rows with NULL token fields. Supabase Auth expects these legacy
-- text fields to be empty strings, not NULL. A malformed row can cause
-- "Database error querying schema" inside signInWithPassword before any
-- public-schema frontend query executes.
SELECT
  id,
  email,
  confirmation_token IS NULL AS null_confirmation_token,
  recovery_token IS NULL AS null_recovery_token,
  email_change_token_new IS NULL AS null_email_change_token_new,
  email_change IS NULL AS null_email_change,
  phone_change_token IS NULL AS null_phone_change_token,
  reauthentication_token IS NULL AS null_reauthentication_token
FROM auth.users
WHERE confirmation_token IS NULL
   OR recovery_token IS NULL
   OR email_change_token_new IS NULL
   OR email_change IS NULL
   OR phone_change_token IS NULL
   OR reauthentication_token IS NULL
ORDER BY created_at DESC;

-- 5. Find Auth accounts missing the application identity used by login.
SELECT auth_user.id, auth_user.email, auth_user.created_at
FROM auth.users AS auth_user
LEFT JOIN public.users AS app_user ON app_user.id = auth_user.id
WHERE app_user.id IS NULL
ORDER BY auth_user.created_at DESC;

-- After running this file, inspect Authentication > Logs and Postgres Logs at
-- the failed login timestamp. Apply a repair only to the exact column named in
-- the log. Official Supabase example:
--
--   UPDATE auth.users
--   SET confirmation_token = ''
--   WHERE confirmation_token IS NULL;
--
-- Do not run broad Auth-schema updates without confirming the logged column.
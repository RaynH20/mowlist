-- MowList: client error log (2026-12-21)
-- Browser crashes and failed payments get written here so they stop
-- disappearing into the customer's console. View them in
-- Supabase → Table Editor → client_errors, newest first.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.client_errors (
  id          BIGSERIAL PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id     UUID NULL,
  source      TEXT NOT NULL DEFAULT 'window',
  message     TEXT NOT NULL CHECK (char_length(message) <= 2000),
  stack       TEXT NULL CHECK (stack IS NULL OR char_length(stack) <= 8000),
  url         TEXT NULL CHECK (url IS NULL OR char_length(url) <= 1000),
  user_agent  TEXT NULL CHECK (user_agent IS NULL OR char_length(user_agent) <= 500),
  context     JSONB NULL
);

CREATE INDEX IF NOT EXISTS client_errors_created_at_idx
  ON public.client_errors (created_at DESC);

ALTER TABLE public.client_errors ENABLE ROW LEVEL SECURITY;

-- Anyone using the site can WRITE an error report (signed in or not).
-- A signed-in user can only tag a report with their own id.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'client_errors'
      AND policyname = 'client_errors_insert'
  ) THEN
    CREATE POLICY client_errors_insert ON public.client_errors
      FOR INSERT TO anon, authenticated
      WITH CHECK (user_id IS NULL OR user_id = auth.uid());
  END IF;

  -- Only admins can READ them in the app. (You can always read them in
  -- the Supabase dashboard.)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'client_errors'
      AND policyname = 'client_errors_admin_select'
  ) THEN
    CREATE POLICY client_errors_admin_select ON public.client_errors
      FOR SELECT TO authenticated
      USING (EXISTS (
        SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin'
      ));
  END IF;
END $$;

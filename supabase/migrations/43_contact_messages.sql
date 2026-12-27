-- 43_contact_messages.sql
-- Messages from the Contact page. Written only by the contact-message edge
-- function (service role). Nobody can read them through the API except admins.

CREATE TABLE IF NOT EXISTS public.contact_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  topic       text NOT NULL CHECK (topic IN (
                'booking', 'payment', 'problem', 'become_pro', 'pro_support',
                'suggestion', 'business', 'other')),
  name        text,
  email       text,
  message     text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 5000),
  user_id     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  page        text,
  ip_hash     text,
  emailed     boolean NOT NULL DEFAULT false,
  handled     boolean NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS contact_messages_created_idx ON public.contact_messages (created_at DESC);
CREATE INDEX IF NOT EXISTS contact_messages_ip_idx ON public.contact_messages (ip_hash, created_at DESC);

ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read contact messages" ON public.contact_messages;
CREATE POLICY "Admins read contact messages" ON public.contact_messages
  FOR SELECT TO authenticated USING (public.ml_is_admin());

DROP POLICY IF EXISTS "Admins update contact messages" ON public.contact_messages;
CREATE POLICY "Admins update contact messages" ON public.contact_messages
  FOR UPDATE TO authenticated USING (public.ml_is_admin()) WITH CHECK (public.ml_is_admin());

-- No INSERT policy: only the edge function (service role) can add rows.

SELECT 'contact_messages ready' AS result,
       (SELECT count(*) FROM pg_policies WHERE tablename = 'contact_messages') AS policies;

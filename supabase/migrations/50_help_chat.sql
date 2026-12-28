-- 50_help_chat.sql
-- The Help button: an AI helper that answers from the FAQ, and a
-- "message a person" form that goes to contact@mowlist.com.
--
-- 1. contact_messages gets a new topic, 'help_chat', for messages sent from
--    the Help panel (they include what was asked in the chat).
-- 2. help_chat_usage counts AI questions per visitor per day, so nobody can
--    run up the AI bill. Only the help-assistant edge function writes it.

ALTER TABLE public.contact_messages DROP CONSTRAINT IF EXISTS contact_messages_topic_check;
ALTER TABLE public.contact_messages ADD CONSTRAINT contact_messages_topic_check CHECK (topic IN (
  'booking', 'payment', 'problem', 'become_pro', 'pro_support',
  'suggestion', 'business', 'other', 'help_chat'));

CREATE TABLE IF NOT EXISTS public.help_chat_usage (
  visitor   TEXT NOT NULL,          -- hashed IP, or the signed-in user's id
  day       DATE NOT NULL DEFAULT (now() AT TIME ZONE 'America/New_York')::date,
  questions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (visitor, day)
);
ALTER TABLE public.help_chat_usage ENABLE ROW LEVEL SECURITY;
-- No policies: nobody reads or writes it through the API.

-- Adds one question and returns today's total for this visitor.
CREATE OR REPLACE FUNCTION public.ml_help_chat_hit(p_visitor TEXT)
RETURNS INTEGER
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  INSERT INTO public.help_chat_usage (visitor, day, questions)
  VALUES (p_visitor, (now() AT TIME ZONE 'America/New_York')::date, 1)
  ON CONFLICT (visitor, day) DO UPDATE SET questions = public.help_chat_usage.questions + 1
  RETURNING questions
$$;
REVOKE ALL ON FUNCTION public.ml_help_chat_hit(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ml_help_chat_hit(TEXT) TO service_role;

-- Check it worked: expect  help_chat allowed = true, and 1
SELECT pg_get_constraintdef(oid) LIKE '%help_chat%' AS help_chat_allowed
FROM pg_constraint WHERE conname = 'contact_messages_topic_check';
SELECT count(*) AS usage_table FROM pg_tables WHERE tablename = 'help_chat_usage';

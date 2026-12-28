-- 54_plan_visit_prices.sql
-- Fix: the automatic plan visits (2nd, 3rd ... mow of a weekly or every-2-weeks
-- plan) were still priced with the OLD price list, because they use their own
-- price function. This brings them in line with migration 53:
--   weekly / every 2 weeks: Small 35/45, Medium 50/62, Large 75/90
--   repeating add-on: bag clippings $10. Edging is included in every mow now,
--   so an old plan that still lists edging is no longer charged for it.
-- No real customers yet, so every plan moves to the new prices.

CREATE OR REPLACE FUNCTION public.ml_plan_visit_price(
  p_yard TEXT, p_frequency TEXT, p_addons JSONB
) RETURNS NUMERIC LANGUAGE sql IMMUTABLE
AS $$
  SELECT (
    public.ml_base_mow_price(p_yard, CASE WHEN p_frequency = 'weekly' THEN 'weekly' ELSE 'biweekly' END)
    + 10 * COALESCE((
        SELECT count(*) FROM jsonb_array_elements(COALESCE(p_addons, '[]'::jsonb)) e
        WHERE e ->> 'id' = 'bagging'
      ), 0)
  )::NUMERIC
$$;

-- Check it worked: expect  50 | 100 | 35
SELECT public.ml_plan_visit_price('medium', 'weekly', '[]') AS medium_weekly,
       public.ml_plan_visit_price('large', 'biweekly', '[{"id":"bagging"}]') AS large_biweekly_bagged,
       public.ml_plan_visit_price('small', 'weekly', '[{"id":"edging"}]') AS small_weekly_old_edging;

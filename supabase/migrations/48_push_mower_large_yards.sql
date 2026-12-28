-- 48_push_mower_large_yards.sql
-- Push mowers can now take Large yards (10,000–20,000 sq ft; bigger lawns
-- can't be booked online). The pro sees the yard size on the job and decides.
-- Before this, a pro with a push mower and a riding mower never saw a Large
-- yard with steep slopes (riding mowers skip steep slopes). Everything else
-- is unchanged from 32_equipment_matching.sql. Safe to run more than once.

CREATE OR REPLACE FUNCTION public.ml_equipment_fits(
  p_equipment TEXT[],
  p_max_deck  INTEGER,
  p_gate      TEXT,
  p_slope     BOOLEAN,
  p_yard      TEXT,
  p_addons    JSONB
) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_equipment IS NULL OR cardinality(p_equipment) = 0 THEN true
    ELSE (
      (
        -- push or walk-behind mower: any gate, any slope, any size we book
        p_equipment && ARRAY['push_mower', 'walk_behind_mower']::TEXT[]
        -- riding / zero-turn: no steep slopes, and must fit through the gate
        OR (
          p_equipment && ARRAY['riding_mower', 'zero_turn_mower']::TEXT[]
          AND NOT COALESCE(p_slope, false)
          AND (
            COALESCE(p_gate, 'none') IN ('none', 'over_48')
            OR (p_gate = '36_48' AND p_max_deck IS NOT NULL AND p_max_deck <= 46)
          )
        )
      )
      AND (
        NOT COALESCE(p_addons @> '[{"id": "hedge_trimming"}]'::JSONB, false)
        OR 'hedge_trimmer' = ANY(p_equipment)
      )
      AND (
        NOT COALESCE(p_addons @> '[{"id": "edging"}]'::JSONB, false)
        OR p_equipment && ARRAY['edger', 'string_trimmer']::TEXT[]
      )
    )
  END
$$;
REVOKE ALL ON FUNCTION public.ml_equipment_fits(TEXT[], INTEGER, TEXT, BOOLEAN, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

SELECT public.ml_equipment_fits(ARRAY['push_mower','riding_mower'], NULL, 'over_48', true, 'large', '[]'::jsonb) AS push_mower_takes_large_sloped_yard;

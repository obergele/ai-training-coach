-- Adds SKIING to the activity_types category vocabulary.
--
-- This lives in its own migration rather than as an edit to
-- 20260819020000_competition_foundation.sql: that migration is already applied
-- both locally and on the linked project, so an in-place edit would never
-- re-run and every existing database would keep rejecting 'SKIING'.

ALTER TABLE public.activity_types DROP CONSTRAINT IF EXISTS activity_types_category_check;
ALTER TABLE public.activity_types
    ADD CONSTRAINT activity_types_category_check
    CHECK (category IN ('RUN', 'GYM', 'TENNIS', 'CYCLING', 'SWIM', 'SKATING', 'TREADMILL', 'SKIING', 'OTHER'));

-- Same guard as the foundation backfill: only reclassify rows still sitting on
-- the default, so a category someone set by hand survives a re-run.
UPDATE public.activity_types
    SET category = 'SKIING'
    WHERE lower(name) = 'cross-country skiing' AND category = 'OTHER';

-- Gym progression hints: a plyometric exercise type, and the missing
-- gym_exercises.active column.
-- Spec: docs/superpowers/specs/2026-10-11-gym-progression-design.md §4.1.
--
-- RLS intent: unchanged. No table is created. gym_exercises keeps its single
-- policy (SELECT for authenticated; rows are managed only through
-- migrations) and gym_logs keeps its four ownership policies
-- (auth.uid() = user_id).
--
-- 1. gym_exercises.active exists in production (added by hand before the CLI
--    took over) but in no migration, so a local reset lacks it and /gym,
--    which filters on it, renders no cards. IF NOT EXISTS makes this a no-op
--    in production.
-- 2. A third exercise_type, 'plyometric': sets and reps only, no weight, no
--    progression hints.
-- 3. The eight plyometric drills, named by the owner against production on
--    2026-10-11, move to it.
-- 4. A guard. An UPDATE ... WHERE name IN (...) with a misspelt name matches
--    nothing and raises nothing, so the migration checks its own result.
--
-- Idempotent: every step is safe to re-run.

ALTER TABLE public.gym_exercises
    ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

-- Production's table was created by hand from the original SQL, so do not
-- rely on the constraint's generated name: drop every CHECK that mentions
-- exercise_type, then add the widened one under a fixed name.
DO $$
DECLARE
    check_name text;
BEGIN
    FOR check_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.gym_exercises'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%exercise_type%'
    LOOP
        EXECUTE format('ALTER TABLE public.gym_exercises DROP CONSTRAINT %I', check_name);
    END LOOP;
END
$$;

ALTER TABLE public.gym_exercises
    ADD CONSTRAINT gym_exercises_exercise_type_check
    CHECK (exercise_type IN ('sets_reps_kg', 'sets_time', 'plyometric'));

UPDATE public.gym_exercises
SET exercise_type = 'plyometric',
    default_weight_kg = NULL
WHERE name IN (
    'Tuck Jumps',
    '180-Degree Jumps',
    'Mountain Climbers',
    'Forward Jump to High Jump',
    'Drop Squats',
    'Back Leg Elevated SL Jumps',
    'Lateral Jump to SL Hop',
    'Half-Kneel to SL Hop'
);

DO $$
DECLARE
    retyped integer;
BEGIN
    SELECT count(*) INTO retyped
    FROM public.gym_exercises
    WHERE exercise_type = 'plyometric'
      AND name IN (
          'Tuck Jumps',
          '180-Degree Jumps',
          'Mountain Climbers',
          'Forward Jump to High Jump',
          'Drop Squats',
          'Back Leg Elevated SL Jumps',
          'Lateral Jump to SL Hop',
          'Half-Kneel to SL Hop'
      );
    IF retyped <> 8 THEN
        RAISE EXCEPTION 'gym_plyometric_type: expected 8 plyometric exercises, found %', retyped;
    END IF;
END
$$;

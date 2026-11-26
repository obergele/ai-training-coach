-- Local development seed. Loaded automatically after migrations replay on a
-- local database reset (`[db.seed] sql_paths = ["./seed.sql"]` in config.toml).
--
-- WHY THIS EXISTS
-- Arena Wave 3 could not run its browser verification checks: `.env.local`
-- points at production, and the local stack came up with zero rows in
-- auth.users / competitions / competition_members, so `/arena` had no reachable
-- state to render. Every wave from 4 onward has more visual behaviour worth
-- checking than that shell did. This file is the fixture that unblocks them.
--
-- NEVER RUNS AGAINST PRODUCTION. It is loaded only by a local reset, which
-- targets the local database. The credentials below are local-only by
-- definition — the local stack's JWT secret is the published development one.
--
-- SIGN IN AS
--   ada@arena.test    / password123!   full tier, slot p1, accent cyan
--   linus@arena.test  / password123!   competitor tier, slot p2, accent lime
--
-- Sign in as Linus to see the competitor's four-item bottom nav
-- (History / Log / Arena); sign in as Ada to reach every page.
-- Ada also has a half-marathon running plan (/plan?tab=running): see the
-- "Running plan" section at the end of this file.
--
-- Every date is relative to CURRENT_DATE, so the fixture stays meaningful
-- whenever it is replayed: there is always a current week in progress, a
-- completed previous week, and roughly two months of finished weeks behind
-- them for the All-Time grid.

-- ---------------------------------------------------------------------------
-- Auth users
-- ---------------------------------------------------------------------------
-- public.handle_new_user() fires on insert here and creates the profiles row,
-- so the profile UPDATE below only has to set the display name and the tier.

INSERT INTO auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    created_at,
    updated_at,
    raw_app_meta_data,
    raw_user_meta_data,
    -- These four are nullable with no default, and GoTrue scans them into
    -- non-nullable Go strings. Leave them NULL and every sign-in fails with
    -- "Database error querying schema" — a 500 that says nothing about the
    -- real cause. The other token columns already default to ''.
    confirmation_token,
    recovery_token,
    email_change,
    email_change_token_new
)
VALUES
    (
        '00000000-0000-0000-0000-000000000000',
        '11111111-1111-4111-8111-111111111111',
        'authenticated',
        'authenticated',
        'ada@arena.test',
        crypt('password123!', gen_salt('bf')),
        now(),
        now(),
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{}'::jsonb,
        '', '', '', ''
    ),
    (
        '00000000-0000-0000-0000-000000000000',
        '22222222-2222-4222-8222-222222222222',
        'authenticated',
        'authenticated',
        'linus@arena.test',
        crypt('password123!', gen_salt('bf')),
        now(),
        now(),
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{}'::jsonb,
        '', '', '', ''
    )
ON CONFLICT (id) DO NOTHING;

-- GoTrue needs an identity row for email/password sign-in, not just for OAuth.
-- Without it the user exists but cannot log in.
INSERT INTO auth.identities (
    id,
    user_id,
    provider_id,
    identity_data,
    provider,
    last_sign_in_at,
    created_at,
    updated_at
)
SELECT
    gen_random_uuid(),
    u.id,
    u.id::text,
    jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
    'email',
    now(),
    now(),
    now()
FROM auth.users u
WHERE u.email IN ('ada@arena.test', 'linus@arena.test')
  AND NOT EXISTS (
      SELECT 1 FROM auth.identities i
      WHERE i.user_id = u.id AND i.provider = 'email'
  );

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
-- profiles.tier is protected by the reject_tier_change trigger, which only
-- fires when auth.uid() is non-null. Seeding runs without a JWT, so this is
-- allowed here and still impossible from the app.

UPDATE public.profiles
SET display_name = 'Ada', tier = 'full'
WHERE id = '11111111-1111-4111-8111-111111111111';

UPDATE public.profiles
SET display_name = 'Linus', tier = 'competitor'
WHERE id = '22222222-2222-4222-8222-222222222222';

-- ---------------------------------------------------------------------------
-- The competition
-- ---------------------------------------------------------------------------
-- started_on is nine weeks back so the All-Time grid has finished weeks in it
-- and the Last Week panel has a real week to show. A competition started this
-- week would render "NO PREVIOUS WEEK" instead — which is also worth seeing, so
-- to exercise that path change the interval below to something under 7 days.

INSERT INTO public.competitions (id, name, timezone, started_on)
VALUES (
    '33333333-3333-4333-8333-333333333333',
    'Arena',
    'Europe/Helsinki',
    (date_trunc('week', CURRENT_DATE)::date - 63)
)
ON CONFLICT (id) DO UPDATE
SET started_on = EXCLUDED.started_on,
    timezone = EXCLUDED.timezone;

INSERT INTO public.competition_members (competition_id, user_id, slot, accent)
VALUES
    ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'p1', 'cyan'),
    ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', 'p2', 'lime')
ON CONFLICT (competition_id, slot) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Activity types
-- ---------------------------------------------------------------------------
-- Each user owns their own rows: activity_types is keyed by user_id and RLS is
-- ownership-based, so the two players never share one. `category` is what the
-- Arena scores on; `scores_points = false` on "Sick" is the documented way a
-- logged session is excluded from the score.

INSERT INTO public.activity_types (id, user_id, name, has_distance, category, scores_points)
VALUES
    ('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Run',     true,  'RUN',     true),
    ('a0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'Gym',     false, 'GYM',     true),
    ('a0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'Tennis',  false, 'TENNIS',  true),
    ('a0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'Sick',    false, 'OTHER',   false),
    ('b0000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'Run',     true,  'RUN',     true),
    ('b0000000-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'Gym',     false, 'GYM',     true),
    ('b0000000-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', 'Cycling', true,  'CYCLING', true)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Sessions
-- ---------------------------------------------------------------------------
-- One sessions row is one point. Cleared first so a re-run cannot double every
-- score; the filter is limited to the two seeded users.

DELETE FROM public.sessions
WHERE user_id IN (
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222'
);

-- This week, still in progress: Ada 4 – Linus 3, the spec's own example score.
-- Ada has 2 runs and 1 gym, so her safety-net pips are partly filled but NOT
-- secured (the floor is 3 runs and 1 gym) — which is the more interesting pip
-- state to look at than either empty or locked.
--
-- Distances only on the types that have them (Run, Cycling); Gym and Tennis
-- carry NULL, which is what proves the box face omits a distance rather than
-- printing 0 km. Ada's Monday holds two runs, so it is the double-box day that
-- exercises the summed duration (75m) and summed distance (13.30 km) at once.
-- Linus's Thursday cycle is the widest value on the grid (1h 15m · 32.6 km)
-- and is the one to check for overflow at 360 px.
INSERT INTO public.sessions (user_id, activity_type_id, date, time, duration_minutes, distance_km, aerobic_te, anaerobic_te, load)
VALUES
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date,     '07:30', 45,  8.20, 3.4, 0.8, 110),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date,     '18:00', 30,  5.10, 2.6, 0.4,  70),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000002', date_trunc('week', CURRENT_DATE)::date + 2, '17:15', 60,  NULL, 1.9, 2.4, 120),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000003', date_trunc('week', CURRENT_DATE)::date + 4, '19:00', 90,  NULL, 2.8, 1.6, 140),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date + 1, '06:45', 50, 10.40, 3.1, 1.1, 130),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000003', date_trunc('week', CURRENT_DATE)::date + 3, '16:30', 75, 32.60, 3.6, 0.6, 150),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000002', date_trunc('week', CURRENT_DATE)::date + 5, '11:00', 55,  NULL, 2.2, 2.9, 100);

-- A non-scoring session in the current week. It appears in History but must NOT
-- move the Arena score — if it does, scores_points is being ignored somewhere.
INSERT INTO public.sessions (user_id, activity_type_id, date, time, duration_minutes, load)
VALUES
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000004', date_trunc('week', CURRENT_DATE)::date + 2, '09:00', 30, 10);

-- Last week, finished: Ada 5 – Linus 2, a decisive win so the Last Week panel
-- has a Banner of Glory to render and a loser's side to desaturate.
INSERT INTO public.sessions (user_id, activity_type_id, date, time, duration_minutes, distance_km, aerobic_te, anaerobic_te, load)
VALUES
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date - 7, '07:30', 45, 8.20, 3.4, 0.8, 110),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date - 5, '07:30', 50, 9.05, 3.5, 0.9, 120),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date - 3, '07:30', 40, 7.30, 3.0, 0.7, 100),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000002', date_trunc('week', CURRENT_DATE)::date - 2, '17:15', 60, NULL, 1.9, 2.4, 120),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000003', date_trunc('week', CURRENT_DATE)::date - 1, '19:00', 90, NULL, 2.8, 1.6, 140),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date - 6, '06:45', 50, 10.40, 3.1, 1.1, 130),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000002', date_trunc('week', CURRENT_DATE)::date - 4, '11:00', 55,  NULL, 2.2, 2.9, 100);

-- Weeks 2 through 8 back, so the All-Time grid has a run of finished weeks
-- rather than two boxes and a lot of charcoal. The modulo pattern gives a mix
-- of wins for each player and one drawn week, which is what makes the grid
-- worth looking at. Week 5 back is deliberately left empty for both players —
-- that is the 'empty' outcome the grid blacks out instead of showing as a draw.
INSERT INTO public.sessions (user_id, activity_type_id, date, time, duration_minutes, load)
SELECT
    '11111111-1111-4111-8111-111111111111',
    'a0000000-0000-4000-8000-000000000001',
    date_trunc('week', CURRENT_DATE)::date - (7 * week_offset) + day_offset,
    '07:30',
    45,
    110
FROM generate_series(2, 8) AS week_offset,
     generate_series(0, 3) AS day_offset
WHERE week_offset <> 5
  AND day_offset < (week_offset % 4) + 1;

INSERT INTO public.sessions (user_id, activity_type_id, date, time, duration_minutes, load)
SELECT
    '22222222-2222-4222-8222-222222222222',
    'b0000000-0000-4000-8000-000000000001',
    date_trunc('week', CURRENT_DATE)::date - (7 * week_offset) + day_offset,
    '06:45',
    50,
    130
FROM generate_series(2, 8) AS week_offset,
     generate_series(0, 3) AS day_offset
WHERE week_offset <> 5
  AND day_offset < ((week_offset + 2) % 4) + 1;

-- ---------------------------------------------------------------------------
-- Planner 2.0: Ada's training profile and seven days of Garmin readiness, so
-- /settings shows a filled-in card locally and Wave 2's brief has something
-- to read. No garmin_credentials row: tokens are encrypted with a per-deploy
-- key and cannot be seeded meaningfully, and "not connected" is a real state
-- the card must render anyway.
-- ---------------------------------------------------------------------------

INSERT INTO public.planner_settings (user_id, timezone, coach_notes, weekly_targets, commitments)
VALUES (
    '11111111-1111-4111-8111-111111111111',
    'Europe/Helsinki',
    'Three runs a week: one short easy, one interval, one long easy. At least one gym. One tennis besides Tuesday practice.',
    '[{"activity_type_id":"a0000000-0000-4000-8000-000000000001","per_week":3},
      {"activity_type_id":"a0000000-0000-4000-8000-000000000002","per_week":1},
      {"activity_type_id":"a0000000-0000-4000-8000-000000000003","per_week":1}]'::jsonb,
    '[{"activity_type_id":"a0000000-0000-4000-8000-000000000003","weekday":2,"start_time":"18:00","duration_minutes":90,"label":"Tennis practice"}]'::jsonb
)
ON CONFLICT (user_id) DO UPDATE SET
    timezone = EXCLUDED.timezone,
    coach_notes = EXCLUDED.coach_notes,
    weekly_targets = EXCLUDED.weekly_targets,
    commitments = EXCLUDED.commitments;

INSERT INTO public.garmin_daily_metrics
    (user_id, date, resting_hr, hrv_last_night, hrv_weekly_avg, hrv_status, sleep_score, sleep_minutes,
     sleep_start, sleep_end, body_battery_wake, body_battery_low, body_battery_high, stress_avg, steps,
     vo2max, training_status, acute_load, load_ratio, training_readiness)
SELECT
    '11111111-1111-4111-8111-111111111111',
    CURRENT_DATE - offset_days,
    45 + (offset_days % 3),
    50 + (offset_days * 2 % 9),
    52,
    CASE WHEN offset_days = 0 THEN 'LOW' ELSE 'BALANCED' END,
    70 + (offset_days * 5 % 25),
    400 + (offset_days * 17 % 90),
    ((CURRENT_DATE - offset_days - 1)::timestamp + time '22:30') AT TIME ZONE 'Europe/Helsinki',
    ((CURRENT_DATE - offset_days)::timestamp + time '06:15') AT TIME ZONE 'Europe/Helsinki',
    60 + (offset_days * 7 % 35),
    15 + (offset_days * 3 % 20),
    85 + (offset_days % 10),
    25 + (offset_days * 4 % 20),
    6000 + (offset_days * 1234 % 7000),
    51.2,
    CASE WHEN offset_days < 3 THEN 'PRODUCTIVE_1' ELSE 'MAINTAINING_1' END,
    280 + (offset_days * 11 % 80),
    0.85 + (offset_days % 4) * 0.05,
    55 + (offset_days * 6 % 35)
FROM generate_series(0, 6) AS offset_days
ON CONFLICT (user_id, date) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Planner 2.0 Wave 2: a coach-written week and this morning's done run for
-- Ada, so /plan renders the Coach card, intensity and source badges, notes
-- behind a tap, and a locked commitment. Dates are relative, so the
-- fixture never rots. Re-plan locally answers "Garmin connection expired"
-- (no credentials are seeded), which exercises the card's outcome line
-- without spending anything.
-- ---------------------------------------------------------------------------

INSERT INTO public.planned_sessions
    (id, user_id, activity_type_id, planned_date, planned_time, duration_minutes, title, notes, intensity, source)
VALUES
    ('b0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001',
     CURRENT_DATE + 1, '07:00', 45, 'Easy run', 'Zone 2, conversational. 10 min easy, 25 min steady, 10 min easy.', 'easy', 'agent'),
    ('b0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000002',
     CURRENT_DATE + 2, '17:30', 60, 'Full body strength', 'Squat 4×6, bench 4×6, row 3×8, plank 3×45 s.', 'moderate', 'agent'),
    ('b0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001',
     CURRENT_DATE + 4, '07:00', 60, 'Intervals 6×3 min', '15 min warm-up, 6×3 min hard with 2 min easy, 10 min cool-down.', 'hard', 'agent'),
    ('b0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000003',
     CURRENT_DATE + ((9 - EXTRACT(DOW FROM CURRENT_DATE)::int) % 7), '18:00', 90, 'Tennis practice', NULL, NULL, 'commitment')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.planner_runs
    (id, user_id, run_date, trigger, status, local_time, output, changes, message_title, message_body,
     calendar_synced, push_sent, model, input_tokens, output_tokens, started_at, finished_at)
VALUES (
    'c0000000-0000-4000-8000-000000000001',
    '11111111-1111-4111-8111-111111111111',
    (now() AT TIME ZONE 'Europe/Helsinki')::date,
    'schedule', 'done', '08:37',
    -- The output's plan is the same three sessions the planned_sessions insert
    -- above creates (same relative dates, times and text), so the run row and
    -- the plan agree, as they would after a real run.
    jsonb_build_object(
        'plan', jsonb_build_array(
            jsonb_build_object('date', to_char(CURRENT_DATE + 1, 'YYYY-MM-DD'), 'activity_type_id', 'a0000000-0000-4000-8000-000000000001',
                'start_time', '07:00', 'duration_minutes', 45, 'title', 'Easy run', 'intensity', 'easy',
                'notes', 'Zone 2, conversational. 10 min easy, 25 min steady, 10 min easy.'),
            jsonb_build_object('date', to_char(CURRENT_DATE + 2, 'YYYY-MM-DD'), 'activity_type_id', 'a0000000-0000-4000-8000-000000000002',
                'start_time', '17:30', 'duration_minutes', 60, 'title', 'Full body strength', 'intensity', 'moderate',
                'notes', 'Squat 4×6, bench 4×6, row 3×8, plank 3×45 s.'),
            jsonb_build_object('date', to_char(CURRENT_DATE + 4, 'YYYY-MM-DD'), 'activity_type_id', 'a0000000-0000-4000-8000-000000000001',
                'start_time', '07:00', 'duration_minutes', 60, 'title', 'Intervals 6×3 min', 'intensity', 'hard',
                'notes', '15 min warm-up, 6×3 min hard with 2 min easy, 10 min cool-down.')
        ),
        'today', jsonb_build_object(
            'headline', 'Easy start to the week',
            'guidance', 'HRV is below your weekly average after a short night. Keep today to mobility; tennis practice tonight is enough load.'),
        'push', jsonb_build_object('title', 'Easy start', 'body', 'Mobility today, tennis tonight, easy run tomorrow.'),
        'changes', 'Moved intervals from tomorrow to later in the week.',
        'rationale', 'Overnight HRV dropped to LOW and sleep was short, so the hard session moves back and the week opens with easy volume.'
    ),
    '{"kept":[],"updated":[],"cancelled":[],"inserted":["b0000000-0000-4000-8000-000000000001","b0000000-0000-4000-8000-000000000002","b0000000-0000-4000-8000-000000000003"]}'::jsonb,
    'Easy start', 'Mobility today, tennis tonight, easy run tomorrow.',
    NULL, 0, 'claude-opus-5-5', 5200, 1900,
    now() - interval '61 minutes', now() - interval '60 minutes'
)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Gym progression: one log per exercise for Ada, so /gym shows every hint
-- state (docs/superpowers/specs/2026-10-11-gym-progression-design.md §4.3).
-- The rotation puts never-done exercises first, so every exercise gets a
-- log. The five showcase rows are the oldest, ten days back and inside the
-- two-week shuffle threshold, so their cards come up first. Per-exercise
-- NOT EXISTS keeps both inserts safe to re-run, like the rest of this file.
-- ---------------------------------------------------------------------------

-- The showcase: one card per hint state.
INSERT INTO public.gym_logs (user_id, exercise_id, completed_at, sets, reps, weight_kg, duration_seconds)
SELECT '11111111-1111-4111-8111-111111111111', e.id, (CURRENT_DATE - 10) + time '17:00',
       s.sets, s.reps, s.weight_kg, s.duration_seconds
FROM (VALUES
    ('Squats',                3, 6,             80::numeric, NULL::integer), -- 4 × 86 kg … 8 × 76 kg
    ('Lunges',                3, 10,            0,           NULL),          -- Next: 11 reps
    ('Bulgarian Split Squat', 3, 12,            0,           NULL),          -- Next: 8 × 1 kg
    ('Plank',                 2, NULL::integer, NULL,        20),            -- Seconds prefilled 21
    ('Tuck Jumps',            2, 10,            NULL,        NULL)           -- plyometric: no hint
) AS s(name, sets, reps, weight_kg, duration_seconds)
JOIN public.gym_exercises e ON e.name = s.name
WHERE NOT EXISTS (
    SELECT 1 FROM public.gym_logs g
    WHERE g.user_id = '11111111-1111-4111-8111-111111111111' AND g.exercise_id = e.id
);

-- Every other exercise, yesterday, at its defaults.
INSERT INTO public.gym_logs (user_id, exercise_id, completed_at, sets, reps, weight_kg, duration_seconds)
SELECT '11111111-1111-4111-8111-111111111111', e.id, (CURRENT_DATE - 1) + time '17:00',
       e.default_sets, e.default_reps, e.default_weight_kg, e.default_duration_seconds
FROM public.gym_exercises e
WHERE NOT EXISTS (
    SELECT 1 FROM public.gym_logs g
    WHERE g.user_id = '11111111-1111-4111-8111-111111111111' AND g.exercise_id = e.id
);

-- ---------------------------------------------------------------------------
-- Goals: eight past weekly goals and ten weigh-ins for Ada, so /goals has a
-- Year-to-Date summary, a Weight Goal line and both body composition charts
-- to render. The current week's goal is not seeded: the page creates it on
-- first load, as it does in production.
--
-- Against Ada's sessions above, a flat 120 min / 400 load target gives every
-- outcome: weeks 1, 3 and 7 back meet both, 2 and 6 meet the duration only,
-- and 4, 5 (empty) and 8 meet neither. This week also holds her Sick session.
-- ---------------------------------------------------------------------------

INSERT INTO public.weekly_goals (user_id, year, week, duration_target_minutes, load_target)
SELECT '11111111-1111-4111-8111-111111111111',
       extract(isoyear FROM d)::int, extract(week FROM d)::int, 120, 400
FROM (SELECT CURRENT_DATE - 7 * n AS d FROM generate_series(1, 8) AS n) AS weeks
ON CONFLICT (user_id, year, week) DO NOTHING;

-- Fortnightly, newest two days ago. Weight trends down and muscle up, with a
-- wobble every third reading so the % change bars show both colours.
INSERT INTO public.weight_logs (user_id, date, weight_kg, muscle_mass_kg, body_fat_mass_kg)
SELECT '11111111-1111-4111-8111-111111111111',
       CURRENT_DATE - 2 - 14 * n,
       98.4 + 0.3 * n + CASE WHEN n % 3 = 1 THEN 0.4 ELSE 0 END,
       44.6 - 0.15 * n - CASE WHEN n % 3 = 1 THEN 0.3 ELSE 0 END,
       22.1 + 0.3 * n - CASE WHEN n % 4 = 2 THEN 0.5 ELSE 0 END
FROM generate_series(0, 9) AS n
WHERE NOT EXISTS (
    SELECT 1 FROM public.weight_logs w
    WHERE w.user_id = '11111111-1111-4111-8111-111111111111'
      AND w.date = CURRENT_DATE - 2 - 14 * n
);

-- ---------------------------------------------------------------------------
-- Gym stats: about twelve weeks of history behind four exercises, so /stats
-- has a rising rep max line and volume bars in every grouping. Lunges stay at
-- 0 kg throughout, which is how to see the rep max view's empty state.
--
-- This must stay below the progression inserts above and every row must be
-- older than theirs: they skip any exercise that already has a log, and each
-- /gym card's hint reads only its most recent log.
-- ---------------------------------------------------------------------------

INSERT INTO public.gym_logs (user_id, exercise_id, completed_at, sets, reps, weight_kg)
SELECT '11111111-1111-4111-8111-111111111111', e.id, (CURRENT_DATE - h.days_ago) + time '17:00',
       h.sets, h.reps, h.weight_kg
FROM (
    -- Weekly, 70 kg climbing to 77.5 kg before the 80 kg showcase log.
    SELECT 'Squats' AS name, 17 + 7 * n AS days_ago, 3 AS sets, 6 + n % 2 AS reps,
           77.5 - 2.5 * (n / 3) AS weight_kg
    FROM generate_series(0, 11) AS n
    UNION ALL
    -- Twice a week or so, 110 kg up to the 130 kg default.
    SELECT 'Leg Press', 3 + 4 * n, 3, 10, 130 - 5 * (n / 5)
    FROM generate_series(0, 20) AS n
    UNION ALL
    SELECT 'Calf Raises', 5 + 7 * n, 3, 12, 160 - 5 * (n / 4)
    FROM generate_series(0, 11) AS n
    UNION ALL
    SELECT 'Lunges', 12 + 7 * n, 3, 10, 0
    FROM generate_series(0, 11) AS n
) AS h
JOIN public.gym_exercises e ON e.name = h.name
WHERE NOT EXISTS (
    SELECT 1 FROM public.gym_logs g
    WHERE g.user_id = '11111111-1111-4111-8111-111111111111'
      AND g.exercise_id = e.id
      AND g.completed_at = (CURRENT_DATE - h.days_ago) + time '17:00'
);

-- ---------------------------------------------------------------------------
-- Running plan (Wave 2b): a half-marathon plan for Ada, so /plan?tab=running
-- has a goal, a status, a week in progress, finished weeks with one missed
-- session, a time trial, two cutbacks, a race ten weeks out and, whenever the
-- plan crosses December to February, treadmill weeks.
--
-- Everything is relative to the current week, and each week's season follows
-- the plan's own rule (the month its Thursday falls in), so the rows always
-- satisfy what the generator checks on rows it keeps: every week has its
-- season's slots, and there is one race, in race week, in slot 1. A local
-- regeneration (a goal or fitness save) can therefore run over them.
--
-- The rows are hand-shaped, not the generator's output (Wave 2b plan, B16).
-- Every run is lap-synced and reviewed, so a local stage run has nothing old
-- to match.
-- Wave 3 (R27): this week's 3×10 has its structured laps and last week's
-- long run its 1 km auto-laps; this week's long run is eased to 10 km, and
-- today's done review describes both, so the Latest review card has
-- something to show.
-- This week's first two slots are treadmill runs whatever the season (treadmill belt speeds §10).
-- ---------------------------------------------------------------------------

INSERT INTO public.activity_types (id, user_id, name, has_distance, category, scores_points)
VALUES ('a0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'Treadmill', true, 'TREADMILL', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.running_plans (id, user_id, kind, distance, goal_seconds, race_date, start_week, fitness, manual_result, hr, generated_at)
VALUES (
    'e1000000-0000-4000-8000-000000000001',
    '11111111-1111-4111-8111-111111111111',
    'race', 'half', 6300,
    date_trunc('week', CURRENT_DATE)::date + 75,  -- the Saturday of the week ten weeks after this one
    date_trunc('week', CURRENT_DATE)::date - 42,  -- six weeks ago
    -- The week-0 time trial (Tuesday), re-anchored the morning after. VDOT 43.8 is 5 km in 22:20.
    jsonb_build_object(
        'vdot', 43.8, 'source', 'time_trial', 'distance_m', 5000, 'seconds', 1340,
        'date', to_char(date_trunc('week', CURRENT_DATE)::date - 41, 'YYYY-MM-DD'), 'confidence', 'high',
        'last_raise_on', NULL,
        'last_reanchor_on', to_char(date_trunc('week', CURRENT_DATE)::date - 40, 'YYYY-MM-DD'),
        'last_detrain_on', NULL
    ),
    NULL,
    '{"max": {"value": 188, "source": "manual"}, "lthr": {"value": 171, "source": "garmin"}}'::jsonb,
    now()
)
ON CONFLICT (user_id) DO NOTHING;

-- Week i of the plan: 0 is six weeks ago, 6 this week, 16 race week, 17 the recovery week.
CREATE TEMP TABLE seed_running_week AS
WITH weeks AS (
    SELECT i,
           date_trunc('week', CURRENT_DATE)::date - 42 + 7 * i AS week_start,
           EXTRACT(MONTH FROM date_trunc('week', CURRENT_DATE)::date - 42 + 7 * i + 3) IN (12, 1, 2) AS winter
    FROM generate_series(0, 17) AS i
), shaped AS (
    SELECT w.i, w.week_start, w.winter, s.slot,
        CASE WHEN w.i <= 4 THEN 'base' WHEN w.i <= 10 THEN 'build' WHEN w.i <= 14 THEN 'peak'
             WHEN w.i <= 16 THEN 'taper' ELSE 'recovery' END AS phase,
        CASE
            WHEN w.i = 17 THEN 'recovery'
            WHEN w.i = 16 THEN (ARRAY['race', 'easy_strides', 'easy'])[s.slot]
            WHEN s.slot = 1 AND w.i = 0 THEN 'time_trial'
            WHEN s.slot = 1 AND w.i = 15 THEN 'race_pace'
            WHEN s.slot = 1 AND w.i >= 11 THEN (ARRAY['race_pace', 'tempo'])[1 + (w.i - 11) % 2]
            WHEN s.slot = 1 THEN (ARRAY['tempo', 'intervals'])[1 + w.i % 2]
            WHEN s.slot = 2 AND w.i BETWEEN 11 AND 14 AND w.i % 2 = 0 THEN 'long_finish'
            WHEN s.slot = 2 THEN 'long'
            ELSE 'easy_strides'
        END AS kind
    FROM weeks w
    CROSS JOIN generate_series(1, 3) AS s(slot)
    WHERE s.slot <= CASE WHEN w.winter THEN 2 ELSE 3 END
), sized AS (
    SELECT *,
        -- Treadmill belt speeds §10: this week's first two slots are on the treadmill whatever the
        -- season, so the Belt speeds form always has something to show.
        CASE WHEN kind = 'race' THEN 'outdoor'
             WHEN winter OR (i = 6 AND slot <= 2) THEN 'treadmill'
             ELSE 'outdoor' END AS environment,
        CASE
            WHEN kind = 'race' THEN 21.10
            WHEN kind = 'recovery' THEN CASE WHEN slot = 2 THEN 6.5 ELSE 5.0 END
            WHEN kind = 'time_trial' THEN 8.5
            WHEN kind = 'tempo' THEN 9.5
            WHEN kind = 'intervals' THEN 8.5
            WHEN kind = 'race_pace' THEN CASE WHEN i = 15 THEN 6.5 ELSE 12.5 END
            WHEN kind IN ('long', 'long_finish') THEN CASE
                WHEN i IN (3, 7) THEN 9.0
                WHEN i = 15 THEN 12.0
                WHEN i >= 11 THEN 15.0 + (i - 11)
                ELSE LEAST(14.0, 9.0 + i * 0.5)
            END
            WHEN kind = 'easy' THEN 4.0
            WHEN i = 16 THEN 4.5
            WHEN i IN (3, 7) THEN 5.0
            ELSE 6.0
        END::numeric(5, 2) AS distance_km
    FROM shaped
)
SELECT *,
    CASE WHEN kind = 'race' THEN 105 ELSE round(distance_km * 6.2)::int END AS est_minutes,
    CASE WHEN kind IN ('intervals', 'time_trial', 'race') THEN 'hard'
         WHEN kind IN ('tempo', 'race_pace', 'long_finish') THEN 'moderate'
         ELSE 'easy' END AS intensity,
    CASE WHEN i = 4 AND slot = 1 THEN 'missed'
         WHEN i < 6 OR (i = 6 AND slot = 1) THEN 'completed'
         ELSE 'planned' END AS status
FROM sized;

-- The completed workouts' runs: quality on Tuesday (this week's on Monday, so it is already done),
-- the easy run on Thursday, the long run on Saturday.
INSERT INTO public.garmin_activities
    (user_id, garmin_activity_id, started_at, sport, name, duration_minutes, distance_km, avg_hr, laps_synced_at, reviewed_at)
SELECT '11111111-1111-4111-8111-111111111111',
       9200000000 + i * 10 + slot,
       ((week_start + CASE slot WHEN 1 THEN CASE WHEN i = 6 THEN 0 ELSE 1 END WHEN 2 THEN 5 ELSE 3 END)::timestamp
           + interval '6 hours') AT TIME ZONE 'UTC',
       CASE environment WHEN 'treadmill' THEN 'treadmill_running' ELSE 'running' END,
       'Run',
       est_minutes,
       round(distance_km * 1.02, 2),
       CASE WHEN intensity = 'easy' THEN 146 ELSE 161 END,
       now(), now()
FROM seed_running_week
WHERE status = 'completed'
ON CONFLICT (user_id, garmin_activity_id) DO NOTHING;

-- Eight weeks of running before the plan, about 20 km a week, for the chart's left side.
INSERT INTO public.garmin_activities
    (user_id, garmin_activity_id, started_at, sport, name, duration_minutes, distance_km, avg_hr, laps_synced_at, reviewed_at)
SELECT '11111111-1111-4111-8111-111111111111',
       9300000000 + w * 10 + r,
       ((date_trunc('week', CURRENT_DATE)::date - 42 - 7 * (w + 1) + (ARRAY[1, 3, 5])[r])::timestamp + interval '6 hours') AT TIME ZONE 'UTC',
       'running', 'Run',
       round(((ARRAY[6.0, 5.0, 9.0])[r] + (w % 3) * 0.5) * 6.3)::int,
       (ARRAY[6.0, 5.0, 9.0])[r] + (w % 3) * 0.5,
       145, now(), now()
FROM generate_series(0, 7) AS w, generate_series(1, 3) AS r
ON CONFLICT (user_id, garmin_activity_id) DO NOTHING;

WITH q AS (
    SELECT *,
        environment = 'treadmill' AS tm,
        CASE kind WHEN 'tempo' THEN 600 WHEN 'intervals' THEN 240 END AS work_s,
        CASE kind WHEN 'race_pace' THEN CASE WHEN i = 15 THEN 1000 ELSE 3000 END
                  WHEN 'time_trial' THEN 5000 WHEN 'race' THEN 21097.5 END AS work_m,
        CASE kind WHEN 'tempo' THEN jsonb_build_array(158, 166) WHEN 'intervals' THEN jsonb_build_array(170, 179) END AS hr_range,
        CASE kind WHEN 'tempo' THEN 281 WHEN 'intervals' THEN 263 WHEN 'time_trial' THEN 268 ELSE 299 END AS pace,
        CASE kind WHEN 'tempo' THEN 12.8 WHEN 'intervals' THEN 13.7 WHEN 'time_trial' THEN 13.4 ELSE 12.0 END AS speed,
        CASE kind WHEN 'tempo' THEN 3 WHEN 'intervals' THEN 4 WHEN 'race_pace' THEN 3 END AS reps,
        CASE kind WHEN 'tempo' THEN 120 WHEN 'intervals' THEN 180
                  WHEN 'race_pace' THEN CASE WHEN i = 15 THEN 120 ELSE 180 END END AS recover_s
    FROM seed_running_week
), built AS (
    SELECT *,
        jsonb_build_object('kind', 'work', 'seconds', work_s, 'distance_m', work_m, 'hr_range', hr_range,
            'pace_s_per_km', CASE WHEN NOT tm THEN jsonb_build_array(pace, pace) END,
            'speed_kmh', CASE WHEN tm THEN speed END, 'incline_pct', CASE WHEN tm THEN 1 END) AS work_step,
        jsonb_build_object('kind', 'steady',
            'distance_m', round((distance_km - CASE WHEN kind = 'long_finish' THEN 3 ELSE 0 END) * 1000)::int,
            'hr_max', 152,
            'pace_s_per_km', CASE WHEN NOT tm THEN jsonb_build_array(330, 372) END,
            'incline_pct', CASE WHEN tm THEN 1 END) AS steady_step,
        jsonb_build_object('kind', 'work', 'distance_m', 3000,
            'pace_s_per_km', CASE WHEN NOT tm THEN jsonb_build_array(299, 299) END,
            'speed_kmh', CASE WHEN tm THEN 12.0 END, 'incline_pct', CASE WHEN tm THEN 1 END) AS finish_step,
        jsonb_build_object('label', 'Warm-up', 'steps', jsonb_build_array(jsonb_build_object('kind', 'warmup', 'distance_m', 2000, 'hr_max', 152))) AS warm_up,
        jsonb_build_object('label', 'Cool-down', 'steps', jsonb_build_array(jsonb_build_object('kind', 'cooldown', 'distance_m', 1500, 'hr_max', 152))) AS cool_down,
        jsonb_build_object('label', 'Strides', 'repeat', 6, 'steps', jsonb_build_array(
            jsonb_build_object('kind', 'work', 'seconds', 20), jsonb_build_object('kind', 'recover', 'seconds', 40))) AS strides
    FROM q
)
INSERT INTO public.running_workouts
    (user_id, plan_id, week_start, slot, phase, environment, kind, intensity, distance_km, est_minutes,
     structure, title, notes, status, garmin_activity_id, actual, source)
SELECT
    '11111111-1111-4111-8111-111111111111', 'e1000000-0000-4000-8000-000000000001',
    week_start, slot, phase, environment, kind, intensity, distance_km, est_minutes,
    -- jsonb_strip_nulls drops every key a CASE above left NULL (no pace on the treadmill, no HR band on a race).
    jsonb_strip_nulls(jsonb_build_object('segments', CASE
        WHEN kind IN ('tempo', 'intervals', 'race_pace') THEN jsonb_build_array(
            warm_up,
            jsonb_build_object('label', 'Main', 'repeat', reps, 'steps', jsonb_build_array(work_step, jsonb_build_object('kind', 'recover', 'seconds', recover_s,
                'speed_kmh', CASE WHEN tm THEN 8.0 END, 'incline_pct', CASE WHEN tm THEN 1 END))),
            cool_down)
        WHEN kind = 'time_trial' THEN jsonb_build_array(warm_up, jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(work_step)), cool_down)
        WHEN kind = 'race' THEN jsonb_build_array(jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(work_step)))
        WHEN kind = 'long_finish' THEN jsonb_build_array(jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(steady_step, finish_step)))
        WHEN kind = 'easy_strides' THEN jsonb_build_array(jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(steady_step)), strides)
        ELSE jsonb_build_array(jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(steady_step)))
    END)),
    CASE kind
        WHEN 'time_trial' THEN 'Time trial 5K'
        WHEN 'tempo' THEN '3×10 min'
        WHEN 'intervals' THEN '4×4 min'
        WHEN 'race_pace' THEN CASE WHEN i = 15 THEN '3×1 km at goal pace' ELSE '3×3 km at goal pace' END
        WHEN 'race' THEN 'Half marathon'
        WHEN 'long' THEN 'Long run ' || trim_scale(distance_km) || ' km'
        WHEN 'long_finish' THEN 'Long run ' || trim_scale(distance_km) || ' km, last 3 km at goal pace'
        WHEN 'easy_strides' THEN 'Easy ' || trim_scale(distance_km) || ' km + strides'
        WHEN 'easy' THEN 'Easy ' || trim_scale(distance_km) || ' km'
        ELSE CASE WHEN slot = 2 THEN 'Recovery 40 min' ELSE 'Recovery 30 min' END
    END,
    CASE WHEN tm THEN 'Treadmill, 1% incline. ' ELSE '' END || CASE kind
        WHEN 'time_trial' THEN '2 km easy. 5 km all-out, aiming for 4:28/km. 1.5 km easy.'
        WHEN 'tempo' THEN '2 km easy (≤ 152 bpm). 3 × 10 min at 158–166 bpm, 2 min easy jog. 1.5 km easy.'
        WHEN 'intervals' THEN '2 km easy (≤ 152 bpm). 4 × 4 min at 170–179 bpm, 3 min easy jog. 1.5 km easy.'
        WHEN 'race_pace' THEN CASE WHEN i = 15
            THEN '2 km easy. 3 × 1 km at 4:59/km, 2 min easy jog. 1.5 km easy.'
            ELSE '2 km easy. 3 × 3 km at 4:59/km, 3 min easy jog. 1.5 km easy.' END
        WHEN 'race' THEN 'Race day: 21.1 km, goal 1:45:00 (4:59/km).'
        WHEN 'long_finish' THEN 'Easy (≤ 152 bpm), then the last 3 km at 4:59/km.'
        WHEN 'easy_strides' THEN 'Easy (≤ 152 bpm). Then 6 × 20 s strides, 40 s easy between.'
        WHEN 'recovery' THEN 'Very easy (≤ 152 bpm).'
        ELSE 'Easy (≤ 152 bpm).'
    END,
    status,
    CASE WHEN status = 'completed' THEN 9200000000 + i * 10 + slot END,
    CASE WHEN status = 'completed' THEN jsonb_build_object(
        'distance_km', round(distance_km * 1.02, 2),
        'moving_seconds', round(distance_km * 1.02 * CASE WHEN intensity = 'easy' THEN 345 ELSE 305 END)::int,
        'pace_s_per_km', CASE WHEN intensity = 'easy' THEN 345 ELSE 305 END,
        'avg_hr', CASE WHEN intensity = 'easy' THEN 146 ELSE 161 END,
        'flags', '[]'::jsonb) END,
    'generator'
FROM built
ON CONFLICT (user_id, week_start, slot) DO NOTHING;

-- Wave 3 (R27). This week's 3×10, as the owner's structured session laps it (spike §8): warm-up, three
-- 10-minute reps each split by the 1 km auto-lap, 2-minute recoveries, cool-down, the stop lap.
INSERT INTO public.garmin_activity_laps
    (user_id, garmin_activity_id, lap_index, duration_seconds, moving_seconds, distance_m, avg_speed_mps,
     avg_hr, max_hr, avg_cadence, intensity_type, wkt_step_index, raw, fetched_at)
SELECT '11111111-1111-4111-8111-111111111111', 9200000061, l.lap_index, l.seconds, l.seconds, l.metres,
       round(l.metres / l.seconds, 3), l.hr, l.max_hr, 172, l.kind, l.step, '{}'::jsonb, now()
FROM (VALUES
    (1, 456, 1000, 130, 145, 'WARMUP', 0), (2, 444, 870, 140, 155, 'WARMUP', 0),
    (3, 319, 1000, 158, 163, 'ACTIVE', 1), (4, 281, 830, 163, 165, 'ACTIVE', 1), (5, 120, 180, 145, 163, 'RECOVERY', 2),
    (6, 347, 1000, 158, 164, 'ACTIVE', 1), (7, 253, 710, 164, 166, 'ACTIVE', 1), (8, 120, 170, 145, 164, 'RECOVERY', 2),
    (9, 376, 1000, 159, 164, 'ACTIVE', 1), (10, 224, 580, 164, 165, 'ACTIVE', 1), (11, 120, 160, 145, 164, 'RECOVERY', 2),
    (12, 559, 1000, 135, 150, 'COOLDOWN', 4), (13, 141, 190, 125, 130, 'COOLDOWN', 4), (14, 1, 3, 125, 125, 'ACTIVE', NULL)
) AS l(lap_index, seconds, metres, hr, max_hr, kind, step)
ON CONFLICT (user_id, garmin_activity_id, lap_index) DO NOTHING;

-- Last week's long run, 11.73 km in 1 km auto-laps: no shape, no structure (§7.3).
INSERT INTO public.garmin_activity_laps
    (user_id, garmin_activity_id, lap_index, duration_seconds, moving_seconds, distance_m, avg_speed_mps,
     avg_hr, max_hr, avg_cadence, raw, fetched_at)
SELECT '11111111-1111-4111-8111-111111111111', 9200000052, n,
       CASE WHEN n = 12 THEN 252 ELSE 345 END, CASE WHEN n = 12 THEN 252 ELSE 345 END,
       CASE WHEN n = 12 THEN 730 ELSE 1000 END, CASE WHEN n = 12 THEN 2.897 ELSE 2.899 END,
       140 + n, 148 + n, 166, '{}'::jsonb, now()
FROM generate_series(1, 12) AS n
ON CONFLICT (user_id, garmin_activity_id, lap_index) DO NOTHING;

-- The 3×10's signals, as the review wrote them (R10).
UPDATE public.running_workouts
SET actual = actual || '{"flags": ["quality_strong"], "pace_at_hr": 358, "work_source": "structure", "softened": false}'::jsonb
WHERE user_id = '11111111-1111-4111-8111-111111111111' AND garmin_activity_id = 9200000061;

-- This week's long run, eased to 10 km by the review (R14): a plain long run, source review.
UPDATE public.running_workouts
SET distance_km = 10.0, est_minutes = 62, title = 'Long run 10 km', source = 'review',
    structure = jsonb_set(structure, '{segments,0,steps,0,distance_m}', '10000'::jsonb)
WHERE user_id = '11111111-1111-4111-8111-111111111111'
  AND plan_id = 'e1000000-0000-4000-8000-000000000001'
  AND week_start = date_trunc('week', CURRENT_DATE)::date AND slot = 2 AND status = 'planned' AND source = 'generator';

-- Treadmill belt speeds §10: this week's long run, on the treadmill, is scheduled today and has no
-- run yet, so its Belt speeds form saves without applying (Saved). This week's 3×10 (slot 1) is the
-- applied case: its Monday run already carries structured laps. Its review predates belt speeds,
-- so the smoke test enters them.
INSERT INTO public.planned_sessions
    (id, user_id, activity_type_id, planned_date, planned_time, duration_minutes, title, notes, intensity, source, running_workout_id)
SELECT 'b0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000005',
       CURRENT_DATE, '18:00', w.est_minutes, w.title, w.notes, 'easy', 'agent', w.id
FROM public.running_workouts w
WHERE w.user_id = '11111111-1111-4111-8111-111111111111'
  AND w.week_start = date_trunc('week', CURRENT_DATE)::date AND w.slot = 2
ON CONFLICT (id) DO NOTHING;

-- Today's review: done, describing the 3×10 and the ease. The match step is stored but not shown (R22).
INSERT INTO public.running_reviews (user_id, run_date, status, activities, applied, summary, model, input_tokens, output_tokens, started_at, finished_at)
SELECT '11111111-1111-4111-8111-111111111111', CURRENT_DATE, 'done', '[9200000061]'::jsonb,
       jsonb_build_array(
           jsonb_build_object('step', 'match', 'garmin_activity_id', 9200000061, 'workout_id', q.id, 'via', 'week'),
           jsonb_build_object('step', 'op', 'op', 'ease_workout', 'workout_id', l.id, 'to', 'shorter', 'from_title', 'Long run 12 km',
               'distance_km', 10, 'week_start', to_char(date_trunc('week', CURRENT_DATE), 'YYYY-MM-DD'), 'scheduled', NULL)),
       'A steady 3×10: your second-half HR stayed inside the band and you held the pace a little quicker than your recent sessions. Your legs have three hard weeks in them, so this week''s long run is shorter.',
       'claude-opus-5-5', 9000, 400, now(), now()
FROM public.running_workouts q, public.running_workouts l
WHERE q.user_id = '11111111-1111-4111-8111-111111111111' AND q.week_start = date_trunc('week', CURRENT_DATE)::date AND q.slot = 1
  AND l.user_id = '11111111-1111-4111-8111-111111111111' AND l.week_start = date_trunc('week', CURRENT_DATE)::date AND l.slot = 2
  AND NOT EXISTS (SELECT 1 FROM public.running_reviews r WHERE r.user_id = '11111111-1111-4111-8111-111111111111');

-- Wave 3 R3: the seed's missed workout is history, already reviewed (the migration's backfill ran before the seed).
UPDATE public.running_workouts
SET reviewed_at = now()
WHERE user_id = '11111111-1111-4111-8111-111111111111' AND status = 'missed' AND reviewed_at IS NULL;

DROP TABLE seed_running_week;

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

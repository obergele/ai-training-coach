-- RLS intent: this migration changes no policy and adds none. It restores the
-- table-level ACL that nine pre-CLI tables never got in a migration, so that
-- the ownership policies already on them can be reached at all — Postgres
-- checks the table ACL before it evaluates row security, so a table with no
-- grant is closed to everyone regardless of what its policies say.
--
-- The intent per role, because they are not the same:
--
--   * authenticated — no widening. Every one of the seven owned tables keeps
--     its four existing ownership policies (auth.uid() = user_id, on SELECT/
--     INSERT/UPDATE/DELETE) and authenticated does not bypass RLS, so a user
--     still reaches exactly their own rows and nothing else. The two shared
--     lookup tables get SELECT only, matching their single view-only policy.
--
--   * service_role — a real widening, and the reason this migration is the one
--     in this wave that most needs this header. service_role has
--     rolbypassrls = true, so no policy is ever evaluated for it: on these
--     tables the ACL below is not a restatement of a restriction, it IS the
--     only restriction. After this migration service_role can read and write
--     every user's rows on these tables unconditionally. That is intended and
--     matches sessions/activity_types, but it is not a no-op — see the per-
--     table note below.
--
--   * anon — nothing, anywhere in this file. 20260820010000_privacy_hardening
--     .sql exists to keep it that way, and src/utils/ownership-rls.test.ts
--     asserts it against a real database.

-- Nine tables predate the CLI workflow, exactly like activity_types did in
-- 20260819020000_competition_foundation.sql and sessions did in
-- 20260819035000_sessions_dml_grant.sql: this project's local config leaves
-- auto_expose_new_tables unset, so a table created before the CLI managed
-- migrations carries no DML grant for any API role on a fresh local
-- database. Production already holds these privileges — every one of these
-- features (weight logging, gym/home workouts, the Weekly Planner, its
-- Google Calendar integration) is live and in daily use in production
-- today, which it could not be without the historical dashboard-era grant.
--
-- Confirmed empirically against the freshly-reset local database, not
-- inferred from test failures: `information_schema.role_table_grants` for
-- `authenticated` and `service_role` across all ten owned tables plus the
-- two shared lookup tables shows only REFERENCES, TRIGGER, TRUNCATE — no
-- SELECT/INSERT/UPDATE/DELETE — on nine of the twelve: weekly_goals,
-- weight_logs, gym_logs, home_logs, planned_sessions,
-- google_calendar_credentials, planner_settings, gym_exercises and
-- home_exercises. Only sessions, activity_types and profiles already carry
-- an explicit grant from an earlier migration. This is why
-- src/utils/ownership-rls.test.ts's positive "user A CAN read their own
-- rows" checks fail on those nine tables on a fresh `supabase db reset` —
-- not a policy gap, a missing table-level ACL that RLS never gets to run
-- against, since Postgres checks the table ACL before it evaluates row
-- security at all.
--
-- The two grants below are NOT equivalent, and must not be read as one
-- justification copy-pasted twice — see 20260819035000_sessions_dml_grant.sql
-- for the full reasoning, restated here per table group:
--
--   * authenticated has rolbypassrls = false, so every existing ownership
--     policy on these seven owned tables (auth.uid() = user_id, on select/
--     insert/update/delete) still applies after this grant. The ACL only
--     reopens what those policies already allow; a user still cannot touch
--     a row they don't own. This grant widens nothing beyond what RLS
--     already scoped to the row's owner.
--
--   * service_role has rolbypassrls = true, so RLS policies are never
--     evaluated for it at all. For service_role, this table ACL is not a
--     restatement of an existing restriction, it IS the only restriction:
--     before this grant, service_role could not touch these tables at all
--     (42501 on every statement); after it, service_role can read and
--     write every user's rows unconditionally, same as it already can on
--     sessions and activity_types. Intentional and narrow — service_role is
--     a server-only key, used here by migrations, integration tests and
--     future admin work, and never reaches a browser — but it is a real
--     widening of what that role could do, not a no-op.
--
-- `anon` gets nothing here, matching every other table in this schema —
-- confirmed to already hold no DML anywhere on this fresh database, and
-- 20260820010000_privacy_hardening.sql exists to keep it that way in
-- production too.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.weekly_goals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.weekly_goals TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.weight_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.weight_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gym_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gym_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.home_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.home_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.planned_sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.planned_sessions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.google_calendar_credentials TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.google_calendar_credentials TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.planner_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.planner_settings TO service_role;

-- gym_exercises and home_exercises are the odd two out: shared lookup
-- tables with exactly one RLS policy each ("Authenticated users can view
-- ..."), SELECT only — there is no INSERT/UPDATE/DELETE policy on either,
-- by design (feature 09/10's RLS intent: writable by nobody through the
-- API, managed via migrations). Granting only SELECT here matches that
-- policy shape exactly; granting the full DML set the way the owned tables
-- above get it would hand authenticated an ACL with no policy behind it for
-- writes, which RLS's default-deny would still block, but which is a wider
-- ACL than this schema needs anyone to hold. service_role needs SELECT too
-- — it is how ownership-rls.test.ts and future admin work resolve a valid
-- exercise_id when seeding a gym_logs/home_logs row.
GRANT SELECT ON public.gym_exercises TO authenticated;
GRANT SELECT ON public.gym_exercises TO service_role;
GRANT SELECT ON public.home_exercises TO authenticated;
GRANT SELECT ON public.home_exercises TO service_role;

-- planned_sessions.activity_type_id: ON DELETE CASCADE becomes NO ACTION (running plan spec §10.6;
-- Wave 5 plan, V6).
--
-- Why: deleting an activity type cascaded to its planned sessions, behind both reconciles' backs. Their
-- Google Calendar events and Garmin workouts were then left with no row to find them by. With NO ACTION,
-- an activity type that still has planned sessions cannot be deleted.
--
-- NO ACTION, not RESTRICT: deleting an account cascades from auth.users to both activity_types and
-- planned_sessions in one statement. NO ACTION is checked at the end of that statement, after every
-- cascade has run, so deleting an account still works. RESTRICT is checked as soon as the activity_types
-- cascade reaches a row, and could refuse it depending on the order the cascades run in.
--
-- RLS intent: unchanged. planned_sessions keeps its four ownership policies (auth.uid() = user_id); this
-- migration touches only the foreign key.
--
-- Idempotent, and one statement: the constraint is dropped if present and added again in a single
-- ALTER TABLE, so the two cannot be separated, whatever applies the file: no moment exists with the old
-- key gone and the new one not yet there (Wave 5, final review).

ALTER TABLE public.planned_sessions
    DROP CONSTRAINT IF EXISTS planned_sessions_activity_type_id_fkey,
    ADD CONSTRAINT planned_sessions_activity_type_id_fkey
        FOREIGN KEY (activity_type_id) REFERENCES public.activity_types(id) ON DELETE NO ACTION;

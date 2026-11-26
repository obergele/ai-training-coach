-- garmin_activity_laps: the lap's average speed in two more units, derived
-- from avg_speed_mps (Garmin's `averageSpeed`: lap distance over elapsed lap
-- time, stops included).
--
--   avg_speed_kmh    avg_speed_mps * 3.6, two decimals.
--   avg_pace_per_km  time per kilometre as an interval rounded to the whole
--                    second (3.03 m/s -> 00:05:30). NULL when the speed is
--                    NULL or zero: a lap that did not move has no pace.
--
-- Both are STORED generated columns, so they can never disagree with
-- avg_speed_mps, existing rows are filled when the column is added, and no
-- writer changes: the lap sync's upsert names only the columns it sets, and
-- Postgres rejects an explicit value for a generated column.
--
-- avg_speed_kmh fits NUMERIC(6, 2) for every value avg_speed_mps NUMERIC(6, 3)
-- can hold (999.999 m/s -> 3600.00 km/h), so the generated value can never
-- overflow and fail a lap insert.
--
-- RLS intent: unchanged. These are two columns on an existing table whose
-- ownership policies (20261119000000_garmin_activity_laps.sql) already cover
-- every row; no new table, policy or grant.

ALTER TABLE public.garmin_activity_laps
    ADD COLUMN IF NOT EXISTS avg_speed_kmh NUMERIC(6, 2)
        GENERATED ALWAYS AS (round(avg_speed_mps * 3.6, 2)) STORED;

ALTER TABLE public.garmin_activity_laps
    ADD COLUMN IF NOT EXISTS avg_pace_per_km INTERVAL
        GENERATED ALWAYS AS (
            CASE WHEN avg_speed_mps > 0
                THEN make_interval(secs => round(1000 / avg_speed_mps)::double precision)
            END
        ) STORED;

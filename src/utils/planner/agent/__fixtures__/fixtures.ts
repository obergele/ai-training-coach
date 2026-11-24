import type { AgentPlan, BriefInputs, MetricsInput, PlanRow, PlannerClock, ProposedSession, RunWorkoutInput, RunningInput } from '../types'

/**
 * Shared Track A test data. Tuesday 6 October 2026, 09:00 in Helsinki
 * (06:00Z, EEST). The window runs Tuesday 6 to Monday 12 October; the
 * athlete's Tuesday tennis practice falls on day one.
 */

export const RUN = '00000000-0000-4000-8000-0000000000a1'
export const GYM = '00000000-0000-4000-8000-0000000000a2'
export const TENNIS = '00000000-0000-4000-8000-0000000000a3'
export const TREADMILL = '00000000-0000-4000-8000-0000000000a4'

export const CLOCK: PlannerClock = { today: '2026-10-06', localTime: '09:00', timezone: 'Europe/Helsinki' }

export function planRow(overrides: Partial<PlanRow> = {}): PlanRow {
    return {
        id: 'row-1',
        activity_type_id: RUN,
        planned_date: '2026-10-07',
        planned_time: '07:00:00',
        duration_minutes: 45,
        title: 'Easy run',
        notes: 'Zone 2, conversational.',
        intensity: 'easy',
        source: 'agent',
        status: 'planned',
        google_event_id: null,
        updated_at: '2026-10-05T05:00:00+00:00',
        google_synced_at: null,
        running_workout_id: null,
        ...overrides,
    }
}

export function proposed(overrides: Partial<ProposedSession> = {}): ProposedSession {
    return {
        date: '2026-10-07',
        activity_type_id: RUN,
        start_time: '07:00',
        duration_minutes: 45,
        title: 'Easy run',
        intensity: 'easy',
        notes: 'Zone 2, conversational.',
        running_workout_id: null,
        ...overrides,
    }
}

export function agentPlan(plan: ProposedSession[] = [proposed()]): AgentPlan {
    return {
        plan,
        today: { headline: 'Easy day', guidance: 'HRV is below your weekly average; keep it light.' },
        push: { title: 'Easy day', body: 'Mobility only today; tennis tonight.' },
        changes: 'No changes.',
        rationale: 'Readiness dipped overnight, so the week starts gently.',
    }
}

export function metric(date: string, overrides: Partial<MetricsInput> = {}): MetricsInput {
    return {
        date,
        resting_hr: 46,
        hrv_last_night: 52,
        hrv_weekly_avg: 55,
        hrv_status: 'BALANCED',
        sleep_score: 78,
        sleep_minutes: 440,
        body_battery_wake: 72,
        stress_avg: 28,
        training_readiness: null,
        training_status: 'PRODUCTIVE_1',
        acute_load: 310,
        load_ratio: 0.95,
        vo2max: 51.2,
        steps: 8200,
        ...overrides,
    }
}

export function baseInputs(overrides: Partial<BriefInputs> = {}): BriefInputs {
    return {
        clock: CLOCK,
        profile: {
            timezone: 'Europe/Helsinki',
            coach_notes: 'Three runs a week: short easy, intervals, long easy.',
            weekly_targets: [
                { activity_type_id: RUN, per_week: 3 },
                { activity_type_id: GYM, per_week: 1 },
            ],
            commitments: [
                { activity_type_id: TENNIS, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' },
            ],
        },
        timeframe: { start: '06:00', end: '21:00' },
        metrics: [
            metric('2026-09-28'), // outside the seven readiness days: dropped
            metric('2026-10-06', { hrv_last_night: 41, hrv_status: 'LOW' }),
            metric('2026-10-05', { sleep_score: null, sleep_minutes: null }), // watch off: nulls stay nulls
        ],
        garminActivities: [
            { started_at: '2026-10-04T15:00:00Z', sport: 'running', duration_minutes: 50, distance_km: 9.1, avg_hr: 148, aerobic_te: 3.1, anaerobic_te: 0.4, training_load: 95 },
            { started_at: '2026-09-20T15:00:00Z', sport: 'running', duration_minutes: 40, distance_km: 7, avg_hr: 140, aerobic_te: 2.8, anaerobic_te: 0.1, training_load: 70 },
        ],
        sessions: [
            { date: '2026-10-03', activity_type_id: GYM, duration_minutes: 60, distance_km: null, aerobic_te: null, anaerobic_te: null, load: 40 },
        ],
        gymLogs: [
            { completed_at: '2026-10-03T14:00:00Z', exercise_name: 'Squat', exercise_type: 'sets_reps_kg', sets: 3, reps: 8, weight_kg: 60, duration_seconds: null },
            { completed_at: '2026-10-03T14:10:00Z', exercise_name: 'Squat', exercise_type: 'sets_reps_kg', sets: 2, reps: 5, weight_kg: 70, duration_seconds: null },
            { completed_at: '2026-10-03T14:30:00Z', exercise_name: 'Plank', exercise_type: 'sets_time', sets: 3, reps: null, weight_kg: null, duration_seconds: 45 },
        ],
        weights: [
            { date: '2026-09-01', weight_kg: 75.1, muscle_mass_kg: 35.2, body_fat_mass_kg: 11.4 },
            { date: '2026-09-08', weight_kg: 74.8, muscle_mass_kg: null, body_fat_mass_kg: null },
            { date: '2026-09-15', weight_kg: 74.9, muscle_mass_kg: 35.4, body_fat_mass_kg: 11.1 },
            { date: '2026-09-22', weight_kg: 74.6, muscle_mass_kg: 35.5, body_fat_mass_kg: 10.9 },
            { date: '2026-09-29', weight_kg: 74.4, muscle_mass_kg: 35.5, body_fat_mass_kg: 10.8 },
        ],
        planRows: [
            planRow({ id: 'row-1' }),
            planRow({
                id: 'row-c',
                activity_type_id: TENNIS,
                planned_date: '2026-10-06',
                planned_time: '18:00:00',
                duration_minutes: 90,
                title: 'Tennis practice',
                notes: null,
                intensity: null,
                source: 'commitment',
            }),
        ],
        busy: [
            { start: '2026-10-08T12:00:00', end: '2026-10-08T13:00:00', eventId: 'evt-meeting' },
            { start: '2026-10-07T07:00:00', end: '2026-10-07T07:45:00', eventId: 'evt-own' },
        ],
        ownEventIds: ['evt-own'],
        activityTypes: [
            { id: TENNIS, name: 'Tennis', category: 'TENNIS' },
            { id: RUN, name: 'Run', category: 'RUN' },
            { id: GYM, name: 'Gym', category: 'GYM' },
        ],
        running: null,
        ...overrides,
    }
}

/** The long run of the week of Monday 5 October, as the generator writes one (running plan spec §6.8). */
export function runWorkout(overrides: Partial<RunWorkoutInput> = {}): RunWorkoutInput {
    return {
        id: 'w-long',
        week_start: '2026-10-05',
        slot: 2,
        phase: 'base',
        environment: 'outdoor',
        kind: 'long',
        intensity: 'easy',
        est_minutes: 75,
        title: 'Long run 12 km',
        notes: '12 km easy at 5:30–6:12/km (≤ 150 bpm).',
        structure: { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 12000, hr_max: 150, pace_s_per_km: [330, 372] }] }] },
        status: 'planned',
        ...overrides,
    }
}

const warmUp = { label: 'Warm-up' as const, steps: [{ kind: 'warmup' as const, distance_m: 2000, hr_max: 150 }] }
const coolDown = { label: 'Cool-down' as const, steps: [{ kind: 'cooldown' as const, distance_m: 1500, hr_max: 150 }] }

/** This week's 3×10, long run and (done) easy run, and next week's 4×4. */
export function runningInput(overrides: Partial<RunningInput> = {}): RunningInput {
    return {
        race_date: null,
        lthr: 172,
        workouts: [
            runWorkout({
                id: 'w-tempo', slot: 1, kind: 'tempo', intensity: 'moderate', est_minutes: 55, title: '3×10 min',
                notes: '2 km easy (≤ 150 bpm). 3 × 10 min at 158–166 bpm, 2 min easy jog. 1.5 km easy. Guide pace: 4:41/km.',
                structure: { segments: [warmUp, { label: 'Main', repeat: 3, steps: [{ kind: 'work', seconds: 600, hr_range: [158, 166], pace_s_per_km: [281, 281] }, { kind: 'recover', seconds: 120 }] }, coolDown] },
            }),
            runWorkout(),
            runWorkout({ id: 'w-easy', slot: 3, kind: 'easy_strides', est_minutes: 45, title: 'Easy 7 km + strides', status: 'completed' }),
            runWorkout({
                id: 'w-intervals', week_start: '2026-10-12', slot: 1, kind: 'intervals', intensity: 'hard', est_minutes: 50, title: '4×4 min',
                notes: '2 km easy (≤ 150 bpm). 4 × 4 min at 170–179 bpm, 3 min easy jog. 1.5 km easy.',
                structure: { segments: [warmUp, { label: 'Main', repeat: 4, steps: [{ kind: 'work', seconds: 240, hr_range: [170, 179], pace_s_per_km: [263, 263] }, { kind: 'recover', seconds: 180 }] }, coolDown] },
            }),
        ],
        lastReview: 'The long run held its HR cap; nothing to change.',
        ...overrides,
    }
}

import type { AgentPlan, BriefInputs, MetricsInput, PlanRow, PlannerClock, ProposedSession } from '../types'

/**
 * Shared Track A test data. Tuesday 6 October 2026, 09:00 in Helsinki
 * (06:00Z, EEST). The window runs Tuesday 6 to Monday 12 October; the
 * athlete's Tuesday tennis practice falls on day one.
 */

export const RUN = '00000000-0000-4000-8000-0000000000a1'
export const GYM = '00000000-0000-4000-8000-0000000000a2'
export const TENNIS = '00000000-0000-4000-8000-0000000000a3'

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

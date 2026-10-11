import type { GymExercise } from '@/app/gym/page'

/** A gym exercise for component tests: Squats, never done, unless overridden. */
export function makeGymExercise(overrides: Partial<GymExercise> = {}): GymExercise {
    return {
        id: 'ex-1',
        name: 'Squats',
        exercise_type: 'sets_reps_kg',
        default_sets: 3,
        default_reps: 6,
        default_weight_kg: 80,
        default_duration_seconds: null,
        sort_order: 18,
        last_completed_at: null,
        last_sets: null,
        last_reps: null,
        last_weight_kg: null,
        last_duration_seconds: null,
        ...overrides,
    }
}

/** The `last_*` fields of an exercise last done on 1 October. */
export function lastDone(
    sets: number,
    reps: number | null,
    weightKg: number | null,
    durationSeconds: number | null = null,
): Partial<GymExercise> {
    return {
        last_completed_at: '2026-10-01T17:00:00.000Z',
        last_sets: sets,
        last_reps: reps,
        last_weight_kg: weightKg,
        last_duration_seconds: durationSeconds,
    }
}

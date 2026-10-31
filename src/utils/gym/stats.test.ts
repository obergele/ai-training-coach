import { describe, it, expect } from 'vitest'
import {
    bucketLabel,
    loggedExercises,
    mostRecentlyLogged,
    rangeStart,
    repMaxSeries,
    volumeSeries,
    type StatLog,
} from './stats'

/** A local wall-clock time, as the browser would see it, in ISO form. */
function at(y: number, m: number, d: number, h = 17, min = 0): string {
    return new Date(y, m - 1, d, h, min).toISOString()
}

function local(y: number, m: number, d: number): number {
    return new Date(y, m - 1, d).getTime()
}

function log(completed_at: string, sets: number | null, reps: number | null, weight_kg: number | null): StatLog {
    return { completed_at, sets, reps, weight_kg }
}

describe('rangeStart', () => {
    const now = new Date(2026, 9, 31, 12) // Saturday 2026-10-31

    it('is open-ended for All', () => {
        expect(rangeStart('all', 'day', now)).toBeNull()
    })

    it('goes back the timeframe, to the start of that day', () => {
        expect(rangeStart('1Y', 'day', now)?.getTime()).toBe(local(2025, 10, 31))
    })

    // Snapping back keeps the first bar a whole period: 3M by month is three
    // full months plus the current one.
    it('snaps back to the start of the first month', () => {
        expect(rangeStart('3M', 'month', now)?.getTime()).toBe(local(2026, 7, 1))
    })

    it('snaps back to the Monday of the first ISO week', () => {
        // 2026-09-30 is a Wednesday.
        expect(rangeStart('1M', 'week', now)?.getTime()).toBe(local(2026, 9, 28))
    })

    it('snaps back to the first of January for yearly grouping', () => {
        expect(rangeStart('6M', 'year', now)?.getTime()).toBe(local(2026, 1, 1))
    })
})

describe('repMaxSeries', () => {
    it('plots each day at its best estimated 1RM, with the set it came from', () => {
        // Wathen: 3×6 @ 80 kg ≈ 96.3 kg beats 3×10 @ 70 kg ≈ 94.3 kg.
        const points = repMaxSeries(
            [log(at(2026, 10, 5), 3, 10, 70), log(at(2026, 10, 5, 18), 3, 6, 80)],
            null,
        )

        expect(points).toEqual([
            { ts: local(2026, 10, 5), oneRepMax: 96.3, sets: 3, reps: 6, weightKg: 80 },
        ])
    })

    it('puts days in date order', () => {
        const points = repMaxSeries(
            [log(at(2026, 10, 12), 3, 6, 85), log(at(2026, 10, 5), 3, 6, 80)],
            null,
        )

        expect(points.map((p) => p.ts)).toEqual([local(2026, 10, 5), local(2026, 10, 12)])
    })

    it('groups by local calendar day, early morning and late evening alike', () => {
        const points = repMaxSeries(
            [log(at(2026, 10, 5, 0, 30), 3, 6, 80), log(at(2026, 10, 5, 23, 30), 3, 6, 82)],
            null,
        )

        expect(points).toHaveLength(1)
        expect(points[0].weightKg).toBe(82)
    })

    it('leaves out 0 kg and weightless logs, which have no 1RM', () => {
        const points = repMaxSeries(
            [log(at(2026, 10, 5), 3, 12, 0), log(at(2026, 10, 6), 3, 12, null), log(at(2026, 10, 7), 3, 6, 80)],
            null,
        )

        expect(points.map((p) => p.ts)).toEqual([local(2026, 10, 7)])
    })

    it('leaves out logs missing sets or reps', () => {
        const points = repMaxSeries([log(at(2026, 10, 5), null, 6, 80), log(at(2026, 10, 6), 3, null, 80)], null)

        expect(points).toEqual([])
    })

    it('leaves out logs before the range start', () => {
        const points = repMaxSeries(
            [log(at(2026, 10, 4, 23), 3, 6, 80), log(at(2026, 10, 5, 8), 3, 6, 82)],
            new Date(2026, 9, 5),
        )

        expect(points.map((p) => p.weightKg)).toEqual([82])
    })
})

describe('volumeSeries', () => {
    const now = new Date(2026, 9, 31, 12)
    // ISO weeks starting Mondays 2026-10-05, 12, 19 and 26.
    const start = new Date(2026, 9, 5)

    it('totals rep count as sets × reps over the period', () => {
        const points = volumeSeries(
            [log(at(2026, 10, 5), 3, 10, 50), log(at(2026, 10, 7), 2, 8, 60)],
            { start, now, bucket: 'week', metric: 'reps' },
        )

        expect(points[0]).toEqual({ ts: local(2026, 10, 5), value: 46 })
    })

    it('totals volume as sets × reps × kg over the period', () => {
        const points = volumeSeries(
            [log(at(2026, 10, 5), 3, 10, 50), log(at(2026, 10, 7), 2, 8, 60)],
            { start, now, bucket: 'week', metric: 'volume' },
        )

        expect(points[0].value).toBe(2460)
    })

    it('averages weight across the period’s logs, to one decimal', () => {
        const points = volumeSeries(
            [log(at(2026, 10, 5), 3, 10, 50), log(at(2026, 10, 6), 3, 10, 52.5), log(at(2026, 10, 7), 3, 10, 55.25)],
            { start, now, bucket: 'week', metric: 'weight' },
        )

        expect(points[0].value).toBe(52.6)
    })

    it('counts 0 kg logs toward rep count and volume but not the weight average', () => {
        const logs = [log(at(2026, 10, 5), 3, 10, 50), log(at(2026, 10, 6), 3, 12, 0)]

        expect(volumeSeries(logs, { start, now, bucket: 'week', metric: 'reps' })[0].value).toBe(66)
        expect(volumeSeries(logs, { start, now, bucket: 'week', metric: 'volume' })[0].value).toBe(1500)
        expect(volumeSeries(logs, { start, now, bucket: 'week', metric: 'weight' })[0].value).toBe(50)
    })

    it('has a slot for every period up to now, empty where nothing was logged', () => {
        const points = volumeSeries(
            [log(at(2026, 10, 6), 3, 10, 50), log(at(2026, 10, 20), 3, 10, 50)],
            { start, now, bucket: 'week', metric: 'reps' },
        )

        expect(points).toEqual([
            { ts: local(2026, 10, 5), value: 30 },
            { ts: local(2026, 10, 12), value: null },
            { ts: local(2026, 10, 19), value: 30 },
            { ts: local(2026, 10, 26), value: null },
        ])
    })

    it('starts at the first logged period when the range is open-ended', () => {
        const points = volumeSeries(
            [log(at(2026, 8, 14), 3, 10, 50)],
            { start: null, now, bucket: 'month', metric: 'reps' },
        )

        expect(points.map((p) => p.ts)).toEqual([
            local(2026, 8, 1),
            local(2026, 9, 1),
            local(2026, 10, 1),
        ])
    })

    it('groups by local calendar day', () => {
        const points = volumeSeries(
            [log(at(2026, 10, 30, 0, 30), 1, 10, 50), log(at(2026, 10, 30, 23, 30), 1, 10, 50)],
            { start: new Date(2026, 9, 30), now, bucket: 'day', metric: 'reps' },
        )

        expect(points).toEqual([
            { ts: local(2026, 10, 30), value: 20 },
            { ts: local(2026, 10, 31), value: null },
        ])
    })

    it('groups by year', () => {
        const points = volumeSeries(
            [log(at(2025, 3, 1), 1, 10, 50), log(at(2026, 3, 1), 1, 10, 50), log(at(2026, 9, 1), 1, 10, 50)],
            { start: null, now, bucket: 'year', metric: 'reps' },
        )

        expect(points).toEqual([
            { ts: local(2025, 1, 1), value: 10 },
            { ts: local(2026, 1, 1), value: 20 },
        ])
    })

    it('is empty when no period in range has a value, so the chart can say so', () => {
        expect(volumeSeries([], { start, now, bucket: 'week', metric: 'reps' })).toEqual([])
        expect(
            volumeSeries([log(at(2026, 10, 6), 3, 12, 0)], { start, now, bucket: 'week', metric: 'weight' }),
        ).toEqual([])
    })

    it('leaves out logs missing sets or reps, and logs before the start', () => {
        const points = volumeSeries(
            [log(at(2026, 10, 6), null, 10, 50), log(at(2026, 10, 6), 3, null, 50), log(at(2026, 10, 4), 3, 10, 50)],
            { start, now, bucket: 'week', metric: 'reps' },
        )

        expect(points).toEqual([])
    })
})

describe('bucketLabel', () => {
    const ts = local(2026, 10, 26)

    it('names each kind of period', () => {
        expect(bucketLabel(ts, 'day')).toBe('Oct 26, 2026')
        expect(bucketLabel(ts, 'week')).toBe('Week 44, 2026')
        expect(bucketLabel(local(2026, 10, 1), 'month')).toBe('Oct 2026')
        expect(bucketLabel(local(2026, 1, 1), 'year')).toBe('2026')
    })

    it('names a week by its ISO year, which can differ from the calendar year', () => {
        // Monday 2026-12-28 starts ISO week 2026-W53, which runs into 2027.
        expect(bucketLabel(local(2026, 12, 28), 'week')).toBe('Week 53, 2026')
        // Monday 2024-12-30 starts ISO week 2025-W01.
        expect(bucketLabel(local(2024, 12, 30), 'week')).toBe('Week 1, 2025')
    })
})

describe('loggedExercises', () => {
    it('keeps only exercises with at least one log, in the order given', () => {
        const exercises = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
        const logs = [{ exercise_id: 'c' }, { exercise_id: 'a' }]

        expect(loggedExercises(exercises, logs)).toEqual([{ id: 'a' }, { id: 'c' }])
    })
})

describe('mostRecentlyLogged', () => {
    it('is the exercise of the latest log', () => {
        expect(
            mostRecentlyLogged([
                { exercise_id: 'a', completed_at: at(2026, 10, 5) },
                { exercise_id: 'b', completed_at: at(2026, 10, 20) },
                { exercise_id: 'c', completed_at: at(2026, 10, 12) },
            ]),
        ).toBe('b')
    })

    it('is null with no logs', () => {
        expect(mostRecentlyLogged([])).toBeNull()
    })
})

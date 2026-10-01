import { describe, it, expect } from 'vitest'
import { orderGymExercises, daysBetweenDates, type RotatableExercise } from './rotation'

function makeExercise(
    id: string,
    sortOrder: number,
    lastCompletedAt: string | null,
): RotatableExercise {
    return { id, sort_order: sortOrder, last_completed_at: lastCompletedAt }
}

// Small deterministic LCG so identical seeds yield identical draw sequences.
function seededRng(seed: number): () => number {
    let s = seed >>> 0
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0
        return s / 4294967296
    }
}

// Within 14 days of every date used by the group-ordering tests below.
const JULY_NOW = '2026-07-14T20:00:00.000Z'

describe('orderGymExercises - group ordering', () => {
    it('puts never-done exercises first, in sort_order', () => {
        const exercises = [
            makeExercise('done', 0, '2026-07-10T10:00:00.000Z'),
            makeExercise('new-b', 2, null),
            makeExercise('new-a', 1, null),
        ]

        const ordered = orderGymExercises(exercises, seededRng(1), JULY_NOW)

        expect(ordered.map((e) => e.id)).toEqual(['new-a', 'new-b', 'done'])
    })

    it('orders date groups oldest first', () => {
        const exercises = [
            makeExercise('newest', 0, '2026-07-14T08:00:00.000Z'),
            makeExercise('oldest', 1, '2026-07-01T08:00:00.000Z'),
            makeExercise('middle', 2, '2026-07-07T08:00:00.000Z'),
        ]

        const ordered = orderGymExercises(exercises, seededRng(1), JULY_NOW)

        expect(ordered.map((e) => e.id)).toEqual(['oldest', 'middle', 'newest'])
    })

    it('groups by UTC calendar date, ignoring time of day', () => {
        const exercises = [
            makeExercise('evening', 0, '2026-07-10T21:30:00.000Z'),
            makeExercise('next-day', 1, '2026-07-11T06:00:00.000Z'),
            makeExercise('morning', 2, '2026-07-10T06:15:00.000Z'),
        ]

        const ordered = orderGymExercises(exercises, seededRng(1), JULY_NOW)

        // Both 2026-07-10 exercises come before the 2026-07-11 one, regardless
        // of their timestamps within the day.
        const ids = ordered.map((e) => e.id)
        expect(ids.indexOf('next-day')).toBe(2)
        expect(ids.slice(0, 2).sort()).toEqual(['evening', 'morning'])
    })

    it('shuffles same-date exercises instead of using timestamp order', () => {
        // 6 exercises all completed on the same date, at ascending times.
        const exercises = Array.from({ length: 6 }, (_, i) =>
            makeExercise(`ex-${i + 1}`, i, `2026-07-10T0${i + 1}:00:00.000Z`),
        )
        const timestampOrder = exercises.map((e) => e.id)

        // At least one seed must produce a non-timestamp order.
        const orders = [1, 2, 3, 4, 5].map((seed) =>
            orderGymExercises(exercises, seededRng(seed), JULY_NOW).map((e) => e.id),
        )

        expect(orders.some((order) => order.join() !== timestampOrder.join())).toBe(true)
        // Every draw is a permutation of the full group.
        for (const order of orders) {
            expect([...order].sort()).toEqual([...timestampOrder].sort())
        }
    })

    it('is deterministic for a given rng and does not mutate the input', () => {
        const exercises = [
            makeExercise('a', 0, '2026-07-10T10:00:00.000Z'),
            makeExercise('b', 1, '2026-07-10T11:00:00.000Z'),
            makeExercise('c', 2, '2026-07-10T12:00:00.000Z'),
        ]
        const snapshot = exercises.map((e) => e.id)

        const first = orderGymExercises(exercises, seededRng(42), JULY_NOW)
        const second = orderGymExercises(exercises, seededRng(42), JULY_NOW)

        expect(first.map((e) => e.id)).toEqual(second.map((e) => e.id))
        expect(exercises.map((e) => e.id)).toEqual(snapshot)
    })
})

describe('orderGymExercises - two-week stale group', () => {
    const NOW = '2026-10-01T09:00:00.000Z'
    // Spread out on purpose: seededRng's first draw is ~0.237 for every seed
    // from 1 to 10, so small consecutive seeds all make the same first swap.
    const SEEDS = [1, 1234, 98765, 424242, 7, 31337, 2026, 55555, 8675309, 100]

    function ordersFor(exercises: RotatableExercise[]): string[][] {
        return SEEDS.map((seed) =>
            orderGymExercises(exercises, seededRng(seed), NOW).map((e) => e.id),
        )
    }

    it('shuffles exercises last done 14+ days ago as one group, ignoring their dates', () => {
        const exercises = [
            makeExercise('60-days', 0, '2026-08-02T10:00:00.000Z'),
            makeExercise('30-days', 1, '2026-09-01T10:00:00.000Z'),
            makeExercise('20-days', 2, '2026-09-11T10:00:00.000Z'),
            makeExercise('15-days', 3, '2026-09-16T10:00:00.000Z'),
        ]
        const dateOrder = ['60-days', '30-days', '20-days', '15-days']

        const orders = ordersFor(exercises)

        expect(orders.some((order) => order.join() !== dateOrder.join())).toBe(true)
        for (const order of orders) {
            expect([...order].sort()).toEqual([...dateOrder].sort())
        }
    })

    it('counts an exercise done exactly 14 calendar days ago as stale, even under 14x24h', () => {
        const exercises = [
            makeExercise('30-days', 0, '2026-09-01T10:00:00.000Z'),
            // 2026-09-17 is 14 calendar days before 2026-10-01, but only ~13.4 days in hours.
            makeExercise('14-days', 1, '2026-09-17T23:30:00.000Z'),
        ]

        const orders = ordersFor(exercises)

        expect(orders.some((order) => order[0] === '14-days')).toBe(true)
    })

    it('keeps an exercise done 13 days ago out of the stale group', () => {
        const exercises = [
            makeExercise('13-days', 0, '2026-09-18T00:30:00.000Z'),
            makeExercise('30-days', 1, '2026-09-01T10:00:00.000Z'),
            makeExercise('20-days', 2, '2026-09-11T10:00:00.000Z'),
        ]

        for (const order of ordersFor(exercises)) {
            expect(order[2]).toBe('13-days')
        }
    })

    it('orders never-done first, then the stale group, then recent dates oldest first', () => {
        const exercises = [
            makeExercise('recent-2d', 0, '2026-09-29T10:00:00.000Z'),
            makeExercise('stale-a', 1, '2026-09-01T10:00:00.000Z'),
            makeExercise('new-b', 6, null),
            makeExercise('recent-9d', 2, '2026-09-22T10:00:00.000Z'),
            makeExercise('stale-b', 3, '2026-08-15T10:00:00.000Z'),
            makeExercise('new-a', 5, null),
            makeExercise('stale-c', 4, '2026-09-10T10:00:00.000Z'),
        ]

        for (const order of ordersFor(exercises)) {
            expect(order.slice(0, 2)).toEqual(['new-a', 'new-b'])
            expect(order.slice(2, 5).sort()).toEqual(['stale-a', 'stale-b', 'stale-c'])
            expect(order.slice(5)).toEqual(['recent-9d', 'recent-2d'])
        }
    })
})

describe('daysBetweenDates', () => {
    it('returns 0 for timestamps on the same UTC date', () => {
        expect(daysBetweenDates('2026-07-16T01:00:00.000Z', '2026-07-16T23:59:00.000Z')).toBe(0)
    })

    it('returns 1 for consecutive dates even when under 24h apart', () => {
        expect(daysBetweenDates('2026-07-15T23:00:00.000Z', '2026-07-16T01:00:00.000Z')).toBe(1)
    })

    it('handles month boundaries', () => {
        expect(daysBetweenDates('2026-06-30T12:00:00.000Z', '2026-07-02T12:00:00.000Z')).toBe(2)
    })
})

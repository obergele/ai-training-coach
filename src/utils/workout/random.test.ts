import { describe, it, expect } from 'vitest'
import { pickRandomExercises } from './random'

// Contract under test (not yet implemented):
// `pickRandomExercises(pool, count, opts?)` draws `count` distinct items
// (objects with an `id: string`) uniformly at random from `pool`.
// - Never mutates `pool`.
// - `opts.excludeId`: the item with this id is left out of the draw, but only
//   when enough other items remain to satisfy `count`
//   (pool.length - 1 >= count); otherwise the exclusion is ignored.
// - `opts.rng`: optional replacement for Math.random (returns [0, 1)) so the
//   draw is deterministic in tests.
// - If pool.length <= count, every pool item is returned.

interface Item {
    id: string
}

function makePool(n: number): Item[] {
    return Array.from({ length: n }, (_, i) => ({ id: `ex-${i + 1}` }))
}

// Small deterministic LCG so identical seeds yield identical draw sequences.
function seededRng(seed: number): () => number {
    let s = seed >>> 0
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0
        return s / 4294967296
    }
}

describe('pickRandomExercises - basic drawing', () => {
    it('returns the requested number of distinct pool items', () => {
        const pool = makePool(12)

        const picked = pickRandomExercises(pool, 3)

        expect(picked).toHaveLength(3)
        const ids = picked.map((p) => p.id)
        expect(new Set(ids).size).toBe(3)
        for (const id of ids) {
            expect(pool.some((p) => p.id === id)).toBe(true)
        }
    })

    it('returns the whole pool when it is smaller than the requested count', () => {
        const pool = makePool(2)

        const picked = pickRandomExercises(pool, 3)

        expect(picked.map((p) => p.id).sort()).toEqual(['ex-1', 'ex-2'])
    })

    it('returns an empty array for an empty pool', () => {
        expect(pickRandomExercises([], 3)).toEqual([])
    })

    it('returns an empty array when count is zero', () => {
        expect(pickRandomExercises(makePool(5), 0)).toEqual([])
    })

    it('does not mutate the input pool', () => {
        const pool = makePool(6)
        const snapshot = pool.map((p) => ({ ...p }))

        pickRandomExercises(pool, 3)

        expect(pool).toEqual(snapshot)
    })
})

describe('pickRandomExercises - exclusion of the just-completed exercise', () => {
    it('never draws the excluded exercise when enough others remain', () => {
        const pool = makePool(12)

        for (let i = 0; i < 50; i++) {
            const picked = pickRandomExercises(pool, 3, { excludeId: 'ex-5' })
            expect(picked.map((p) => p.id)).not.toContain('ex-5')
            expect(picked).toHaveLength(3)
        }
    })

    it('ignores the exclusion when it would leave too few exercises', () => {
        const pool = makePool(3)

        const picked = pickRandomExercises(pool, 3, { excludeId: 'ex-1' })

        expect(picked.map((p) => p.id).sort()).toEqual(['ex-1', 'ex-2', 'ex-3'])
    })
})

describe('pickRandomExercises - randomness', () => {
    it('is deterministic when an rng is injected', () => {
        const pool = makePool(12)

        const first = pickRandomExercises(pool, 3, { rng: seededRng(42) })
        const second = pickRandomExercises(pool, 3, { rng: seededRng(42) })

        expect(first).toEqual(second)
    })

    it('varies its selection across draws instead of picking a fixed subset', () => {
        const pool = makePool(12)
        const seen = new Set<string>()

        for (let i = 0; i < 100; i++) {
            for (const p of pickRandomExercises(pool, 3)) {
                seen.add(p.id)
            }
        }

        // 100 draws of 3 from 12 must reach beyond any fixed first-three
        // selection (chance of staying within 3 ids is astronomically small).
        expect(seen.size).toBeGreaterThan(3)
    })
})

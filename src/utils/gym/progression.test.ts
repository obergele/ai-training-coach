import { describe, it, expect } from 'vitest'
import {
    wathen1RM,
    repRangeFor,
    suggestProgression,
    compareToLast,
    formatSuggestion,
    formatComparison,
    nextDurationSeconds,
    type Comparison,
    type RepRange,
    type Suggestion,
} from './progression'

describe('wathen1RM', () => {
    it.each([
        [4, 1.128],
        [6, 1.2033],
        [8, 1.2767],
        [10, 1.3475],
        [12, 1.415],
        [20, 1.6446],
    ])('has the rep factor f(%i) = %f', (reps, factor) => {
        expect(wathen1RM(1, reps)).toBeCloseTo(factor, 4)
    })

    it('scales linearly with the weight', () => {
        expect(wathen1RM(80, 6)).toBeCloseTo(96.2645, 4)
    })
})

describe('repRangeFor', () => {
    it.each([
        [3, { min: 4, max: 8 }],
        [6, { min: 4, max: 8 }],
        [8, { min: 4, max: 8 }],
        [9, { min: 8, max: 12 }],
        [12, { min: 8, max: 12 }],
        [13, { min: 12, max: 20 }],
        [20, { min: 12, max: 20 }],
    ])('puts default_reps %i in %o', (defaultReps, range) => {
        expect(repRangeFor(defaultReps, null)).toEqual(range)
    })

    it('prefers default_reps over the last logged reps', () => {
        expect(repRangeFor(10, 15)).toEqual({ min: 8, max: 12 })
    })

    it('falls back to the last logged reps when default_reps is null', () => {
        expect(repRangeFor(null, 15)).toEqual({ min: 12, max: 20 })
    })

    it('has no range when both are null', () => {
        expect(repRangeFor(null, null)).toBeNull()
    })
})

describe('suggestProgression - weighted baseline (spec §3.4)', () => {
    const cases: [string, number, number, RepRange, Suggestion][] = [
        ['Squats', 6, 80, { min: 4, max: 8 }, { kind: 'weighted', low: { reps: 4, kg: 86 }, high: { reps: 8, kg: 76 } }],
        ['Leg Press', 10, 130, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 138 }, high: { reps: 12, kg: 124 } }],
        ['Calf Raises', 10, 160, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 169 }, high: { reps: 12, kg: 153 } }],
        ['Med Ball Sit-Ups', 10, 3, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 4 }, high: { reps: 12, kg: 3 } }],
        ['Russian Twist', 20, 9, { min: 12, max: 20 }, { kind: 'weighted', low: { reps: 12, kg: 11 }, high: { reps: 20, kg: 10 } }],
        ['the 1 kg handover', 8, 1, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 2 }, high: { reps: 12, kg: 1 } }],
        ['last reps outside the range', 15, 20, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 24 }, high: { reps: 12, kg: 22 } }],
    ]

    it.each(cases)('%s: last %i reps × %i kg', (_name, reps, kg, range, expected) => {
        expect(suggestProgression({ reps, weight_kg: kg }, range)).toEqual(expected)
    })

    it('beats the last weight by exactly 1 kg at the same rep count, for every whole weight to 400 kg', () => {
        // The floating-point guard. A naive floor(P / f(r)) + 1 gets 91 of
        // these 1600 wrong, e.g. suggesting 3 kg again after 12 × 3 kg.
        for (let kg = 1; kg <= 400; kg++) {
            expect(suggestProgression({ reps: 4, weight_kg: kg }, { min: 4, max: 8 })).toMatchObject({ low: { reps: 4, kg: kg + 1 } })
            expect(suggestProgression({ reps: 8, weight_kg: kg }, { min: 4, max: 8 })).toMatchObject({ high: { reps: 8, kg: kg + 1 } })
            expect(suggestProgression({ reps: 12, weight_kg: kg }, { min: 8, max: 12 })).toMatchObject({ high: { reps: 12, kg: kg + 1 } })
            expect(suggestProgression({ reps: 20, weight_kg: kg }, { min: 12, max: 20 })).toMatchObject({ high: { reps: 20, kg: kg + 1 } })
        }
    })
})

describe('suggestProgression - 0 kg baseline (spec §3.5)', () => {
    const range = { min: 8, max: 12 }

    it('adds one rep below the top of the range', () => {
        expect(suggestProgression({ reps: 10, weight_kg: 0 }, range)).toEqual({ kind: 'more-reps', reps: 11 })
    })

    it('adds one rep from below the bottom of the range too', () => {
        expect(suggestProgression({ reps: 5, weight_kg: 0 }, range)).toEqual({ kind: 'more-reps', reps: 6 })
    })

    it('moves to 1 kg at the bottom of the range once the top is reached', () => {
        expect(suggestProgression({ reps: 12, weight_kg: 0 }, range)).toEqual({ kind: 'add-weight', reps: 8, kg: 1 })
    })

    it('moves to 1 kg from above the top as well', () => {
        expect(suggestProgression({ reps: 15, weight_kg: 0 }, range)).toEqual({ kind: 'add-weight', reps: 8, kg: 1 })
    })

    it('treats a null weight as 0 kg', () => {
        expect(suggestProgression({ reps: 10, weight_kg: null }, range)).toEqual({ kind: 'more-reps', reps: 11 })
    })
})

describe('suggestProgression - no baseline (spec §3.2)', () => {
    it.each([
        [{ reps: null, weight_kg: null }],
        [{ reps: 0, weight_kg: 50 }],
        [{ reps: 7.5, weight_kg: 50 }],
    ])('suggests nothing after %o', (last) => {
        expect(suggestProgression(last, { min: 4, max: 8 })).toBeNull()
    })

    it('suggests nothing without a range', () => {
        expect(suggestProgression({ reps: 6, weight_kg: 80 }, null)).toBeNull()
    })
})

describe('compareToLast - weighted baseline (spec §3.6)', () => {
    const last = { reps: 6, weight_kg: 80 }

    it('is up when the typed set has the higher 1RM', () => {
        const comparison = compareToLast(last, '7', '80')
        expect(comparison).toMatchObject({ status: 'up', unit: 'percent' })
        expect(comparison!.delta).toBeCloseTo(3.0744, 3)
    })

    it('is the same for the identical set', () => {
        expect(compareToLast(last, '6', '80')).toEqual({ status: 'same', unit: 'percent', delta: 0 })
    })

    it('is down when the typed set has the lower 1RM', () => {
        const comparison = compareToLast(last, '6', '78')
        expect(comparison).toMatchObject({ status: 'down', unit: 'percent' })
        expect(comparison!.delta).toBeCloseTo(-2.5, 6)
    })

    it('judges more reps at less weight by the formula, not by the bar', () => {
        expect(compareToLast(last, '8', '76')).toMatchObject({ status: 'up' })
    })

    it('accepts surrounding whitespace', () => {
        expect(compareToLast(last, ' 6 ', ' 80 ')).toMatchObject({ status: 'same' })
    })
})

describe('compareToLast - 0 kg baseline (spec §3.6)', () => {
    const last = { reps: 10, weight_kg: 0 }
    const cases: [string, string, Comparison][] = [
        ['12', '0', { status: 'up', unit: 'reps', delta: 2 }],
        ['10', '0', { status: 'same', unit: 'reps', delta: 0 }],
        ['9', '0', { status: 'down', unit: 'reps', delta: -1 }],
        ['8', '2.5', { status: 'up', unit: 'kg', delta: 2.5 }],
    ]

    it.each(cases)('reps %s at %s kg', (reps, kg, expected) => {
        expect(compareToLast(last, reps, kg)).toEqual(expected)
    })
})

describe('compareToLast - no tag', () => {
    const last = { reps: 6, weight_kg: 80 }

    it.each([
        ['', '80'],
        ['  ', '80'],
        ['6', ''],
        ['0', '80'],
        ['6.5', '80'],
        ['abc', '80'],
        ['6', '-5'],
    ])('has no tag for reps %j and kg %j', (reps, kg) => {
        expect(compareToLast(last, reps, kg)).toBeNull()
    })

    it('has no tag without a baseline', () => {
        expect(compareToLast({ reps: null, weight_kg: null }, '6', '80')).toBeNull()
    })
})

describe('formatSuggestion', () => {
    it('joins the two ends of a weighted suggestion', () => {
        expect(formatSuggestion({ kind: 'weighted', low: { reps: 4, kg: 86 }, high: { reps: 8, kg: 76 } })).toBe('4 × 86 kg … 8 × 76 kg')
    })

    it('names the next rep count', () => {
        expect(formatSuggestion({ kind: 'more-reps', reps: 11 })).toBe('Next: 11 reps')
    })

    it('names the first weighted set', () => {
        expect(formatSuggestion({ kind: 'add-weight', reps: 8, kg: 1 })).toBe('Next: 8 × 1 kg')
    })
})

describe('formatComparison', () => {
    const cases: [Comparison, string][] = [
        [{ status: 'up', unit: 'percent', delta: 3.0744 }, '▲ +3.1%'],
        [{ status: 'down', unit: 'percent', delta: -2.4999999999999885 }, '▼ −2.5%'],
        [{ status: 'up', unit: 'percent', delta: 0.0125 }, '▲ +0.1%'],
        [{ status: 'down', unit: 'percent', delta: -0.0125 }, '▼ −0.1%'],
        [{ status: 'same', unit: 'percent', delta: 0 }, '= last'],
        [{ status: 'up', unit: 'reps', delta: 1 }, '▲ +1 rep'],
        [{ status: 'up', unit: 'reps', delta: 2 }, '▲ +2 reps'],
        [{ status: 'down', unit: 'reps', delta: -1 }, '▼ −1 rep'],
        [{ status: 'down', unit: 'reps', delta: -2 }, '▼ −2 reps'],
        [{ status: 'same', unit: 'reps', delta: 0 }, '= last'],
        [{ status: 'up', unit: 'kg', delta: 2 }, '▲ +2 kg'],
        [{ status: 'up', unit: 'kg', delta: 2.5 }, '▲ +2.5 kg'],
        [{ status: 'up', unit: 'kg', delta: 2.25 }, '▲ +2.25 kg'],
        // Literal, not floored to a tenth (roborev job 203): +0.1 kg would
        // overstate a 0.03 kg entry more than threefold.
        [{ status: 'up', unit: 'kg', delta: 0.03 }, '▲ +0.03 kg'],
        [{ status: 'up', unit: 'kg', delta: 0.001 }, '▲ +0.01 kg'],
    ]

    it.each(cases)('%o reads %s', (comparison, text) => {
        expect(formatComparison(comparison)).toBe(text)
    })

    it('uses a real minus sign, U+2212, on a down tag', () => {
        expect(formatComparison({ status: 'down', unit: 'reps', delta: -1 })).toContain('−')
    })
})

describe('nextDurationSeconds (spec §3.8)', () => {
    it.each([
        [20, 21],
        [40, 42],
        [300, 315],
        [10, 11],
        [8, 9],
    ])('prefills %i s as %i s', (last, next) => {
        expect(nextDurationSeconds(last, 60)).toBe(next)
    })

    it('falls back to the default with no previous log', () => {
        expect(nextDurationSeconds(null, 40)).toBe(40)
    })

    it('falls back to the default after a 0 s log', () => {
        expect(nextDurationSeconds(0, 40)).toBe(40)
    })

    it('has nothing without a log or a default', () => {
        expect(nextDurationSeconds(null, null)).toBeNull()
    })
})

import { describe, it, expect } from 'vitest'
import { beltSpeedsSchema, fieldErrors, firstIssue, fitnessSchema, goalSchema, parseSpeed, resultSchema } from './schemas'

const TODAY = '2026-11-18'
const errorsOf = (r: { success: boolean; error?: Parameters<typeof fieldErrors>[0] }) => (r.success ? {} : fieldErrors(r.error!))

describe('goalSchema', () => {
    const ok = { distance: 'half', goal_seconds: 6300, race_date: '2027-04-11', result: null }

    it('accepts a goal and strips anything else, a user id included', () => {
        expect(goalSchema(TODAY).parse({ ...ok, user_id: 'someone-else' })).toEqual(ok)
    })

    it('bounds the goal time to 10 minutes – 4 hours, whole seconds', () => {
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, goal_seconds: 599 }))).toEqual({ goal_seconds: 'A goal time is at least 10 minutes.' })
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, goal_seconds: 14_401 }))).toEqual({ goal_seconds: 'A goal time is at most 4 hours.' })
        expect(goalSchema(TODAY).safeParse({ ...ok, goal_seconds: Number.NaN }).success).toBe(false)
        expect(goalSchema(TODAY).safeParse({ ...ok, goal_seconds: 6300.5 }).success).toBe(false)
    })

    it('takes a race day from tomorrow to 364 days ahead', () => {
        expect(goalSchema(TODAY).safeParse({ ...ok, race_date: '2026-11-18' }).success).toBe(false)
        expect(goalSchema(TODAY).safeParse({ ...ok, race_date: '2026-11-19' }).success).toBe(true)
        expect(goalSchema(TODAY).safeParse({ ...ok, race_date: '2027-11-17' }).success).toBe(true)
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, race_date: '2027-11-18' }))).toEqual({ race_date: 'Pick a race day from tomorrow to a year ahead.' })
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, race_date: '' }))).toEqual({ race_date: 'Pick a date.' })
    })

    it('refuses an impossible calendar date that has the right shape', () => {
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, race_date: '2027-02-30' }))).toEqual({ race_date: 'Pick a date.' })
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, race_date: '2027-13-45' }))).toEqual({ race_date: 'Pick a date.' })
    })

    it('refuses a distance the plan does not train for', () => {
        expect(goalSchema(TODAY).safeParse({ ...ok, distance: 'marathon' }).success).toBe(false)
    })
})

describe('resultSchema (B12)', () => {
    const ok = { distance_m: 5000, seconds: 1340, date: '2026-11-08' }

    it('accepts a 5K in 22:20 and a half at its official 21,097.5 m', () => {
        expect(resultSchema(TODAY).parse(ok)).toEqual(ok)
        expect(resultSchema(TODAY).safeParse({ distance_m: 21_097.5, seconds: 6300, date: '2026-11-01' }).success).toBe(true)
    })

    it('refuses 0, NaN, a fraction of a second, and a time no runner can run or would plan from', () => {
        for (const seconds of [0, Number.NaN, 1.5, 30, 5400]) expect(resultSchema(TODAY).safeParse({ ...ok, seconds }).success).toBe(false)
        expect(errorsOf(resultSchema(TODAY).safeParse({ ...ok, seconds: 600 }))).toEqual({
            seconds: 'That time is outside what the plan can use. Check the distance and the time.',
        })
    })

    it('takes a date in the past year, never the future', () => {
        expect(resultSchema(TODAY).safeParse({ ...ok, date: '2026-11-19' }).success).toBe(false)
        expect(resultSchema(TODAY).safeParse({ ...ok, date: '2025-11-18', seconds: 1500 }).success).toBe(true)
        expect(errorsOf(resultSchema(TODAY).safeParse({ ...ok, date: '2025-11-17' }))).toEqual({ date: 'Pick a date in the past year.' })
    })

    it('refuses an impossible calendar date, not just a malformed one', () => {
        expect(errorsOf(resultSchema(TODAY).safeParse({ ...ok, date: '2026-02-30' }))).toEqual({ date: 'Pick a date.' })
    })

    it('refuses under 1 km and over a marathon', () => {
        expect(resultSchema(TODAY).safeParse({ ...ok, distance_m: 999 }).success).toBe(false)
        expect(resultSchema(TODAY).safeParse({ ...ok, distance_m: 42_196, seconds: 14_000 }).success).toBe(false)
    })
})

describe('fitnessSchema', () => {
    const ok = { result: null, max_hr: 190, rest_hr: 50, lthr: 172 }

    it('accepts every HR field empty', () => {
        expect(fitnessSchema(TODAY).parse({ result: null, max_hr: null, rest_hr: null, lthr: null })).toEqual({ result: null, max_hr: null, rest_hr: null, lthr: null })
    })

    it("bounds each HR value to §9.2's range", () => {
        expect(errorsOf(fitnessSchema(TODAY).safeParse({ ...ok, max_hr: 99 }))).toMatchObject({ max_hr: 'Max HR: whole beats per minute, 100–230.' })
        expect(fitnessSchema(TODAY).safeParse({ ...ok, rest_hr: 101 }).success).toBe(false)
        expect(fitnessSchema(TODAY).safeParse({ ...ok, lthr: 221 }).success).toBe(false)
    })

    it('wants LTHR and resting HR below max HR', () => {
        expect(errorsOf(fitnessSchema(TODAY).safeParse({ ...ok, lthr: 195 }))).toEqual({ lthr: 'LTHR must be below max HR.' })
    })

    it("files a result's errors under result", () => {
        const r = fitnessSchema(TODAY).safeParse({ ...ok, result: { distance_m: 5000, seconds: 0, date: '2026-11-08' } })
        expect(Object.keys(errorsOf(r))).toEqual(['result.seconds'])
        expect(firstIssue(r.error!)).toBe('Enter a time.')
    })
})

describe('beltSpeedsSchema (treadmill belt speeds §4)', () => {
    const id = '0b9d6f1e-6a43-4c55-9a39-2f4b1f6b8d10'
    const issue = (speeds: unknown[]) => {
        const parsed = beltSpeedsSchema.safeParse({ workout_id: id, speeds })
        return parsed.success ? null : parsed.error.issues[0]
    }

    it('takes 3 to 25 km/h with one decimal', () => {
        expect(beltSpeedsSchema.safeParse({ workout_id: id, speeds: [3, 12.8, 25] }).success).toBe(true)
    })

    it('names the row and the reason for an empty, out-of-range or over-precise speed', () => {
        expect(issue([12, null])).toMatchObject({ path: ['speeds', 1], message: 'Enter a speed.' })
        expect(issue([2.9])).toMatchObject({ path: ['speeds', 0], message: 'Enter 3 to 25 km/h.' })
        expect(issue([25.1])).toMatchObject({ message: 'Enter 3 to 25 km/h.' })
        expect(issue([12.55])).toMatchObject({ message: 'Use one decimal, like 12.5.' })
    })

    it('reads a typed speed, a comma working as the decimal point', () => {
        expect(parseSpeed('12.5')).toBe(12.5)
        expect(parseSpeed(' 12,5 ')).toBe(12.5)
        expect(parseSpeed('')).toBeNull()
        expect(parseSpeed('fast')).toBeNull()
        expect(parseSpeed('1e1')).toBeNull()
    })
})

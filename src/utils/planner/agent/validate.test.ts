import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { clampAgentPlan, validateAgentPlan } from './validate'
import { CLOCK, GYM, RUN, agentPlan, baseInputs, planRow, proposed } from './__fixtures__/fixtures'
import type { ProposedSession } from './types'

const brief = buildBrief(baseInputs())

const VALID: ProposedSession[] = [
    proposed(), // Wed 07:00 run: sits on the athlete's own event, which D7 ignores
    proposed({ date: '2026-10-09', activity_type_id: GYM, start_time: '17:00', duration_minutes: 60, title: 'Full body', intensity: 'moderate' }),
    proposed({ date: '2026-10-10', start_time: '08:00', duration_minutes: 60, title: 'Intervals 6×3 min', intensity: 'hard' }),
]

function violationsOf(plan: ProposedSession[], b = brief): string[] {
    const result = validateAgentPlan(agentPlan(plan), b)
    return result.ok ? [] : result.violations
}

describe('validateAgentPlan', () => {
    it('accepts a plan that keeps every rule', () => {
        expect(validateAgentPlan(agentPlan(VALID), brief)).toEqual({ ok: true })
    })

    it('accepts an empty week (a sick week is the coach’s call)', () => {
        expect(validateAgentPlan(agentPlan([]), brief)).toEqual({ ok: true })
    })

    it('refuses a date outside today..today+6', () => {
        expect(violationsOf([proposed({ date: '2026-10-13' })])).toEqual([
            'plan[0] (2026-10-13 07:00): date must be between 2026-10-06 and 2026-10-12.',
        ])
    })

    it('refuses a malformed date or time', () => {
        expect(violationsOf([proposed({ date: '7 Oct' })])[0]).toContain('date must be between')
        expect(violationsOf([proposed({ start_time: '7:00' })])[0]).toContain('start_time must be HH:mm')
    })

    it('refuses an activity type the athlete does not have', () => {
        expect(violationsOf([proposed({ activity_type_id: 'not-mine' })])[0]).toContain('activity_type_id is not one of activity_types')
    })

    it('refuses a session that starts before or ends after the timeframe', () => {
        expect(violationsOf([proposed({ start_time: '05:30' })])[0]).toContain('must start at or after 06:00 and end by 21:00')
        expect(violationsOf([proposed({ start_time: '20:30', duration_minutes: 60 })])[0]).toContain('end by 21:00')
    })

    it('refuses an overlap with a calendar busy block', () => {
        expect(violationsOf([proposed({ date: '2026-10-08', start_time: '12:30' })])[0]).toContain('overlaps a calendar event 12:00–13:00')
    })

    it('refuses an overlap with a commitment', () => {
        expect(violationsOf([proposed({ date: CLOCK.today, start_time: '18:30' })])[0]).toContain('overlaps the commitment "Tennis practice" at 18:00')
    })

    it('refuses an overlap with a started session', () => {
        const withStarted = buildBrief(baseInputs({
            planRows: [...baseInputs().planRows, planRow({ id: 'now', planned_date: CLOCK.today, planned_time: '09:30:00', duration_minutes: 60 })],
        }))
        const result = violationsOf([proposed({ date: CLOCK.today, start_time: '10:00' })], withStarted)
        expect(result.some(v => v.includes('overlaps the session at 09:30'))).toBe(true)
    })

    it('refuses two proposals that overlap each other', () => {
        const result = violationsOf([proposed(), proposed({ activity_type_id: GYM, start_time: '07:30', duration_minutes: 60 })])
        expect(result).toEqual(['plan[1] (2026-10-07 07:30): overlaps plan[0] at 07:00.'])
    })

    it('refuses a session today that starts within the next hour', () => {
        expect(violationsOf([proposed({ date: CLOCK.today, start_time: '09:45' })])[0]).toContain("today's sessions must start at 10:00 or later")
    })

    it('refuses durations under 20 or over 240 minutes', () => {
        expect(violationsOf([proposed({ duration_minutes: 15 })])[0]).toContain('duration_minutes must be a whole number from 20 to 240')
        expect(violationsOf([proposed({ start_time: '08:00', duration_minutes: 250 })])[0]).toContain('from 20 to 240')
    })

    it('refuses more than two sessions on a day', () => {
        const day = '2026-10-09'
        const result = violationsOf([
            proposed({ date: day, start_time: '07:00' }),
            proposed({ date: day, start_time: '12:00', duration_minutes: 60, activity_type_id: GYM }),
            proposed({ date: day, start_time: '17:00' }),
        ])
        expect(result).toEqual(['2026-10-09 holds 3 sessions; the most is 2.'])
    })

    it('counts the commitment towards the day limit', () => {
        const result = violationsOf([
            proposed({ date: CLOCK.today, start_time: '10:30' }),
            proposed({ date: CLOCK.today, start_time: '13:00', activity_type_id: GYM }),
        ])
        expect(result).toEqual(['2026-10-06 holds 3 sessions; the most is 2.'])
    })

    it('refuses more than one hard session on a day', () => {
        const result = violationsOf([
            proposed({ date: '2026-10-09', start_time: '07:00', intensity: 'hard' }),
            proposed({ date: '2026-10-09', start_time: '17:00', duration_minutes: 60, activity_type_id: GYM, intensity: 'hard' }),
        ])
        expect(result).toEqual(['2026-10-09 holds 2 hard sessions; the most is 1.'])
    })

    it('refuses more than ten sessions in the window', () => {
        const days = ['2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12']
        const plan = days.flatMap(date => [
            proposed({ date, start_time: '06:30', duration_minutes: 30 }),
            proposed({ date, start_time: '19:00', duration_minutes: 30, activity_type_id: GYM }),
        ])
        // 12 proposals + today's commitment = 13
        expect(violationsOf(plan)).toContain('The window holds 13 sessions; the most is 10.')
    })
})

describe('clampAgentPlan', () => {
    it('cuts over-long text to its limit, marked with an ellipsis', () => {
        const long = 'x'.repeat(70)
        const plan = clampAgentPlan({ ...agentPlan([proposed({ title: long })]), changes: 'y'.repeat(400) })
        expect(plan.plan[0].title).toHaveLength(60)
        expect(plan.plan[0].title.endsWith('…')).toBe(true)
        expect(plan.changes).toHaveLength(300)
    })

    it('never splits an emoji at the cut, counting characters by code point', () => {
        const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
        // 58 characters put the emoji across the 59-character boundary; 59 put it just past.
        for (const ascii of [58, 59]) {
            const title = clampAgentPlan(agentPlan([proposed({ title: `${'a'.repeat(ascii)}\u{1F3C3} then more text` })])).plan[0].title
            expect(title).not.toMatch(loneSurrogate)
            expect(Array.from(title).length).toBeLessThanOrEqual(60)
            expect(title.endsWith('\u2026')).toBe(true)
        }
        const sixtyWithEmoji = `${'a'.repeat(55)}${'\u{1F3C3}'.repeat(5)}`
        expect(clampAgentPlan(agentPlan([proposed({ title: sixtyWithEmoji })])).plan[0].title).toBe(sixtyWithEmoji)
    })

    it('leaves text within its limit untouched', () => {
        const plan = agentPlan([proposed({ title: 'Easy run' })])
        expect(clampAgentPlan(plan)).toEqual(plan)
    })

    it('keeps RUN ids and numbers as they were', () => {
        expect(clampAgentPlan(agentPlan([proposed()])).plan[0]).toMatchObject({ activity_type_id: RUN, duration_minutes: 45 })
    })
})

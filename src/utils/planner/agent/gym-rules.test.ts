import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { gymViolations } from './gym-rules'
import { validateAgentPlan } from './validate'
import { CLOCK, GYM, agentPlan, baseInputs, proposed } from './__fixtures__/fixtures'
import type { ProposedSession } from './types'

const brief = buildBrief(baseInputs())

const gym = (o: Partial<ProposedSession> = {}) => proposed({
    date: '2026-10-09', activity_type_id: GYM, start_time: '17:00', duration_minutes: 60, title: 'Gym', intensity: 'moderate', notes: '', ...o,
})

function violationsOf(plan: ProposedSession[]): string[] {
    return gymViolations(agentPlan(plan), brief)
}

describe('gymViolations', () => {
    it('accepts a 60-minute gym session on a day after today, through the whole validator', () => {
        expect(validateAgentPlan(agentPlan([gym()]), brief)).toEqual({ ok: true })
    })

    it('refuses a gym session after today that is not 60 minutes', () => {
        expect(violationsOf([gym({ duration_minutes: 45 })])).toEqual([
            'plan[0] (2026-10-09 17:00): a gym session after today lasts exactly 60 minutes; if the day has no room for that, move it or leave it out.',
        ])
        expect(violationsOf([gym({ duration_minutes: 90 })])).toHaveLength(1)
    })

    it("accepts today's gym session at 60, 45 or 30 minutes", () => {
        for (const minutes of [60, 45, 30]) {
            expect(violationsOf([gym({ date: CLOCK.today, start_time: '12:00', duration_minutes: minutes })])).toEqual([])
        }
    })

    it("refuses today's gym session at any other length", () => {
        expect(violationsOf([gym({ date: CLOCK.today, start_time: '12:00', duration_minutes: 40 })])).toEqual([
            "plan[0] (2026-10-06 12:00): today's gym session lasts 60, 45 or 30 minutes.",
        ])
        expect(violationsOf([gym({ date: CLOCK.today, start_time: '12:00', duration_minutes: 20 })])).toHaveLength(1)
        expect(violationsOf([gym({ date: CLOCK.today, start_time: '12:00', duration_minutes: 75 })])).toHaveLength(1)
    })

    it('leaves a gym session dated before today to the window check, with no second message (roborev 421)', () => {
        expect(violationsOf([gym({ date: '2026-10-05', duration_minutes: 45 })])).toEqual([])
        expect(validateAgentPlan(agentPlan([gym({ date: '2026-10-05', duration_minutes: 45 })]), brief)).toEqual({
            ok: false,
            violations: ['plan[0] (2026-10-05 17:00): date must be between 2026-10-06 and 2026-10-12.'],
        })
    })

    it('leaves sessions on other activity types alone', () => {
        expect(violationsOf([proposed({ duration_minutes: 45 })])).toEqual([])
    })

    it('reaches the plan through validateAgentPlan', () => {
        expect(validateAgentPlan(agentPlan([gym({ duration_minutes: 45 })]), brief)).toEqual({
            ok: false,
            violations: ['plan[0] (2026-10-09 17:00): a gym session after today lasts exactly 60 minutes; if the day has no room for that, move it or leave it out.'],
        })
    })
})

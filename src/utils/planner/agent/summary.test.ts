import { describe, it, expect } from 'vitest'
import { summarizeToday, coachPlanKey, type CardRun } from './summary'
import { agentPlan } from './__fixtures__/fixtures'

const ZONE = 'Europe/Helsinki'
const run = (overrides: Partial<CardRun>): CardRun => ({
    id: 'r', status: 'done', output: null, started_at: '2026-10-06T05:30:00Z', finished_at: '2026-10-06T05:31:00Z', calendar_synced: true, ...overrides,
})

describe('summarizeToday', () => {
    it('is null with no runs, or only noise', () => {
        expect(summarizeToday([], ZONE)).toBeNull()
        expect(summarizeToday([run({ status: 'outside_window' }), run({ status: 'already_planned' })], ZONE)).toBeNull()
    })

    it('shows the latest done run’s words and when it planned, in local time', () => {
        const summary = summarizeToday([run({ output: agentPlan() }), run({ id: 'n', status: 'already_planned', started_at: '2026-10-06T06:00:00Z' })], ZONE)
        expect(summary).toEqual({
            headline: 'Easy day',
            guidance: 'HRV is below your weekly average; keep it light.',
            changes: 'No changes.',
            rationale: 'Readiness dipped overnight, so the week starts gently.',
            statusLine: "Planned 08:31 from this morning's data",
            tone: 'ok',
        })
    })

    it('flags a calendar that did not follow', () => {
        expect(summarizeToday([run({ output: agentPlan(), calendar_synced: false })], ZONE)).toMatchObject({
            statusLine: "Planned 08:31 from this morning's data · calendar not updated",
            tone: 'problem',
        })
    })

    it('flags a watch that did not follow, beside the calendar (Wave 4 W9)', () => {
        expect(summarizeToday([run({ output: agentPlan(), watch_synced: false })], ZONE)).toMatchObject({
            statusLine: "Planned 08:31 from this morning's data · watch not updated",
            tone: 'problem',
        })
        expect(summarizeToday([run({ output: agentPlan(), calendar_synced: false, watch_synced: false })], ZONE)).toMatchObject({
            statusLine: "Planned 08:31 from this morning's data · calendar not updated · watch not updated",
        })
        expect(summarizeToday([run({ output: agentPlan(), watch_synced: null })], ZONE)).toMatchObject({ tone: 'ok' })
    })

    it.each([
        ['waiting_sync', 'Waiting for Garmin sync', 'waiting'],
        ['running', 'Planning now…', 'waiting'],
        ['no_data', "No Garmin data today — yesterday's plan stands", 'problem'],
        ['failed_final', "Planning failed — yesterday's plan stands", 'problem'],
        ['failed_retryable', 'Planning failed — will retry', 'problem'],
        ['garmin_disconnected', 'Garmin connection expired', 'problem'],
    ] as const)('%s reads "%s"', (status, statusLine, tone) => {
        expect(summarizeToday([run({ status })], ZONE)).toMatchObject({ statusLine, tone, headline: null })
    })

    it('keeps the morning plan’s words when a later re-plan failed', () => {
        const summary = summarizeToday([
            run({ output: agentPlan() }),
            run({ id: 'late', status: 'failed_retryable', started_at: '2026-10-06T07:00:00Z' }),
        ], ZONE)
        expect(summary).toMatchObject({ headline: 'Easy day', statusLine: "The latest re-plan failed — this morning's plan stands" })
    })

    it.each(['failed_final', 'no_data'] as const)('keeps the morning plan when a later %s run follows it', status => {
        const summary = summarizeToday([
            run({ output: agentPlan() }),
            run({ id: 'late', status, started_at: '2026-10-06T07:00:00Z' }),
        ], ZONE)
        expect(summary).toMatchObject({ headline: 'Easy day', statusLine: "The latest re-plan failed — this morning's plan stands", tone: 'problem' })
    })

    it('ignores a done run whose output does not parse', () => {
        expect(summarizeToday([run({ output: { nope: true } })], ZONE)).toMatchObject({ headline: null, statusLine: "Planned 08:31 from this morning's data" })
    })
})

describe('coachPlanKey', () => {
    it('is "none" with no runs or no done run', () => {
        expect(coachPlanKey([])).toBe('none')
        expect(coachPlanKey([run({ id: 'x', status: 'failed_retryable' })])).toBe('none')
    })

    it('is the newest done run id', () => {
        expect(coachPlanKey([
            run({ id: 'old' }),
            run({ id: 'new', started_at: '2026-10-06T07:00:00Z' }),
        ])).toBe('new')
    })

    it('ignores later non-done runs', () => {
        const base = [run({ id: 'morning' })]
        const key = coachPlanKey(base)
        expect(coachPlanKey([...base, run({ id: 'f', status: 'failed_retryable', started_at: '2026-10-06T08:00:00Z' })])).toBe(key)
        expect(coachPlanKey([...base, run({ id: 'a', status: 'already_planned', started_at: '2026-10-06T09:00:00Z' })])).toBe(key)
    })
})

import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { diffPlan } from './diff'
import { commitmentSlots } from './window'
import { CLOCK, GYM, RUN, TENNIS, baseInputs, planRow, proposed } from './__fixtures__/fixtures'
import type { PlanRow, ProposedSession } from './types'

const TUESDAY_TENNIS = commitmentSlots(
    [{ activity_type_id: TENNIS, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
    CLOCK.today,
)
const TENNIS_ROW = planRow({
    id: 'row-c', activity_type_id: TENNIS, planned_date: '2026-10-06', planned_time: '18:00:00',
    duration_minutes: 90, title: 'Tennis practice', notes: null, intensity: null, source: 'commitment',
})

function diff(saved: PlanRow[], proposal: ProposedSession[], commitments = TUESDAY_TENNIS) {
    return diffPlan({ saved, proposal, commitments, clock: CLOCK })
}

describe('diffPlan', () => {
    it('keeps a session proposed exactly as saved', () => {
        expect(diff([planRow(), TENNIS_ROW], [proposed()])).toEqual({ keep: ['row-c', 'row-1'], update: [], cancel: [], insert: [] })
    })

    it('updates a matched session whose details changed', () => {
        const result = diff([planRow(), TENNIS_ROW], [proposed({ start_time: '07:30', notes: 'Strides at the end.' })])
        expect(result.update).toEqual([{
            id: 'row-1',
            patch: { planned_time: '07:30:00', duration_minutes: 45, title: 'Easy run', notes: 'Strides at the end.', intensity: 'easy' },
        }])
        expect(result.keep).toEqual(['row-c'])
    })

    it('cancels a saved session the proposal dropped', () => {
        expect(diff([planRow(), TENNIS_ROW], []).cancel).toEqual(['row-1'])
    })

    it('inserts a new proposal as an agent row', () => {
        const result = diff([TENNIS_ROW], [proposed({ date: '2026-10-09', activity_type_id: GYM, start_time: '17:00', duration_minutes: 60, title: 'Full body', intensity: 'moderate', notes: 'Squat, press, row.' })])
        expect(result.insert).toEqual([{
            activity_type_id: GYM, planned_date: '2026-10-09', planned_time: '17:00:00', duration_minutes: 60,
            title: 'Full body', notes: 'Squat, press, row.', intensity: 'moderate', source: 'agent',
        }])
    })

    it('injects a missing commitment', () => {
        expect(diff([], []).insert).toEqual([{
            activity_type_id: TENNIS, planned_date: '2026-10-06', planned_time: '18:00:00', duration_minutes: 90,
            title: 'Tennis practice', notes: null, intensity: null, source: 'commitment',
        }])
    })

    it('cancels a commitment row that no longer matches the profile (deviation D8)', () => {
        const stale = { ...TENNIS_ROW, id: 'row-old', planned_time: '17:00:00' }
        const result = diff([stale], [])
        expect(result.cancel).toEqual(['row-old'])
        expect(result.insert).toHaveLength(1)
    })

    it('cancels a duplicate commitment row', () => {
        expect(diff([TENNIS_ROW, { ...TENNIS_ROW, id: 'row-dup' }], []).cancel).toEqual(['row-dup'])
    })

    it('never touches a started session, even when the proposal omits it', () => {
        const soon = planRow({ id: 'soon', planned_date: CLOCK.today, planned_time: '09:30:00' })
        const result = diff([soon, TENNIS_ROW], [])
        expect(result.keep).toContain('soon')
        expect(result.cancel).toEqual([])
    })

    it('ignores rows before today, cancelled rows, and rows past the window', () => {
        const result = diff([
            planRow({ id: 'past', planned_date: '2026-10-05' }),
            planRow({ id: 'gone', status: 'cancelled' }),
            planRow({ id: 'beyond', planned_date: '2026-10-13' }),
            TENNIS_ROW,
        ], [])
        expect([...result.keep, ...result.cancel, ...result.update.map(u => u.id)]).toEqual(['row-c'])
    })

    it('matches two same-type sessions on one day by ordinal, in time order', () => {
        const morning = planRow({ id: 'am', planned_time: '07:00:00' })
        const evening = planRow({ id: 'pm', planned_time: '18:00:00', title: 'Strides' })
        const result = diff([evening, morning, TENNIS_ROW], [
            proposed({ start_time: '18:00', title: 'Strides' }),
            proposed({ start_time: '07:30' }),
        ])
        expect(result.update.map(u => u.id)).toEqual(['am'])
        expect(result.keep).toContain('pm')
    })

    it('leaves a matched manual row manual (the patch carries no source)', () => {
        const manual = planRow({ source: 'manual', title: null, notes: null, intensity: null })
        const result = diff([manual, TENNIS_ROW], [proposed()])
        expect(result.update[0].patch).not.toHaveProperty('source')
    })

    it('treats an unplaced manual slot as different from any timed proposal', () => {
        const unplaced = planRow({ source: 'manual', planned_time: null })
        expect(diff([unplaced, TENNIS_ROW], [proposed()]).update.map(u => u.id)).toEqual(['row-1'])
    })

    it('lists every category exactly once across a mixed diff', () => {
        const result = diff([planRow({ id: 'a' }), planRow({ id: 'b', activity_type_id: RUN, planned_date: '2026-10-08' }), TENNIS_ROW], [
            proposed(),
            proposed({ date: '2026-10-11', start_time: '09:00', duration_minutes: 90, title: 'Long run' }),
        ])
        expect(result).toEqual({
            keep: ['row-c', 'a'],
            update: [],
            cancel: ['b'],
            insert: [expect.objectContaining({ planned_date: '2026-10-11', source: 'agent' })],
        })
    })

    it('keeps every saved session when the model re-proposes the brief’s current plan verbatim', () => {
        const inputs = baseInputs({
            planRows: [
                ...baseInputs().planRows,
                planRow({
                    id: 'row-2', activity_type_id: GYM, planned_date: '2026-10-09', planned_time: '17:00:00',
                    duration_minutes: 60, title: 'Full body', notes: 'Squat, press, row.', intensity: 'moderate',
                }),
            ],
        })
        const brief = buildBrief(inputs)
        const proposal: ProposedSession[] = brief.current_plan
            .filter(entry => !entry.locked && !entry.started)
            .map(entry => ({
                date: entry.date,
                activity_type_id: entry.activity_type_id,
                start_time: entry.start_time ?? '',
                duration_minutes: entry.duration_minutes ?? 0,
                title: entry.title ?? '',
                intensity: entry.intensity ?? 'easy',
                notes: entry.notes ?? '',
                running_workout_id: null,
            }))
        expect(proposal).toHaveLength(2)

        const result = diffPlan({
            saved: inputs.planRows,
            proposal,
            commitments: commitmentSlots(inputs.profile.commitments, CLOCK.today),
            clock: CLOCK,
        })

        expect([...result.keep].sort()).toEqual(['row-1', 'row-2', 'row-c'])
        expect(result.update).toEqual([])
        expect(result.cancel).toEqual([])
        expect(result.insert).toEqual([])
    })
})

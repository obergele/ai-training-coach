import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { CLOCK, RUN, baseInputs, planRow } from './__fixtures__/fixtures'

describe('buildBrief', () => {
    it('matches the golden file (a changed brief shape is a visible diff in review)', async () => {
        await expect(JSON.stringify(buildBrief(baseInputs()), null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/brief.golden.json')
    })

    it('states today in the profile timezone', () => {
        expect(buildBrief(baseInputs()).today).toEqual({
            date: '2026-10-06', weekday: 'Tuesday', local_time: '09:00', timezone: 'Europe/Helsinki',
        })
    })

    it('keeps the last seven days of readiness, oldest first, with null metrics left null', () => {
        const readiness = buildBrief(baseInputs()).readiness
        expect(readiness.map(r => r.date)).toEqual(['2026-10-05', '2026-10-06'])
        expect(readiness[0].sleep_score).toBeNull()
    })

    it('marks commitments locked and near-term sessions started', () => {
        const brief = buildBrief(baseInputs({
            planRows: [
                planRow({ id: 'soon', planned_date: CLOCK.today, planned_time: '09:30:00' }),
                planRow({ id: 'later', planned_date: CLOCK.today, planned_time: '12:00:00' }),
                ...baseInputs().planRows,
            ],
        }))
        const byId = Object.fromEntries(brief.current_plan.map(r => [r.id, r]))
        expect(byId['soon']).toMatchObject({ started: true, locked: false })
        expect(byId['later']).toMatchObject({ started: false, locked: false })
        expect(byId['row-c']).toMatchObject({ locked: true, source: 'commitment' })
    })

    it('drops cancelled rows and rows outside the window', () => {
        const brief = buildBrief(baseInputs({
            planRows: [
                planRow({ id: 'gone', status: 'cancelled' }),
                planRow({ id: 'past', planned_date: '2026-10-05' }),
                planRow({ id: 'beyond', planned_date: '2026-10-13' }),
                planRow({ id: 'kept' }),
            ],
        }))
        expect(brief.current_plan.map(r => r.id)).toEqual(['kept'])
    })

    it("hides the athlete's own calendar events from the busy blocks (deviation D7)", () => {
        expect(buildBrief(baseInputs()).calendar_busy).toEqual([
            { date: '2026-10-08', start_time: '12:00', end_time: '13:00' },
        ])
    })

    it('dates Garmin activities in local time and keeps fourteen days', () => {
        expect(buildBrief(baseInputs()).garmin_activities.map(a => a.date)).toEqual(['2026-10-04'])
    })

    it('names app sessions by activity type', () => {
        expect(buildBrief(baseInputs()).app_sessions[0]).toMatchObject({ date: '2026-10-03', activity: 'Gym' })
    })

    it('reduces a gym day to each exercise at its top set', () => {
        expect(buildBrief(baseInputs()).gym_days).toEqual([
            { date: '2026-10-03', exercises: [{ name: 'Plank', top_set: '3×45 s' }, { name: 'Squat', top_set: '2×5 @ 70 kg' }] },
        ])
    })

    it('prints a plyometric drill as sets × reps, with no weight', () => {
        const brief = buildBrief(baseInputs({
            gymLogs: [
                ...baseInputs().gymLogs,
                { completed_at: '2026-10-03T14:40:00Z', exercise_name: 'Tuck Jumps', exercise_type: 'plyometric', sets: 2, reps: 10, weight_kg: null, duration_seconds: null },
            ],
        }))

        expect(brief.gym_days[0].exercises).toContainEqual({ name: 'Tuck Jumps', top_set: '2×10' })
    })

    it('keeps the last four weigh-ins, oldest first', () => {
        expect(buildBrief(baseInputs()).weight.map(w => w.date)).toEqual(['2026-09-08', '2026-09-15', '2026-09-22', '2026-09-29'])
    })

    it('lists activity types in a stable order', () => {
        expect(buildBrief(baseInputs()).activity_types.map(t => t.name)).toEqual(['Gym', 'Run', 'Tennis'])
    })

    it('falls back to "Unknown" for a session whose type is gone', () => {
        const brief = buildBrief(baseInputs({ activityTypes: [{ id: RUN, name: 'Run', category: 'RUN' }] }))
        expect(brief.app_sessions[0].activity).toBe('Unknown')
    })
})

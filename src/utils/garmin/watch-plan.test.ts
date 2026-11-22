import { describe, it, expect } from 'vitest'
import { planWatchSync, watchWindowEnd, type WatchRow } from './watch-plan'

// Monday 23 November 2026: the window runs to Sunday 29 November; a workout dated 9 November or earlier is pruned.
const TODAY = '2026-11-23'
const SYNCED = '2026-11-23T06:00:00.000000+00:00'
const row = (id: string, over: Partial<WatchRow> = {}): WatchRow => ({
    id, status: 'planned', planned_date: '2026-11-24', running_workout_id: `w-${id}`, title: 'Easy 6 km', notes: null, intensity: 'easy',
    duration_minutes: 40, updated_at: SYNCED, google_event_id: null, garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null, ...over,
})
const sent = (id: string, over: Partial<WatchRow> = {}) => row(id, { garmin_workout_id: 11, garmin_schedule_id: 12, garmin_synced_at: SYNCED, ...over })
const ids = (rows: readonly WatchRow[]) => rows.map(r => r.id)
const on = { today: TODAY, sendToWatch: true }

describe('planWatchSync (§10.2, W4)', () => {
    it('ends the window six days after today', () => {
        expect(watchWindowEnd(TODAY)).toBe('2026-11-29')
    })

    it("creates each planned run session in the window that has no workout yet", () => {
        const work = planWatchSync([
            row('today', { planned_date: TODAY }),
            row('last', { planned_date: '2026-11-29' }),
            row('beyond', { planned_date: '2026-11-30' }),
            row('yesterday', { planned_date: '2026-11-22' }),
            row('not-a-run', { running_workout_id: null }),
            row('cancelled', { status: 'cancelled' }),
        ], on)
        expect(work).toEqual({ create: [expect.objectContaining({ id: 'today' }), expect.objectContaining({ id: 'last' })], recreate: [], remove: [] })
    })

    it('creates nothing while sending is off', () => {
        expect(planWatchSync([row('a')], { today: TODAY, sendToWatch: false })).toEqual({ create: [], recreate: [], remove: [] })
    })

    it('leaves a sent session alone while it is unchanged', () => {
        expect(planWatchSync([sent('a')], on)).toEqual({ create: [], recreate: [], remove: [] })
    })

    it('recreates a session in the window that changed since it was sent, or whose send never finished', () => {
        const work = planWatchSync([
            sent('changed', { updated_at: '2026-11-23T07:00:00.000000+00:00' }),
            sent('unfinished', { garmin_schedule_id: null, garmin_synced_at: null }),
        ], on)
        expect(ids(work.recreate)).toEqual(['changed', 'unfinished'])
    })

    it('removes a changed session that moved beyond the window; pass 1 sends it again once it is inside', () => {
        const work = planWatchSync([sent('moved', { planned_date: '2026-12-02', updated_at: '2026-11-23T07:00:00.000000+00:00' })], on)
        expect(ids(work.remove)).toEqual(['moved'])
    })

    it("removes a session's workout when it is cancelled, no longer a plan run, or sending is off", () => {
        expect(ids(planWatchSync([sent('cancelled', { status: 'cancelled' }), sent('unlinked', { running_workout_id: null })], on).remove))
            .toEqual(['cancelled', 'unlinked'])
        expect(ids(planWatchSync([sent('future'), sent('past', { planned_date: '2026-11-20' })], { today: TODAY, sendToWatch: false }).remove))
            .toEqual(['future', 'past'])
    })

    it('leaves a past session alone, changed or not, until it is 14 days old, then prunes it (owner decision 2026-11-22)', () => {
        const work = planWatchSync([
            sent('yesterday', { planned_date: '2026-11-22', updated_at: '2026-11-23T07:00:00.000000+00:00' }),
            sent('13 days', { planned_date: '2026-11-10' }),
            sent('14 days', { planned_date: '2026-11-09' }),
        ], on)
        expect(work).toEqual({ create: [], recreate: [], remove: [expect.objectContaining({ id: '14 days' })] })
    })
})

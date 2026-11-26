import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splits4x4 from '@/utils/garmin/__fixtures__/splits-4x4.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import splitsTreadmill from '@/utils/garmin/__fixtures__/splits-treadmill.json'
import { historySessions, referenceFor, type HistorySession } from './history'

const laps = (payload: unknown) => mapLaps('u', 1, payload, '2026-11-19T08:00:00Z')

describe('historySessions', () => {
    it('reads completed 3×10s and 4×4s, and any other run with the shape; never an auto-lapped or easy run (R9)', () => {
        expect(historySessions([
            { garmin_activity_id: 1, date: '2026-10-01', sport: 'running', laps: laps(splits3x10), kind: 'tempo' },
            { garmin_activity_id: 2, date: '2026-10-05', sport: 'running', laps: laps(splits4x4), kind: null },
            { garmin_activity_id: 3, date: '2026-10-08', sport: 'running', laps: laps(splitsOutdoor), kind: 'tempo' },
            { garmin_activity_id: 4, date: '2026-10-09', sport: 'treadmill_running', laps: laps(splitsTreadmill), kind: null },
            // Matched to a 4×4 but run as a 3×10: its shape disagrees, so it is no reference.
            { garmin_activity_id: 5, date: '2026-10-12', sport: 'running', laps: laps(splits3x10), kind: 'intervals' },
        ])).toEqual([
            { garmin_activity_id: 1, date: '2026-10-01', kind: 'tempo', environment: 'outdoor', pace_at_hr: 358 },
            { garmin_activity_id: 2, date: '2026-10-05', kind: 'intervals', environment: 'outdoor', pace_at_hr: 297 },
        ])
    })
})

describe('referenceFor', () => {
    const s = (date: string, pace_at_hr: number, over: Partial<HistorySession> = {}): HistorySession =>
        ({ garmin_activity_id: Number(date.replaceAll('-', '')), date, kind: 'tempo', environment: 'outdoor', pace_at_hr, ...over })

    it('is the median of the last three same-kind, same-environment sessions within 84 days before the run', () => {
        const sessions = [s('2026-08-01', 250), s('2026-10-20', 300), s('2026-11-03', 290), s('2026-11-10', 310), s('2026-11-17', 280)]
        expect(referenceFor(sessions, 'tempo', 'outdoor', '2026-11-18')).toBe(290)
    })

    it('averages two, and gives none for one, for another kind or environment, or for the run\'s own day', () => {
        expect(referenceFor([s('2026-11-03', 290), s('2026-11-10', 301)], 'tempo', 'outdoor', '2026-11-18')).toBe(296)
        expect(referenceFor([s('2026-11-10', 300)], 'tempo', 'outdoor', '2026-11-18')).toBeNull()
        expect(referenceFor([s('2026-11-03', 290), s('2026-11-10', 300, { kind: 'intervals' })], 'tempo', 'outdoor', '2026-11-18')).toBeNull()
        expect(referenceFor([s('2026-11-03', 290), s('2026-11-10', 300, { environment: 'treadmill' })], 'tempo', 'outdoor', '2026-11-18')).toBeNull()
        expect(referenceFor([s('2026-11-03', 290), s('2026-11-18', 300)], 'tempo', 'outdoor', '2026-11-18')).toBeNull()
    })
})

describe('treadmill belt speeds (§7.3)', () => {
    it("marks a corrected run's session, and a treadmill reference counts corrected sessions only", () => {
        const [session] = historySessions([{ garmin_activity_id: 9, date: '2026-10-01', sport: 'treadmill_running', laps: laps(splits3x10), kind: 'tempo', corrected: true }])
        expect(session).toMatchObject({ environment: 'treadmill', corrected: true })
        const s = (date: string, pace_at_hr: number, corrected?: true): HistorySession =>
            ({ garmin_activity_id: Number(date.replaceAll('-', '')), date, kind: 'tempo', environment: 'treadmill', pace_at_hr, ...(corrected ? { corrected } : {}) })
        expect(referenceFor([s('2026-11-03', 330), s('2026-11-10', 340)], 'tempo', 'treadmill', '2026-11-18')).toBeNull()
        expect(referenceFor([s('2026-11-03', 290, true), s('2026-11-10', 300, true), s('2026-11-12', 340)], 'tempo', 'treadmill', '2026-11-18')).toBe(295)
    })
})

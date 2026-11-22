import { describe, it, expect, vi } from 'vitest'
import type { GarminClient } from 'garmin-auth/client'
import month from './__fixtures__/calendar-month.json'
import { findScheduleEntry } from './watch-garmin'

const clientAnswering = (answer: () => Promise<unknown>) => ({ connectapi: vi.fn(answer) }) as unknown as GarminClient & { connectapi: ReturnType<typeof vi.fn> }

describe('findScheduleEntry (T7)', () => {
    it("finds the one entry for the workout on its date, reading that date's month", async () => {
        const garmin = clientAnswering(async () => month)
        expect(await findScheduleEntry(garmin, 2001, '2026-11-24')).toBe(1001)
        expect(garmin.connectapi).toHaveBeenCalledWith('/calendar-service/year/2026/month/10')
    })

    it('finds nothing for another workout, or the same workout on another date', async () => {
        const garmin = clientAnswering(async () => month)
        expect(await findScheduleEntry(garmin, 9999, '2026-11-24')).toBeNull()
        expect(await findScheduleEntry(garmin, 2001, '2026-11-25')).toBeNull()
    })

    it('finds nothing when the calendar cannot be read, or reads as something else', async () => {
        expect(await findScheduleEntry(clientAnswering(async () => { throw new Error('connectapi /calendar-service → 500') }), 2001, '2026-11-24')).toBeNull()
        expect(await findScheduleEntry(clientAnswering(async () => ({ items: [] })), 2001, '2026-11-24')).toBeNull()
    })

    it('refuses to guess between two entries for the same workout and date', async () => {
        const twice = { calendarItems: [
            { id: 1001, itemType: 'workout', workoutId: 2001, date: '2026-11-24' },
            { id: 1003, itemType: 'workout', workoutId: 2001, date: '2026-11-24' },
        ] }
        expect(await findScheduleEntry(clientAnswering(async () => twice), 2001, '2026-11-24')).toBeNull()
    })
})

import { describe, it, expect } from 'vitest'
import { toNaiveLocal } from './naive-time'

describe('toNaiveLocal', () => {
    it('re-expresses a real interval as wall-clock time in the zone, keeping the event id', () => {
        expect(toNaiveLocal({ start: '2026-10-07T04:00:00Z', end: '2026-10-07T04:45:00Z', eventId: 'e1' }, 'Europe/Helsinki')).toEqual({
            start: '2026-10-07T07:00:00',
            end: '2026-10-07T07:45:00',
            eventId: 'e1',
        })
    })

    it('omits eventId when the interval had none', () => {
        expect(toNaiveLocal({ start: '2026-10-07T04:00:00Z', end: '2026-10-07T05:00:00Z' }, 'UTC')).toEqual({
            start: '2026-10-07T04:00:00',
            end: '2026-10-07T05:00:00',
        })
    })
})

import { describe, it, expect } from 'vitest'
import { dayLabel, formatDuration, formatKm, formatPace, formatPaceRange, weekLabel } from './format'

describe('format', () => {
    it('writes durations as h:mm:ss, or m:ss under an hour', () => {
        expect(formatDuration(6300)).toBe('1:45:00')
        expect(formatDuration(3605)).toBe('1:00:05')
        expect(formatDuration(1340)).toBe('22:20')
        expect(formatDuration(599)).toBe('9:59')
    })

    it('writes paces per km, and a range only when its ends differ', () => {
        expect(formatPace(268)).toBe('4:28/km')
        expect(formatPace(299.4)).toBe('4:59/km')
        expect(formatPaceRange([330, 372])).toBe('5:30–6:12/km')
        expect(formatPaceRange([299, 299])).toBe('4:59/km')
    })

    it('writes kilometres with at most one decimal', () => {
        expect(formatKm(12)).toBe('12 km')
        expect(formatKm(12.5)).toBe('12.5 km')
        expect(formatKm(21.1)).toBe('21.1 km')
        expect(formatKm(9.96)).toBe('10 km')
    })

    it('labels a week by its dates, across a month or a year, and a day by its weekday', () => {
        expect(weekLabel('2026-11-16')).toBe('16–22 Nov')
        expect(weekLabel('2026-11-30')).toBe('30 Nov – 6 Dec')
        expect(weekLabel('2026-12-28')).toBe('28 Dec – 3 Jan')
        expect(dayLabel('2026-11-24')).toBe('Tue 24 Nov')
    })
})

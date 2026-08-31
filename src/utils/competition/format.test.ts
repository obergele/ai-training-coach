import { describe, it, expect } from 'vitest'
import {
    formatDistance,
    formatDuration,
    formatLoad,
    formatSessionDate,
    formatTe,
    formatTime,
} from './format'

describe('formatDuration', () => {
    it('renders minutes under an hour', () => {
        expect(formatDuration(45)).toBe('45m')
        expect(formatDuration(1)).toBe('1m')
    })

    it('renders whole hours without a stray zero', () => {
        expect(formatDuration(60)).toBe('1h')
        expect(formatDuration(180)).toBe('3h')
    })

    it('renders hours and minutes', () => {
        expect(formatDuration(105)).toBe('1h 45m')
        expect(formatDuration(62)).toBe('1h 2m')
    })

    // Production has duration_minutes nullable even though init.sql does not.
    it('renders an em dash for null', () => {
        expect(formatDuration(null)).toBe('—')
    })

    // A zero-minute session is data, not absence. It must not read as a dash.
    it('renders zero as zero', () => {
        expect(formatDuration(0)).toBe('0m')
    })
})

describe('formatDistance', () => {
    it('renders one decimal for the box face', () => {
        expect(formatDistance(8.2, 1)).toBe('8.2 km')
        expect(formatDistance(11, 1)).toBe('11.0 km')
    })

    it('renders two decimals for the sheet', () => {
        expect(formatDistance(8.2, 2)).toBe('8.20 km')
        expect(formatDistance(18.44, 2)).toBe('18.44 km')
    })

    it('renders an em dash for null', () => {
        expect(formatDistance(null, 1)).toBe('—')
        expect(formatDistance(null, 2)).toBe('—')
    })
})

describe('formatTe', () => {
    it('renders one decimal', () => {
        expect(formatTe(3.4)).toBe('3.4')
        expect(formatTe(0)).toBe('0.0')
        expect(formatTe(5)).toBe('5.0')
    })

    it('renders an em dash for null', () => {
        expect(formatTe(null)).toBe('—')
    })
})

describe('formatLoad', () => {
    it('renders the integer', () => {
        expect(formatLoad(212)).toBe('212')
        expect(formatLoad(0)).toBe('0')
    })

    it('renders an em dash for null', () => {
        expect(formatLoad(null)).toBe('—')
    })
})

describe('formatTime', () => {
    // Production has session_time nullable; a null must render the same dash
    // the other formatters use, not the string 'null' and not a throw.
    it('renders the trimmed HH:mm value', () => {
        expect(formatTime('07:15')).toBe('07:15')
    })

    it('renders an em dash for null', () => {
        expect(formatTime(null)).toBe('—')
    })
})

describe('formatSessionDate', () => {
    // 2026-08-25 is a Tuesday. A bare 'yyyy-MM-dd' is read at face value, the
    // same rule the RPCs use for sessions.date — no timezone shifting.
    it('renders a short weekday, day, month and year', () => {
        expect(formatSessionDate('2026-08-25')).toBe('Tue 25 Aug 2026')
    })

    it('does not shift the day across a month boundary', () => {
        expect(formatSessionDate('2026-09-01')).toBe('Tue 1 Sep 2026')
    })
})

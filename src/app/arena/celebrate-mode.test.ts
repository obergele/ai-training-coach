import { describe, it, expect } from 'vitest'
import { parseCelebrate } from './celebrate-mode'

describe('parseCelebrate', () => {
    // '1' is kept, and kept meaning 'self', so src/app/log/actions.ts -- which
    // appends celebrate=1 after a logged workout -- is not touched by this wave.
    it('maps the existing 1 to self', () => {
        expect(parseCelebrate('1')).toBe('self')
    })

    it('maps opponent to opponent', () => {
        expect(parseCelebrate('opponent')).toBe('opponent')
    })

    it('returns null for a missing parameter', () => {
        expect(parseCelebrate(undefined)).toBeNull()
    })

    it('returns null for anything else a stranger can type', () => {
        expect(parseCelebrate('true')).toBeNull()
        expect(parseCelebrate('0')).toBeNull()
        expect(parseCelebrate('self')).toBeNull()
        expect(parseCelebrate('<script>')).toBeNull()
    })

    // Next hands back an array when a query key repeats. First entry wins,
    // which is the behaviour page.tsx has had since Wave 5.
    it('takes the first entry when the parameter repeats', () => {
        expect(parseCelebrate(['1', '0'])).toBe('self')
        expect(parseCelebrate(['opponent', '1'])).toBe('opponent')
        expect(parseCelebrate(['0', '1'])).toBeNull()
    })
})

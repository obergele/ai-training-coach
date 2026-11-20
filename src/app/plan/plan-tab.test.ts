import { describe, it, expect } from 'vitest'
import { parsePlanTab } from './plan-tab'

describe('parsePlanTab', () => {
    it('reads overall and running, and falls back to overall for anything else', () => {
        expect(parsePlanTab('running')).toBe('running')
        expect(parsePlanTab('overall')).toBe('overall')
        expect(parsePlanTab(undefined)).toBe('overall')
        expect(parsePlanTab('arena')).toBe('overall')
        expect(parsePlanTab(['running', 'overall'])).toBe('overall')
    })
})

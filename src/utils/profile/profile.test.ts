import { describe, it, expect } from 'vitest'
import {
    resolveDisplayName,
    displayNameOrFallback,
    displayNameSchema,
    FALLBACK_DISPLAY_NAME,
    type Profile,
} from './profile'

function makeProfile(display_name: string): Profile {
    return { id: '11111111-1111-1111-1111-111111111111', display_name, created_at: '2026-08-19T00:00:00Z' }
}

describe('resolveDisplayName', () => {
    it('falls back to PLAYER when there is no profile row', () => {
        expect(resolveDisplayName(null)).toBe('PLAYER')
    })

    it('falls back to PLAYER when the display name is empty', () => {
        expect(resolveDisplayName(makeProfile(''))).toBe(FALLBACK_DISPLAY_NAME)
    })

    it('falls back to PLAYER when the display name is only whitespace', () => {
        expect(resolveDisplayName(makeProfile('   '))).toBe(FALLBACK_DISPLAY_NAME)
    })

    it('returns the display name, trimmed, when one is set', () => {
        expect(resolveDisplayName(makeProfile('  Otto  '))).toBe('Otto')
    })

    it('never surfaces an email address for an unset name', () => {
        // The contract that matters: the fallback is a constant, not anything
        // derived from the user. A profile row never holds an email at all.
        expect(resolveDisplayName(makeProfile(''))).not.toContain('@')
    })
})

describe('displayNameSchema', () => {
    it('rejects an empty string', () => {
        expect(displayNameSchema.safeParse('').success).toBe(false)
    })

    it('rejects a whitespace-only string', () => {
        expect(displayNameSchema.safeParse('   ').success).toBe(false)
    })

    it('rejects 41 characters', () => {
        expect(displayNameSchema.safeParse('a'.repeat(41)).success).toBe(false)
    })

    it('accepts exactly 40 characters', () => {
        expect(displayNameSchema.safeParse('a'.repeat(40)).success).toBe(true)
    })

    it('trims surrounding whitespace from the parsed value', () => {
        const result = displayNameSchema.safeParse('  Otto  ')
        expect(result.success).toBe(true)
        if (result.success) expect(result.data).toBe('Otto')
    })
})

describe('displayNameOrFallback', () => {
    it('returns a trimmed name', () => {
        expect(displayNameOrFallback('  Ada  ')).toBe('Ada')
    })

    it('falls back on an empty string', () => {
        expect(displayNameOrFallback('')).toBe(FALLBACK_DISPLAY_NAME)
    })

    it('falls back on a whitespace-only name', () => {
        expect(displayNameOrFallback('   ')).toBe(FALLBACK_DISPLAY_NAME)
    })

    it('falls back on null and undefined', () => {
        expect(displayNameOrFallback(null)).toBe(FALLBACK_DISPLAY_NAME)
        expect(displayNameOrFallback(undefined)).toBe(FALLBACK_DISPLAY_NAME)
    })
})

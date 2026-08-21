import { describe, it, expect, vi } from 'vitest'
import { StrictMode } from 'react'
import { renderHook } from '@testing-library/react'
import type { CelebrateMode } from './celebrate-mode'
import { useCelebration } from './use-celebration'

function mockReducedMotion(reduced: boolean) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: reduced && query.includes('reduce'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    })) as never
}

describe('useCelebration', () => {
    it('is null when no mode is set', () => {
        mockReducedMotion(false)
        expect(renderHook(() => useCelebration(null)).result.current).toBeNull()
    })

    it('returns the mode on the first render', () => {
        mockReducedMotion(false)
        expect(renderHook(() => useCelebration('self')).result.current).toBe('self')
    })

    it('stays set across re-renders of the same mount, then never fires again', () => {
        mockReducedMotion(false)
        const { result, rerender } = renderHook(({ f }) => useCelebration(f), {
            initialProps: { f: 'self' as CelebrateMode | null },
        })
        expect(result.current).toBe('self')
        rerender({ f: null })
        expect(result.current).toBeNull()
        rerender({ f: 'self' })
        // The mount already spent its one celebration.
        expect(result.current).toBeNull()
    })

    it('is null under prefers-reduced-motion even with a mode set', () => {
        mockReducedMotion(true)
        expect(renderHook(() => useCelebration('self')).result.current).toBeNull()
    })

    it('returns the mode it was given, so the caller knows who scored', () => {
        mockReducedMotion(false)
        expect(renderHook(() => useCelebration('opponent')).result.current).toBe('opponent')
    })

    // The single-fire gate is about the celebration, not about which one.
    // Two different modes in one session still get exactly one animation.
    it('spends the gate across modes, not per mode', () => {
        mockReducedMotion(false)
        const { result, rerender } = renderHook(({ f }) => useCelebration(f), {
            initialProps: { f: 'self' as CelebrateMode | null },
        })
        expect(result.current).toBe('self')
        rerender({ f: 'opponent' })
        expect(result.current).toBeNull()
    })
})

// Next wraps the App Router tree in React.StrictMode whenever reactStrictMode
// is unset, which it is here, so this is what `next dev` actually runs.
// StrictMode invokes the render function twice on mount and discards the first
// call's return value; a gate that spends itself DURING render therefore
// returns true to nobody and false to React.
describe('useCelebration under StrictMode', () => {
    it('fires on mount even though StrictMode invokes the render twice', () => {
        mockReducedMotion(false)
        const { result } = renderHook(() => useCelebration('self'), { wrapper: StrictMode })
        expect(result.current).toBe('self')
    })
})

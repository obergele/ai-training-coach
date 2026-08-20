import { describe, it, expect, vi } from 'vitest'
import { StrictMode } from 'react'
import { renderHook } from '@testing-library/react'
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
    it('is false when the flag is not set', () => {
        mockReducedMotion(false)
        expect(renderHook(() => useCelebration(false)).result.current).toBe(false)
    })

    it('is true on the first render when the flag is set', () => {
        mockReducedMotion(false)
        expect(renderHook(() => useCelebration(true)).result.current).toBe(true)
    })

    it('stays true across re-renders of the same mount, then never fires again', () => {
        mockReducedMotion(false)
        const { result, rerender } = renderHook(({ f }) => useCelebration(f), {
            initialProps: { f: true },
        })
        expect(result.current).toBe(true)
        rerender({ f: false })
        expect(result.current).toBe(false)
        rerender({ f: true })
        // The mount already spent its one celebration.
        expect(result.current).toBe(false)
    })

    it('is false under prefers-reduced-motion even with the flag set', () => {
        mockReducedMotion(true)
        expect(renderHook(() => useCelebration(true)).result.current).toBe(false)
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
        const { result } = renderHook(() => useCelebration(true), { wrapper: StrictMode })
        expect(result.current).toBe(true)
    })
})

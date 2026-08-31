import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ArenaToastStack, TOAST_DURATION_MS, type ArenaToast } from './arena-toast'

const toast: ArenaToast = {
    id: 't1',
    title: 'Johtoasema vaihtunut',
    body: 'Linus kävi treenaamassa, kun sä vaan laiskottelet (1-2).',
    accent: 'lime',
}

function manyToasts(count: number): ArenaToast[] {
    return Array.from({ length: count }, (_, i) => ({ ...toast, id: `t${i}`, title: `Toast ${i}` }))
}

afterEach(() => {
    vi.useRealTimers()
})

describe('ArenaToastStack', () => {
    it('announces politely without stealing focus', () => {
        render(<ArenaToastStack toasts={[toast]} onDismiss={vi.fn()} />)

        const region = screen.getByRole('status')

        expect(region).toHaveAttribute('aria-live', 'polite')
        expect(region).not.toHaveFocus()
        expect(screen.getByTestId('arena-toast')).not.toHaveFocus()
        expect(document.body).toHaveFocus()
    })

    // The live region has to exist BEFORE a toast is put into it. A region that
    // appears at the same instant as its first child is routinely missed by
    // screen readers, which is why this renders an empty landmark rather than
    // returning null.
    it('keeps an empty live region mounted when there is nothing to announce', () => {
        render(<ArenaToastStack toasts={[]} onDismiss={vi.fn()} />)

        expect(screen.getByRole('status')).toBeInTheDocument()
        expect(screen.queryByTestId('arena-toast')).not.toBeInTheDocument()
    })

    /**
     * Named for what it can actually check. jsdom does no layout, so this is a
     * class-list assertion and nothing more: it pins the anchor the FR's "must
     * not cover the hero scoreboard" rule depends on, and it pins that the only
     * thing taking a pointer event is the 44px dismiss button. Whether the
     * rendered stack really clears the hero at 360px is a browser measurement,
     * recorded in the round-1 fix report -- not something this file can prove.
     */
    it('anchors to the bottom, above the nav, and takes pointer events only on its dismiss button', () => {
        render(<ArenaToastStack toasts={[toast]} onDismiss={vi.fn()} />)

        const region = screen.getByRole('status')

        expect(region.className).toContain('fixed')
        // 5rem: clear of the 4rem fixed bottom nav, and nowhere near the hero.
        expect(region.className).toContain('bottom-20')
        expect(region.className).not.toContain('top-')
        expect(region.className).toContain('pointer-events-none')

        expect(screen.getByTestId('arena-toast').className).toContain('pointer-events-none')
        expect(screen.getByRole('button', { name: /dismiss/i }).className).toContain(
            'pointer-events-auto',
        )
    })

    it('dismisses on tap', async () => {
        const onDismiss = vi.fn()
        render(<ArenaToastStack toasts={[toast]} onDismiss={onDismiss} />)

        await userEvent.click(screen.getByRole('button', { name: /dismiss/i }))

        expect(onDismiss).toHaveBeenCalledWith(toast.id)
    })

    it('auto-dismisses after about five seconds', () => {
        vi.useFakeTimers()
        const onDismiss = vi.fn()
        render(<ArenaToastStack toasts={[toast]} onDismiss={onDismiss} />)

        expect(onDismiss).not.toHaveBeenCalled()

        act(() => {
            vi.advanceTimersByTime(TOAST_DURATION_MS)
        })

        expect(onDismiss).toHaveBeenCalledWith(toast.id)
    })

    it('drops its auto-dismiss timer on unmount', () => {
        vi.useFakeTimers()
        const onDismiss = vi.fn()
        const { unmount } = render(<ArenaToastStack toasts={[toast]} onDismiss={onDismiss} />)

        unmount()
        act(() => {
            vi.advanceTimersByTime(TOAST_DURATION_MS)
        })

        expect(onDismiss).not.toHaveBeenCalled()
    })

    it('renders at most three', () => {
        render(<ArenaToastStack toasts={manyToasts(5)} onDismiss={vi.fn()} />)

        const pills = screen.getAllByTestId('arena-toast')

        expect(pills).toHaveLength(3)
        // The newest survive: the stack drops from the top, not the bottom.
        expect(pills.map((pill) => pill.textContent)).toEqual([
            expect.stringContaining('Toast 2'),
            expect.stringContaining('Toast 3'),
            expect.stringContaining('Toast 4'),
        ])
    })

    it("wears the actor's accent", () => {
        render(
            <ArenaToastStack
                toasts={[toast, { ...toast, id: 't2', accent: 'cyan' }]}
                onDismiss={vi.fn()}
            />,
        )

        const [lime, cyan] = screen.getAllByTestId('arena-toast')

        expect(lime).toHaveAttribute('data-accent', 'lime')
        expect(lime.style.getPropertyValue('--arena-accent')).toBe('var(--arena-lime)')
        expect(cyan).toHaveAttribute('data-accent', 'cyan')
        expect(cyan.style.getPropertyValue('--arena-accent')).toBe('var(--arena-cyan)')
    })

    it('shows the finished copy it was handed, and does not re-derive it', () => {
        render(<ArenaToastStack toasts={[toast]} onDismiss={vi.fn()} />)

        expect(screen.getByText('Johtoasema vaihtunut')).toBeInTheDocument()
        expect(
            screen.getByText('Linus kävi treenaamassa, kun sä vaan laiskottelet (1-2).'),
        ).toBeInTheDocument()
    })

    it('renders no drop-in animation under reduced motion', () => {
        render(<ArenaToastStack toasts={[toast]} onDismiss={vi.fn()} />)

        expect(screen.getByTestId('arena-toast').className).toContain('motion-reduce:animate-none')
    })
})

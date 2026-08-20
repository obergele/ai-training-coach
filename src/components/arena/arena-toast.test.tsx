import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ArenaToastStack, TOAST_DURATION_MS, type ArenaToast } from './arena-toast'

const toast: ArenaToast = {
    id: 't1',
    title: 'Lead Stolen!',
    body: 'Linus just logged a RUN session and took the lead (1-2).',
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

    // Spec FR: a toast must never cover the hero scoreboard. It floats above
    // the tab strip at the top of the viewport, and the container itself is
    // transparent to pointers so it cannot swallow a tap meant for the page.
    it('floats clear of the hero scoreboard and never blocks a tap', () => {
        render(<ArenaToastStack toasts={[toast]} onDismiss={vi.fn()} />)

        const region = screen.getByRole('status')

        expect(region.className).toContain('fixed')
        expect(region.className).toContain('top-2')
        expect(region.className).toContain('pointer-events-none')
        expect(screen.getByTestId('arena-toast').className).toContain('pointer-events-auto')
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

        expect(screen.getByText('Lead Stolen!')).toBeInTheDocument()
        expect(
            screen.getByText('Linus just logged a RUN session and took the lead (1-2).'),
        ).toBeInTheDocument()
    })

    it('renders no drop-in animation under reduced motion', () => {
        render(<ArenaToastStack toasts={[toast]} onDismiss={vi.fn()} />)

        expect(screen.getByTestId('arena-toast').className).toContain('motion-reduce:animate-none')
    })
})

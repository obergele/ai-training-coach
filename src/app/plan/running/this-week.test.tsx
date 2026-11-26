import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { WorkoutView } from '@/utils/running/tab/view'
import { ThisWeek } from './this-week'

const row = (over: Partial<WorkoutView>): WorkoutView => ({
    id: 'w', slot: 1, title: '3×10 min', notes: '2 km easy. 3 × 10 min at 158–166 bpm.', distance: '9.5 km',
    target: '158–166 bpm (~4:41/km)', status: 'planned', actual: null, scheduled: null, ...over,
})

describe('ThisWeek (§9.2 item 4)', () => {
    it("shows each run's day, title, distance and target, what was done, and what was missed", () => {
        render(<ThisWeek startsOn={null} onSaveBeltSpeedsAction={vi.fn()} workouts={[
            row({ id: 'a', status: 'completed', actual: '9.6 km · 5:02/km · 158 bpm' }),
            row({ id: 'b', slot: 2, title: 'Long run 14 km', distance: '14 km', target: '≤ 152 bpm', scheduled: 'Sat 28 Nov' }),
            row({ id: 'c', slot: 3, title: 'Easy 6 km + strides', status: 'missed' }),
        ]} />)
        expect(screen.queryByText('Not scheduled yet')).toBeNull()
        expect(screen.getByText('Sat 28 Nov')).toBeInTheDocument()
        expect(screen.getByText('14 km · ≤ 152 bpm')).toBeInTheDocument()
        expect(screen.getByText('Done: 9.6 km · 5:02/km · 158 bpm')).toBeInTheDocument()
        expect(screen.getByText('Missed', { ignore: '.sr-only' })).toBeInTheDocument()
    })

    it('says "Not scheduled yet" only of a planned run with no session (Wave 2c plan decision C15)', () => {
        render(<ThisWeek startsOn={null} onSaveBeltSpeedsAction={vi.fn()} workouts={[
            row({ id: 'a', status: 'planned' }),
            row({ id: 'b', slot: 2, status: 'completed', actual: '14.1 km · 5:44/km · 146 bpm' }),
            row({ id: 'c', slot: 3, status: 'completed', actual: '6 km · 5:50/km · 144 bpm', scheduled: 'Thu 26 Nov' }),
        ]} />)
        const [planned, doneEarly, done] = screen.getAllByRole('listitem')
        expect(within(planned).getByText('Not scheduled yet')).toBeInTheDocument()
        expect(within(doneEarly).queryByText('Not scheduled yet')).toBeNull()
        expect(within(done).getByText('Thu 26 Nov')).toBeInTheDocument()
    })

    it("gives each row's status icon a text equivalent, said once", () => {
        render(<ThisWeek startsOn={null} onSaveBeltSpeedsAction={vi.fn()} workouts={[
            row({ id: 'a', status: 'completed', actual: '9.6 km · 5:02/km · 158 bpm' }),
            row({ id: 'b', slot: 2, status: 'planned' }),
            row({ id: 'c', slot: 3, status: 'missed' }),
        ]} />)
        const [done, planned, missed] = screen.getAllByRole('listitem')
        expect(within(done).getByText('Done')).toHaveClass('sr-only')
        expect(within(planned).getByText('Planned')).toHaveClass('sr-only')
        expect(within(missed).getByText('Missed', { selector: '.sr-only' })).toBeInTheDocument()
        // The visible Missed line is for sighted readers; a screen reader already heard the status.
        expect(within(missed).getByText('Missed', { ignore: '.sr-only' })).toHaveAttribute('aria-hidden', 'true')
    })

    it("keeps a run's notes behind a tap", () => {
        const { container } = render(<ThisWeek startsOn={null} onSaveBeltSpeedsAction={vi.fn()} workouts={[row({})]} />)
        expect(container.querySelector('details')).not.toHaveAttribute('open')
        expect(screen.getByText('2 km easy. 3 × 10 min at 158–166 bpm.')).toBeInTheDocument()
    })

    it('says when a plan that has not begun starts', () => {
        render(<ThisWeek startsOn="Mon 30 Nov" onSaveBeltSpeedsAction={vi.fn()} workouts={[]} />)
        expect(screen.getByText('Your plan starts Mon 30 Nov.')).toBeInTheDocument()
    })

    it("offers Belt speeds on a row that has the form, with its status, and nowhere else (treadmill belt speeds §4)", () => {
        render(<ThisWeek startsOn={null} onSaveBeltSpeedsAction={vi.fn()} workouts={[
            row({ id: 'a', belt: { rows: [{ label: 'Run', amount: '8 km', speed: '' }], status: 'saved', statusText: 'Saved. It is applied when the run syncs.', note: null } }),
            row({ id: 'b', slot: 2 }),
        ]} />)
        const [treadmill, outdoor] = screen.getAllByRole('listitem')
        expect(within(treadmill).getByRole('button', { name: 'Belt speeds' })).toBeInTheDocument()
        expect(within(treadmill).getByText('Saved. It is applied when the run syncs.')).toBeInTheDocument()
        expect(within(outdoor).queryByRole('button', { name: 'Belt speeds' })).toBeNull()
    })
})

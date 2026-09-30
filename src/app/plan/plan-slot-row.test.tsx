import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PlanSlotRow } from './plan-slot-row'
import type { PlannedSlot } from '@/utils/planner/schedule'

function renderRow(slot: PlannedSlot, activityName = 'Run') {
    return render(<ul><PlanSlotRow slot={slot} activityName={activityName} /></ul>)
}

describe('PlanSlotRow', () => {
    it('renders a freshly scheduled manual slot as before: name and time', () => {
        renderRow({ activityTypeId: 'run', date: '2026-10-07', time: '07:00:00' })
        expect(screen.getByText('Run')).toBeInTheDocument()
        expect(screen.getByText('07:00')).toBeInTheDocument()
    })

    it('marks an unplaceable slot', () => {
        renderRow({ activityTypeId: 'run', date: '2026-10-07', time: null, unplaceable: true })
        expect(screen.getByText('No free slot')).toBeInTheDocument()
    })

    it('shows a coach row’s title, intensity, source, time, duration and activity', () => {
        renderRow({
            activityTypeId: 'run', date: '2026-10-09', time: '07:00:00', durationMinutes: 60,
            details: { id: 'r1', title: 'Intervals 6×3 min', notes: '15 min warm-up.', intensity: 'hard', source: 'agent' },
        })
        expect(screen.getByText('Intervals 6×3 min')).toBeInTheDocument()
        expect(screen.getByText('hard')).toBeInTheDocument()
        expect(screen.getByText('Coach')).toBeInTheDocument()
        expect(screen.getByText('07:00 · 60 min · Run')).toBeInTheDocument()
        expect(screen.getByText('15 min warm-up.').closest('details')).not.toBeNull()
    })

    it('renders a commitment locked', () => {
        renderRow({
            activityTypeId: 'tennis', date: '2026-10-06', time: '18:00:00', durationMinutes: 90,
            details: { id: 'c1', title: 'Tennis practice', notes: null, intensity: null, source: 'commitment' },
        }, 'Tennis')
        expect(screen.getByLabelText('Fixed commitment')).toBeInTheDocument()
        expect(screen.getByText('Fixed')).toBeInTheDocument()
        expect(screen.queryByText('easy')).not.toBeInTheDocument()
    })
})

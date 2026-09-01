import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeSessionDetail } from '@/test/arena-fixtures'
import { SessionDetailSheet } from './session-detail-sheet'

const run = makeSessionDetail({
    category: 'RUN',
    activityName: 'Morning Run',
    date: '2026-08-25',
    time: '07:15',
    durationMinutes: 45,
    distanceKm: 8.2,
    aerobicTe: 3.4,
    anaerobicTe: 0.8,
    load: 212,
})

const gym = makeSessionDetail({
    category: 'GYM',
    activityName: 'Evening Gym',
    time: '18:40',
    durationMinutes: 60,
    distanceKm: null,
    aerobicTe: 1.2,
    anaerobicTe: 2.1,
    load: 148,
})

function renderSheet(sessions = [run], onOpenChange = vi.fn()) {
    render(
        <SessionDetailSheet
            open
            onOpenChange={onOpenChange}
            playerName="Ada"
            date="2026-08-25"
            sessions={sessions}
            accent="cyan"
        />,
    )
    return onOpenChange
}

describe('SessionDetailSheet', () => {
    it('titles the sheet with the player and the date', () => {
        renderSheet()

        expect(screen.getByRole('dialog')).toHaveTextContent('Ada')
        expect(screen.getByRole('dialog')).toHaveTextContent('Tue 25 Aug 2026')
    })

    it('renders every stat of a session', () => {
        renderSheet()
        const card = screen.getByTestId('session-card-0')

        expect(card).toHaveTextContent('Morning Run')
        expect(card).toHaveTextContent('07:15')
        expect(card).toHaveTextContent('45m')
        expect(card).toHaveTextContent('8.20 km')
        expect(card).toHaveTextContent('3.4')
        expect(card).toHaveTextContent('0.8')
        expect(card).toHaveTextContent('212')
    })

    it('renders one card per session, in the order given', () => {
        renderSheet([run, gym])

        expect(screen.getAllByTestId(/^session-card-/)).toHaveLength(2)
        expect(screen.getByTestId('session-card-0')).toHaveTextContent('Morning Run')
        expect(screen.getByTestId('session-card-1')).toHaveTextContent('Evening Gym')
    })

    // A gym session has no distance. The row is omitted, not dashed — a dash
    // would imply the value is missing rather than inapplicable.
    it('omits the distance row for a session without one', () => {
        renderSheet([gym])

        expect(screen.getByTestId('session-card-0')).not.toHaveTextContent('Distance')
    })

    it('renders an em dash for a null training effect', () => {
        // load is deliberately left at its default (212) here. Nulling it
        // alongside the TE fields would let formatLoad's own em dash satisfy
        // the assertion below even if the TE fields rendered something else
        // entirely — this isolates the dash to the TE fields, and the second
        // assertion is a positive control proving load rendered as a number
        // rather than also contributing a dash.
        renderSheet([makeSessionDetail({ aerobicTe: null, anaerobicTe: null })])
        const card = screen.getByTestId('session-card-0')

        expect(card).toHaveTextContent('—')
        expect(card).toHaveTextContent('212')
    })

    // Read-only for both players. The sheet is a scoreboard, not an editor.
    it('offers no edit or delete affordance', () => {
        renderSheet([run, gym])

        // Positive control: a button does render (Close), so the absences
        // below are not an artefact of queryByRole failing to find any button
        // at all.
        expect(screen.getByRole('button', { name: /close/i })).toBeInTheDocument()
        expect(screen.queryByRole('link')).toBeNull()
        expect(screen.queryByRole('button', { name: /edit|delete/i })).toBeNull()
    })

    it('closes on Escape', async () => {
        const onOpenChange = renderSheet()

        await userEvent.keyboard('{Escape}')

        expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it('closes on the close control', async () => {
        const onOpenChange = renderSheet()

        await userEvent.click(screen.getByRole('button', { name: /close/i }))

        expect(onOpenChange).toHaveBeenCalledWith(false)
    })
})

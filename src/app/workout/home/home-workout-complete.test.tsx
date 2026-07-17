import { describe, it, expect, vi } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HomeWorkout, type HomeExercise } from './home-workout'

// Contract under test — completion flow:
// Tapping a card's "Mark Complete" button calls `onLogExerciseAction` with
// the card's current input values, drops the completed exercise out of the
// pool for the rest of the day, and redraws ALL visible cards from the
// remaining (not-yet-completed) exercises. Completed exercises never
// reappear; when none remain, a message matching /all exercises completed/i
// replaces the cards. On `{ error }` the component shows a role="alert"
// message matching /failed/i, keeps the current cards, and does not advance
// the counter. Repeated taps while a save is in flight are ignored.
// Full prop/type contract: see home-workout.test.tsx.

function makeExercise(
    overrides: Partial<HomeExercise> & Pick<HomeExercise, 'id' | 'name'>,
): HomeExercise {
    return {
        exercise_type: 'sets_reps',
        default_sets: 2,
        default_reps: 10,
        default_duration_seconds: null,
        per_side: false,
        instructions: `Instructions for ${overrides.name}`,
        sort_order: 0,
        last_completed_at: null,
        last_sets: null,
        last_reps: null,
        last_duration_seconds: null,
        ...overrides,
    }
}

const alpha = makeExercise({ id: 'ex-alpha', name: 'Alpha Hold' })
const bravo = makeExercise({ id: 'ex-bravo', name: 'Bravo Slide' })
const charlie = makeExercise({ id: 'ex-charlie', name: 'Charlie Plank' })
const delta = makeExercise({ id: 'ex-delta', name: 'Delta Raise' })

describe('HomeWorkout - logging a completed exercise', () => {
    it('logs the completed exercise with the edited field values', async () => {
        const user = userEvent.setup()
        const onLogExerciseAction = vi
            .fn()
            .mockResolvedValue({ completed_at: '2026-07-15T10:00:00.000Z' })
        render(
            <HomeWorkout
                pool={[alpha, bravo, charlie, delta]}
                initialExercises={[alpha, bravo, charlie]}
                onLogExerciseAction={onLogExerciseAction}
            />,
        )

        const card = screen.getByRole('article', { name: /alpha hold/i })
        const reps = within(card).getByLabelText(/reps/i)
        await user.clear(reps)
        await user.type(reps, '15')
        await user.click(within(card).getByRole('button', { name: /mark complete/i }))

        await waitFor(() => {
            expect(onLogExerciseAction).toHaveBeenCalledWith(
                expect.objectContaining({ exercise_id: 'ex-alpha', sets: 2, reps: 15 }),
            )
        })
    })

    it('sends duration instead of reps for time-based exercises', async () => {
        const user = userEvent.setup()
        const onLogExerciseAction = vi
            .fn()
            .mockResolvedValue({ completed_at: '2026-07-15T10:00:00.000Z' })
        const hold = makeExercise({
            id: 'ex-hold',
            name: 'Spanish Squat Hold',
            exercise_type: 'sets_time',
            default_sets: 3,
            default_reps: null,
            default_duration_seconds: 45,
        })
        render(
            <HomeWorkout
                pool={[hold]}
                initialExercises={[hold]}
                onLogExerciseAction={onLogExerciseAction}
            />,
        )

        const card = screen.getByRole('article', { name: /spanish squat hold/i })
        await user.click(within(card).getByRole('button', { name: /mark complete/i }))

        await waitFor(() => {
            expect(onLogExerciseAction).toHaveBeenCalledWith(
                expect.objectContaining({
                    exercise_id: 'ex-hold',
                    sets: 3,
                    duration_seconds: 45,
                }),
            )
        })
    })

    it('ignores repeated taps while a save is in flight', async () => {
        const user = userEvent.setup()
        let resolveLog!: (value: { completed_at: string }) => void
        const onLogExerciseAction = vi.fn(
            () =>
                new Promise<{ completed_at: string }>((resolve) => {
                    resolveLog = resolve
                }),
        )
        render(
            <HomeWorkout
                pool={[alpha, bravo, charlie, delta]}
                initialExercises={[alpha, bravo, charlie]}
                onLogExerciseAction={onLogExerciseAction}
            />,
        )

        const card = screen.getByRole('article', { name: /alpha hold/i })
        const done = within(card).getByRole('button', { name: /mark complete/i })
        await user.click(done)
        await user.click(done)

        expect(onLogExerciseAction).toHaveBeenCalledTimes(1)

        resolveLog({ completed_at: '2026-07-15T10:00:00.000Z' })
        await waitFor(() => {
            expect(onLogExerciseAction).toHaveBeenCalledTimes(1)
        })
    })
})

describe('HomeWorkout - redraw after completion', () => {
    it('replaces all cards with a fresh draw excluding the completed exercise', async () => {
        const user = userEvent.setup()
        const onLogExerciseAction = vi
            .fn()
            .mockResolvedValue({ completed_at: '2026-07-15T10:00:00.000Z' })
        // Pool of 4 with 3 visible: excluding the completed exercise forces
        // the next draw to be exactly the other three.
        render(
            <HomeWorkout
                pool={[alpha, bravo, charlie, delta]}
                initialExercises={[alpha, bravo, charlie]}
                onLogExerciseAction={onLogExerciseAction}
            />,
        )

        const card = screen.getByRole('article', { name: /alpha hold/i })
        await user.click(within(card).getByRole('button', { name: /mark complete/i }))

        await waitFor(() => {
            expect(
                screen.queryByRole('article', { name: /alpha hold/i }),
            ).not.toBeInTheDocument()
        })
        expect(screen.getByRole('article', { name: /bravo slide/i })).toBeInTheDocument()
        expect(screen.getByRole('article', { name: /charlie plank/i })).toBeInTheDocument()
        expect(screen.getByRole('article', { name: /delta raise/i })).toBeInTheDocument()
        expect(screen.getAllByRole('article')).toHaveLength(3)
    })

    it('drops the completed exercise for the day, even when the pool has exactly three', async () => {
        const user = userEvent.setup()
        const onLogExerciseAction = vi
            .fn()
            .mockResolvedValue({ completed_at: '2026-07-15T10:00:00.000Z' })
        render(
            <HomeWorkout
                pool={[alpha, bravo, charlie]}
                initialExercises={[alpha, bravo, charlie]}
                onLogExerciseAction={onLogExerciseAction}
            />,
        )

        const card = screen.getByRole('article', { name: /alpha hold/i })
        await user.click(within(card).getByRole('button', { name: /mark complete/i }))

        await waitFor(() => {
            expect(
                screen.queryByRole('article', { name: /alpha hold/i }),
            ).not.toBeInTheDocument()
        })
        expect(screen.getAllByRole('article')).toHaveLength(2)
        expect(screen.getByRole('article', { name: /bravo slide/i })).toBeInTheDocument()
        expect(screen.getByRole('article', { name: /charlie plank/i })).toBeInTheDocument()
    })

    it('keeps completed exercises out across successive completions', async () => {
        const user = userEvent.setup()
        const onLogExerciseAction = vi
            .fn()
            .mockResolvedValue({ completed_at: '2026-07-15T10:00:00.000Z' })
        render(
            <HomeWorkout
                pool={[alpha, bravo, charlie, delta]}
                initialExercises={[alpha, bravo, charlie]}
                onLogExerciseAction={onLogExerciseAction}
            />,
        )

        const alphaCard = screen.getByRole('article', { name: /alpha hold/i })
        await user.click(within(alphaCard).getByRole('button', { name: /mark complete/i }))
        await waitFor(() => {
            expect(
                screen.queryByRole('article', { name: /alpha hold/i }),
            ).not.toBeInTheDocument()
        })

        const bravoCard = screen.getByRole('article', { name: /bravo slide/i })
        await user.click(within(bravoCard).getByRole('button', { name: /mark complete/i }))
        await waitFor(() => {
            expect(
                screen.queryByRole('article', { name: /bravo slide/i }),
            ).not.toBeInTheDocument()
        })

        // Only the two never-completed exercises remain drawable.
        expect(screen.getAllByRole('article')).toHaveLength(2)
        expect(screen.getByRole('article', { name: /charlie plank/i })).toBeInTheDocument()
        expect(screen.getByRole('article', { name: /delta raise/i })).toBeInTheDocument()
        expect(
            screen.queryByRole('article', { name: /alpha hold/i }),
        ).not.toBeInTheDocument()
    })

    it('shows the all-done state after the last remaining exercise is completed', async () => {
        const user = userEvent.setup()
        const onLogExerciseAction = vi
            .fn()
            .mockResolvedValue({ completed_at: '2026-07-15T10:00:00.000Z' })
        render(
            <HomeWorkout
                pool={[alpha, bravo]}
                initialExercises={[bravo]}
                initialCompletedIds={['ex-alpha']}
                onLogExerciseAction={onLogExerciseAction}
            />,
        )

        const card = screen.getByRole('article', { name: /bravo slide/i })
        await user.click(within(card).getByRole('button', { name: /mark complete/i }))

        await waitFor(() => {
            expect(screen.getByText(/all exercises completed/i)).toBeInTheDocument()
        })
        expect(screen.queryAllByRole('article')).toHaveLength(0)
        expect(screen.getByText(/2\s*\/\s*2/)).toBeInTheDocument()
    })
})

describe('HomeWorkout - save failure', () => {
    it('shows an error and keeps the current cards when saving fails', async () => {
        const user = userEvent.setup()
        const onLogExerciseAction = vi
            .fn()
            .mockResolvedValue({ completed_at: '', error: 'insert failed' })
        render(
            <HomeWorkout
                pool={[alpha, bravo, charlie, delta]}
                initialExercises={[alpha, bravo, charlie]}
                onLogExerciseAction={onLogExerciseAction}
            />,
        )

        const card = screen.getByRole('article', { name: /alpha hold/i })
        await user.click(within(card).getByRole('button', { name: /mark complete/i }))

        const alert = await screen.findByRole('alert')
        expect(alert).toHaveTextContent(/failed/i)

        // No redraw: the same three cards stay, the fourth never appears.
        expect(screen.getByRole('article', { name: /alpha hold/i })).toBeInTheDocument()
        expect(screen.getByRole('article', { name: /bravo slide/i })).toBeInTheDocument()
        expect(screen.getByRole('article', { name: /charlie plank/i })).toBeInTheDocument()
        expect(
            screen.queryByRole('article', { name: /delta raise/i }),
        ).not.toBeInTheDocument()

        // The counter does not advance on a failed save.
        expect(screen.getByText(/0\s*\/\s*4/)).toBeInTheDocument()
    })
})

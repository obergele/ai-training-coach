import { describe, it, expect, vi } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HomeWorkout, type HomeExercise } from './home-workout'

// Contract under test:
// `HomeWorkout` (client component in src/app/workout/home/home-workout.tsx)
// renders the bodyweight home workout. Props:
//   - `pool: HomeExercise[]` — all active home exercises
//   - `initialExercises: HomeExercise[]` — the server-side random draw (max 3)
//   - `initialCompletedIds?: string[]` — exercises already completed today;
//     they stay out of every draw and count toward the header counter
//   - `onLogExerciseAction: (input: {
//         exercise_id: string; sets: number; reps?: number; duration_seconds?: number
//       }) => Promise<{ completed_at: string; error?: string }>`
// The header shows a daily progress counter "<done> / <total> done today",
// where total is the full pool size.
// Rendering:
//   - One <article> per drawn exercise, accessibly named by the exercise name
//     (aria-label or aria-labelledby on the card).
//   - Labelled number inputs per card: "Sets" + "Reps" for `sets_reps`,
//     "Sets" + "Seconds" for `sets_time`. Never a kg field.
//   - Inputs prefill from last_* values when present, else default_*.
//   - `per_side` exercises show a "/side" indicator on the card.
//   - An info toggle whose accessible name contains "instructions" reveals
//     and hides the exercise's physio `instructions` text.
//   - Empty pool: a message matching /no exercises/i and no cards.
// `HomeExercise` is exported from the same file:
//   { id, name, exercise_type: 'sets_reps' | 'sets_time', default_sets,
//     default_reps, default_duration_seconds, per_side, instructions,
//     sort_order, last_completed_at, last_sets, last_reps,
//     last_duration_seconds }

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

function makeLogAction() {
    return vi.fn().mockResolvedValue({ completed_at: '2026-07-15T10:00:00.000Z' })
}

describe('HomeWorkout - rendering the drawn cards', () => {
    const exercises = [
        makeExercise({ id: 'ex-alpha', name: 'Alpha Hold' }),
        makeExercise({ id: 'ex-bravo', name: 'Bravo Slide' }),
        makeExercise({ id: 'ex-charlie', name: 'Charlie Plank' }),
    ]

    it('renders a card for each initially drawn exercise', () => {
        render(
            <HomeWorkout
                pool={exercises}
                initialExercises={exercises}
                onLogExerciseAction={makeLogAction()}
            />,
        )

        expect(screen.getByRole('article', { name: /alpha hold/i })).toBeInTheDocument()
        expect(screen.getByRole('article', { name: /bravo slide/i })).toBeInTheDocument()
        expect(screen.getByRole('article', { name: /charlie plank/i })).toBeInTheDocument()
        expect(screen.getAllByRole('article')).toHaveLength(3)
    })

    it('shows an empty state when there are no exercises', () => {
        render(
            <HomeWorkout pool={[]} initialExercises={[]} onLogExerciseAction={makeLogAction()} />,
        )

        expect(screen.getByText(/no exercises/i)).toBeInTheDocument()
        expect(screen.queryAllByRole('article')).toHaveLength(0)
        expect(screen.queryByRole('button', { name: /mark complete/i })).not.toBeInTheDocument()
    })
})

describe('HomeWorkout - daily progress counter', () => {
    const exercises = [
        makeExercise({ id: 'ex-alpha', name: 'Alpha Hold' }),
        makeExercise({ id: 'ex-bravo', name: 'Bravo Slide' }),
        makeExercise({ id: 'ex-charlie', name: 'Charlie Plank' }),
        makeExercise({ id: 'ex-delta', name: 'Delta Raise' }),
    ]

    it('shows zero completed out of the full pool initially', () => {
        render(
            <HomeWorkout
                pool={exercises}
                initialExercises={exercises.slice(0, 3)}
                onLogExerciseAction={makeLogAction()}
            />,
        )

        expect(screen.getByText(/0\s*\/\s*4/)).toBeInTheDocument()
    })

    it('counts exercises already completed today against the full pool size', () => {
        render(
            <HomeWorkout
                pool={exercises}
                initialExercises={exercises.slice(2)}
                initialCompletedIds={['ex-alpha', 'ex-bravo']}
                onLogExerciseAction={makeLogAction()}
            />,
        )

        expect(screen.getByText(/2\s*\/\s*4/)).toBeInTheDocument()
    })

    it('increments when an exercise is completed', async () => {
        const user = userEvent.setup()
        render(
            <HomeWorkout
                pool={exercises}
                initialExercises={exercises.slice(0, 3)}
                onLogExerciseAction={makeLogAction()}
            />,
        )

        const card = screen.getByRole('article', { name: /alpha hold/i })
        await user.click(within(card).getByRole('button', { name: /mark complete/i }))

        await waitFor(() => {
            expect(screen.getByText(/1\s*\/\s*4/)).toBeInTheDocument()
        })
    })
})

describe('HomeWorkout - card fields', () => {
    it('prefills sets and reps from defaults and never shows a kg field', () => {
        const exercise = makeExercise({
            id: 'ex-reps',
            name: 'Wall Slides',
            default_sets: 2,
            default_reps: 10,
        })
        render(
            <HomeWorkout
                pool={[exercise]}
                initialExercises={[exercise]}
                onLogExerciseAction={makeLogAction()}
            />,
        )

        const card = screen.getByRole('article', { name: /wall slides/i })
        expect(within(card).getByLabelText(/sets/i)).toHaveValue(2)
        expect(within(card).getByLabelText(/reps/i)).toHaveValue(10)
        expect(within(card).queryByLabelText(/kg/i)).not.toBeInTheDocument()
    })

    it('prefills from the last log when one exists', () => {
        const exercise = makeExercise({
            id: 'ex-reps',
            name: 'Wall Slides',
            default_sets: 2,
            default_reps: 10,
            last_completed_at: '2026-07-10T09:00:00.000Z',
            last_sets: 3,
            last_reps: 12,
        })
        render(
            <HomeWorkout
                pool={[exercise]}
                initialExercises={[exercise]}
                onLogExerciseAction={makeLogAction()}
            />,
        )

        const card = screen.getByRole('article', { name: /wall slides/i })
        expect(within(card).getByLabelText(/sets/i)).toHaveValue(3)
        expect(within(card).getByLabelText(/reps/i)).toHaveValue(12)
    })

    it('shows a seconds input for time-based exercises', () => {
        const exercise = makeExercise({
            id: 'ex-time',
            name: 'Deep Squat Hold',
            exercise_type: 'sets_time',
            default_sets: 2,
            default_reps: null,
            default_duration_seconds: 60,
        })
        render(
            <HomeWorkout
                pool={[exercise]}
                initialExercises={[exercise]}
                onLogExerciseAction={makeLogAction()}
            />,
        )

        const card = screen.getByRole('article', { name: /deep squat hold/i })
        expect(within(card).getByLabelText(/seconds/i)).toHaveValue(60)
        expect(within(card).queryByLabelText(/reps/i)).not.toBeInTheDocument()
    })

    it('marks per-side exercises with a /side indicator', () => {
        const exercise = makeExercise({
            id: 'ex-side',
            name: 'Hip Airplanes',
            per_side: true,
            default_reps: 6,
        })
        render(
            <HomeWorkout
                pool={[exercise]}
                initialExercises={[exercise]}
                onLogExerciseAction={makeLogAction()}
            />,
        )

        const card = screen.getByRole('article', { name: /hip airplanes/i })
        expect(within(card).getByText(/\/side/i)).toBeInTheDocument()
    })
})

describe('HomeWorkout - physio instructions', () => {
    it('reveals and hides the instructions via the info toggle', async () => {
        const user = userEvent.setup()
        const exercise = makeExercise({
            id: 'ex-squat',
            name: 'Deep Squat Hold',
            instructions: 'Keep chest tall. If your heels lift, you are too deep.',
        })
        render(
            <HomeWorkout
                pool={[exercise]}
                initialExercises={[exercise]}
                onLogExerciseAction={makeLogAction()}
            />,
        )

        const card = screen.getByRole('article', { name: /deep squat hold/i })
        expect(
            within(card).queryByText(/keep chest tall/i),
        ).not.toBeInTheDocument()

        const toggle = within(card).getByRole('button', { name: /instructions/i })
        await user.click(toggle)
        expect(within(card).getByText(/keep chest tall/i)).toBeInTheDocument()

        await user.click(toggle)
        await waitFor(() => {
            expect(within(card).queryByText(/keep chest tall/i)).not.toBeInTheDocument()
        })
    })
})

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ExerciseCard } from './exercise-card'
import { makeGymExercise, lastDone } from '@/test/gym-fixtures'
import type { GymExercise } from './page'

function renderCard(exercise: GymExercise) {
    render(<ExerciseCard exercise={exercise} index={0} onComplete={vi.fn().mockResolvedValue(undefined)} />)
}

/** The card's labels are not associated with its inputs, so tests address inputs by id. */
function input(field: 'sets' | 'reps' | 'kg' | 'seconds'): HTMLInputElement | null {
    return document.getElementById(`gym-ex-1-${field}`) as HTMLInputElement | null
}

const plank = { name: 'Plank', exercise_type: 'sets_time', default_sets: 2, default_reps: null, default_weight_kg: null, default_duration_seconds: 20 } as const

describe('ExerciseCard', () => {
    it('prefills a weighted card from the last log', () => {
        renderCard(makeGymExercise(lastDone(3, 6, 80)))

        expect(input('sets')!.value).toBe('3')
        expect(input('reps')!.value).toBe('6')
        expect(input('kg')!.value).toBe('80')
        expect(screen.getByText('Weights')).toBeInTheDocument()
    })

    it('prefills a never-done weighted card from the defaults', () => {
        renderCard(makeGymExercise())

        expect(screen.getByText('Never done')).toBeInTheDocument()
        expect(input('reps')!.value).toBe('6')
        expect(input('kg')!.value).toBe('80')
    })

    it('shows a seconds field and no reps or kg on a time card', () => {
        renderCard(makeGymExercise(plank))

        expect(input('seconds')!.value).toBe('20')
        expect(input('reps')).toBeNull()
        expect(input('kg')).toBeNull()
        expect(screen.getByText('Time')).toBeInTheDocument()
    })

    it('prefills a time card at last time plus 5%', () => {
        renderCard(makeGymExercise({ ...plank, ...lastDone(2, null, null, 20) }))

        expect(input('seconds')!.value).toBe('21')
    })

    it('adds at least one second to a short hold', () => {
        renderCard(makeGymExercise({ ...plank, ...lastDone(2, null, null, 8) }))

        expect(input('seconds')!.value).toBe('9')
    })

    it('shows sets and reps but no kg on a plyometric card', () => {
        renderCard(makeGymExercise({
            name: 'Tuck Jumps', exercise_type: 'plyometric', default_sets: 2, default_reps: 10, default_weight_kg: null,
            ...lastDone(2, 12, null),
        }))

        expect(input('sets')!.value).toBe('2')
        expect(input('reps')!.value).toBe('12')
        expect(input('kg')).toBeNull()
        expect(input('seconds')).toBeNull()
        expect(screen.getByText('Plyo')).toBeInTheDocument()
    })

    it('renders a type this build does not know with no badge, rather than a wrong one', () => {
        // Data can be migrated ahead of the code (spec §8). The cast steps
        // outside the union on purpose; the card falls to its reps-only layout.
        renderCard(makeGymExercise({ exercise_type: 'stretch' as unknown as GymExercise['exercise_type'], ...lastDone(2, 10, null) }))

        expect(screen.getByRole('heading', { name: 'Squats' })).toBeInTheDocument()
        expect(screen.queryByText(/^(Weights|Time|Plyo)$/)).toBeNull()
        expect(input('reps')!.value).toBe('10')
        expect(input('kg')).toBeNull()
        expect(input('seconds')).toBeNull()
    })
})

describe('ExerciseCard - progression hint (spec §3.4–3.6, §5)', () => {
    const squats = makeGymExercise(lastDone(3, 6, 80))

    it('suggests both ends of the rep range and opens on "= last"', () => {
        renderCard(squats)

        expect(screen.getByText('4 × 86 kg … 8 × 76 kg')).toBeInTheDocument()
        expect(screen.getByText('= last')).toBeInTheDocument()
    })

    it('opens a NULL-weight last log on kg 0 and "= last", matching the baseline', () => {
        renderCard(makeGymExercise(lastDone(3, 6, null)))

        expect(input('kg')!.value).toBe('0')
        expect(screen.getByText('Next: 7 reps')).toBeInTheDocument()
        expect(screen.getByText('= last')).toBeInTheDocument()
    })

    it('does not print the last session as text', () => {
        renderCard(squats)

        expect(screen.queryByText(/Last 6 × 80/)).toBeNull()
    })

    it('flips the tag as reps and kg are typed', async () => {
        const user = userEvent.setup()
        renderCard(squats)

        await user.clear(input('reps')!)
        await user.type(input('reps')!, '7')
        expect(screen.getByText('▲ +3.1%')).toBeInTheDocument()

        await user.clear(input('reps')!)
        await user.type(input('reps')!, '6')
        expect(screen.getByText('= last')).toBeInTheDocument()

        await user.clear(input('kg')!)
        await user.type(input('kg')!, '78')
        expect(screen.getByText('▼ −2.5%')).toBeInTheDocument()
    })

    it('drops the tag but keeps the hint while a field is empty', async () => {
        const user = userEvent.setup()
        renderCard(squats)

        await user.clear(input('kg')!)

        expect(screen.queryByText('= last')).toBeNull()
        expect(screen.getByText('4 × 86 kg … 8 × 76 kg')).toBeInTheDocument()
    })

    it('announces tag changes politely', () => {
        renderCard(squats)

        expect(screen.getByText('= last').closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
    })

    it('climbs reps on a 0 kg exercise', () => {
        renderCard(makeGymExercise({ name: 'Lunges', default_reps: 10, default_weight_kg: 0, ...lastDone(3, 10, 0) }))

        expect(screen.getByText('Next: 11 reps')).toBeInTheDocument()
        expect(screen.getByText('= last')).toBeInTheDocument()
    })

    it('tags one more rep at 0 kg', async () => {
        const user = userEvent.setup()
        renderCard(makeGymExercise({ name: 'Lunges', default_reps: 10, default_weight_kg: 0, ...lastDone(3, 10, 0) }))

        await user.clear(input('reps')!)
        await user.type(input('reps')!, '11')

        expect(screen.getByText('▲ +1 rep')).toBeInTheDocument()
    })

    it('moves to 1 kg once a 0 kg exercise reaches the top of its range', () => {
        renderCard(makeGymExercise({ name: 'Bulgarian Split Squat', default_reps: 10, default_weight_kg: 0, ...lastDone(3, 12, 0) }))

        expect(screen.getByText('Next: 8 × 1 kg')).toBeInTheDocument()
    })

    it('shows no hint or tag on a never-done exercise', () => {
        renderCard(makeGymExercise())

        expect(screen.queryByText(/ kg … /)).toBeNull()
        expect(screen.queryByText('= last')).toBeNull()
    })

    it('shows no hint or tag on a plyometric card', () => {
        renderCard(makeGymExercise({
            name: 'Tuck Jumps', exercise_type: 'plyometric', default_sets: 2, default_reps: 10, default_weight_kg: null,
            ...lastDone(2, 10, null),
        }))

        expect(screen.queryByText(/Next:/)).toBeNull()
        expect(screen.queryByText('= last')).toBeNull()
    })

    it('shows no hint or tag on a time card', () => {
        renderCard(makeGymExercise({ ...plank, ...lastDone(2, null, null, 20) }))

        expect(screen.queryByText(/Next:|kg …/)).toBeNull()
        expect(screen.queryByText('= last')).toBeNull()
    })
})

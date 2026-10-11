import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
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
})

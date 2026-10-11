import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeGymExercise, lastDone } from '@/test/gym-fixtures'
import type { GymExercise } from './page'

const { logGymExercise } = vi.hoisted(() => ({ logGymExercise: vi.fn() }))
vi.mock('./actions', () => ({ logGymExercise }))

import { GymWorkout } from './GymWorkout'

beforeEach(() => {
    logGymExercise.mockReset()
    logGymExercise.mockResolvedValue({ completed_at: '2026-10-11T17:00:00.000Z' })
})

async function completeOnly(exercise: GymExercise) {
    const user = userEvent.setup()
    render(<GymWorkout initialExercises={[exercise]} hasLoggedToday daysSinceLastSession={1} />)
    await user.click(screen.getByRole('button', { name: /mark complete/i }))
    await waitFor(() => expect(screen.getByText('Done!')).toBeInTheDocument())
}

describe('GymWorkout - saving a card', () => {
    it('saves a plyometric drill with reps and no weight', async () => {
        await completeOnly(makeGymExercise({
            name: 'Tuck Jumps', exercise_type: 'plyometric', default_sets: 2, default_reps: 10, default_weight_kg: null,
        }))

        expect(logGymExercise).toHaveBeenCalledWith({
            exercise_id: 'ex-1', sets: 2, reps: 10, weight_kg: undefined, duration_seconds: undefined,
        })
    })

    it('still saves reps and kg for a weighted exercise', async () => {
        await completeOnly(makeGymExercise(lastDone(3, 6, 80)))

        expect(logGymExercise).toHaveBeenCalledWith({
            exercise_id: 'ex-1', sets: 3, reps: 6, weight_kg: 80, duration_seconds: undefined,
        })
    })

    it('saves no weight (not NaN) when the kg field is cleared', async () => {
        const user = userEvent.setup()
        render(<GymWorkout initialExercises={[makeGymExercise(lastDone(3, 6, 80))]} hasLoggedToday daysSinceLastSession={1} />)
        await user.clear(document.getElementById('gym-ex-1-kg') as HTMLInputElement)
        await user.click(screen.getByRole('button', { name: /mark complete/i }))
        await waitFor(() => expect(screen.getByText('Done!')).toBeInTheDocument())

        expect(logGymExercise).toHaveBeenCalledWith({
            exercise_id: 'ex-1', sets: 3, reps: 6, weight_kg: undefined, duration_seconds: undefined,
        })
    })
})

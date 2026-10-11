import { describe, it, expect } from 'vitest'
import { checkStackIsUp, guardCIStackDown, makeAdminClient } from '@/test/competition-fixtures'

/**
 * 20261011000000_gym_plyometric_type.sql, against the local stack after a
 * reset. The CHECK's rejection of an unknown type is proven by a psql probe
 * instead (plan D1): service_role holds only SELECT on gym_exercises, so an
 * INSERT from here would fail on privilege before it reached the CHECK.
 */

const stackIsUp = await checkStackIsUp()

guardCIStackDown(
    stackIsUp,
    'plyometric-migration.test.ts proves the gym_exercises migration replays as written.',
)

// Named by the owner against production on 2026-10-11 (spec §4.1).
const PLYOMETRIC = [
    'Tuck Jumps',
    '180-Degree Jumps',
    'Mountain Climbers',
    'Forward Jump to High Jump',
    'Drop Squats',
    'Back Leg Elevated SL Jumps',
    'Lateral Jump to SL Hop',
    'Half-Kneel to SL Hop',
]

describe.skipIf(!stackIsUp)('gym_exercises after the plyometric migration', () => {
    const admin = makeAdminClient()

    it('types exactly the eight owner-named drills as plyometric', async () => {
        const { data, error } = await admin.from('gym_exercises').select('name').eq('exercise_type', 'plyometric')
        expect(error).toBeNull()
        expect(data!.map((row) => row.name).sort()).toEqual([...PLYOMETRIC].sort())
    })

    it('clears the default weight on every plyometric drill', async () => {
        const { data, error } = await admin.from('gym_exercises').select('default_weight_kg').eq('exercise_type', 'plyometric')
        expect(error).toBeNull()
        expect(data!.every((row) => row.default_weight_kg === null)).toBe(true)
    })

    it('has the active column the gym page filters on', async () => {
        const { data, error } = await admin.from('gym_exercises').select('id, active').limit(1)
        expect(error).toBeNull()
        expect(typeof data![0].active).toBe('boolean')
    })
})

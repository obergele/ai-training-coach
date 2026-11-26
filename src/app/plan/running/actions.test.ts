import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const getUser = vi.fn()
const getMyTier = vi.fn()
const readPlannerTimezone = vi.fn()
const revalidatePath = vi.fn()
const saveGoal = vi.fn()
const startMaintenancePlan = vi.fn()
const saveFitness = vi.fn()
const saveSendToWatch = vi.fn()
const saveBeltEntry = vi.fn()
const client = { auth: { getUser: (...args: unknown[]) => getUser(...args) } }

vi.mock('@/utils/supabase/server', () => ({ createClient: async () => client }))
vi.mock('@/utils/profile/get-tier', () => ({ getMyTier: (...args: unknown[]) => getMyTier(...args) }))
vi.mock('@/utils/planner/settings', () => ({ readPlannerTimezone: (...args: unknown[]) => readPlannerTimezone(...args) }))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }))
vi.mock('@/utils/running/plan/save', async importOriginal => ({
    ...(await importOriginal<typeof import('@/utils/running/plan/save')>()),
    saveGoal: (...args: unknown[]) => saveGoal(...args),
    startMaintenancePlan: (...args: unknown[]) => startMaintenancePlan(...args),
    saveFitness: (...args: unknown[]) => saveFitness(...args),
}))
vi.mock('@/utils/running/plan/send-to-watch', () => ({ saveSendToWatch: (...args: unknown[]) => saveSendToWatch(...args) }))
vi.mock('@/utils/running/belt/save', () => ({ saveBeltEntry: (...args: unknown[]) => saveBeltEntry(...args) }))

import { BELT_SAVE_FAILED, RUNNING_SAVE_FAILED } from './action-types'
import { saveBeltSpeeds, saveFitnessInputs, saveRunningGoal, setSendToWatch, startMaintenance } from './actions'

const CTX = { today: '2026-11-18', timezone: 'Europe/Helsinki' }
const GOAL = { distance: 'half', goal_seconds: 6300, race_date: '2027-04-11', result: null }

beforeEach(() => {
    vi.clearAllMocks()
    // 23:30 UTC on 17 November is 01:30 on the 18th in Helsinki: "today" is the planner's day.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-17T23:30:00Z'))
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    getMyTier.mockResolvedValue('full')
    readPlannerTimezone.mockResolvedValue({ ok: true, timezone: 'Europe/Helsinki' })
    saveGoal.mockResolvedValue({ ok: true })
    startMaintenancePlan.mockResolvedValue({ ok: true })
    saveFitness.mockResolvedValue({ ok: true })
    saveSendToWatch.mockResolvedValue({ ok: true })
    saveBeltEntry.mockResolvedValue({ ok: true, status: 'applied', message: null })
})

afterEach(() => {
    vi.useRealTimers()
})

describe('saveRunningGoal', () => {
    it("saves as the signed-in user, never a user id from the payload, on the planner's today, and refreshes /plan", async () => {
        expect(await saveRunningGoal({ ...GOAL, user_id: 'someone-else' })).toEqual({ ok: true })
        expect(saveGoal).toHaveBeenCalledWith(client, 'user-1', GOAL, CTX)
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('passes the short-plan warning through', async () => {
        saveGoal.mockResolvedValue({ ok: true, warning: 'Only 8 weeks to race day…' })
        expect(await saveRunningGoal(GOAL)).toEqual({ ok: true, warning: 'Only 8 weeks to race day…' })
    })

    it('refuses an invalid goal without saving', async () => {
        expect(await saveRunningGoal({ ...GOAL, goal_seconds: 300 })).toEqual({ error: 'A goal time is at least 10 minutes.' })
        expect(saveGoal).not.toHaveBeenCalled()
    })

    it("returns the save's own refusal and does not refresh", async () => {
        saveGoal.mockResolvedValue({ error: 'Pick a race day on or after Mon 23 Nov: the plan can only change from that week.' })
        expect(await saveRunningGoal(GOAL)).toEqual({ error: 'Pick a race day on or after Mon 23 Nov: the plan can only change from that week.' })
        expect(revalidatePath).not.toHaveBeenCalled()
    })

    it('turns a thrown save into a plain error and logs only its code', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        saveGoal.mockRejectedValue(new Error('running_plans upsert: 23505'))
        expect(await saveRunningGoal(GOAL)).toEqual({ error: RUNNING_SAVE_FAILED })
        expect(log).toHaveBeenCalledWith('saveRunningGoal failed:', 'running_plans upsert: 23505')
        log.mockRestore()
    })

    it('refuses a signed-out caller, a competitor, and an unreadable timezone, saving nothing', async () => {
        getUser.mockResolvedValueOnce({ data: { user: null } })
        expect(await saveRunningGoal(GOAL)).toEqual({ error: 'Not authenticated' })
        getMyTier.mockResolvedValueOnce('competitor')
        expect(await saveRunningGoal(GOAL)).toEqual({ error: 'The running plan is not available on this account.' })
        readPlannerTimezone.mockResolvedValueOnce({ ok: false, error: 'planner_settings read: 08006' })
        expect(await saveRunningGoal(GOAL)).toEqual({ error: 'Could not read your timezone. Try again.' })
        expect(saveGoal).not.toHaveBeenCalled()
    })
})

describe('startMaintenance and saveFitnessInputs', () => {
    it('start a maintenance plan as the signed-in user', async () => {
        expect(await startMaintenance({ result: null })).toEqual({ ok: true })
        expect(startMaintenancePlan).toHaveBeenCalledWith(client, 'user-1', { result: null }, CTX)
    })

    it('save fitness inputs as the signed-in user, and refuse an LTHR above max HR', async () => {
        const inputs = { result: null, max_hr: 190, rest_hr: null, lthr: 172 }
        expect(await saveFitnessInputs(inputs)).toEqual({ ok: true })
        expect(saveFitness).toHaveBeenCalledWith(client, 'user-1', inputs, CTX)
        expect(await saveFitnessInputs({ ...inputs, lthr: 195 })).toEqual({ error: 'LTHR must be below max HR.' })
        expect(saveFitness).toHaveBeenCalledTimes(1)
    })
})

describe('setSendToWatch (W10)', () => {
    it('saves for the signed-in user, on the planner\'s today, and refreshes /plan', async () => {
        expect(await setSendToWatch({ on: true, user_id: 'someone-else' })).toEqual({ ok: true })
        expect(saveSendToWatch).toHaveBeenCalledWith(client, 'user-1', true, CTX)
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('passes a warning through', async () => {
        saveSendToWatch.mockResolvedValue({ ok: true, warning: 'Saved, but…' })
        expect(await setSendToWatch({ on: false })).toEqual({ ok: true, warning: 'Saved, but…' })
    })

    it('refuses a payload without a boolean, and any tier but full', async () => {
        expect(await setSendToWatch({ on: 'yes' })).toHaveProperty('error')
        getMyTier.mockResolvedValue('competitor')
        expect(await setSendToWatch({ on: true })).toEqual({ error: 'The running plan is not available on this account.' })
        expect(saveSendToWatch).not.toHaveBeenCalled()
    })

    it('answers the generic failure when the save throws', async () => {
        saveSendToWatch.mockRejectedValue(new Error('running_plans update: XX000'))
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            expect(await setSendToWatch({ on: true })).toEqual({ error: RUNNING_SAVE_FAILED })
        } finally {
            logged.mockRestore()
        }
    })
})

describe('saveBeltSpeeds (treadmill belt speeds §6.5)', () => {
    const PAYLOAD = { workout_id: '0b9d6f1e-6a43-4c55-9a39-2f4b1f6b8d10', speeds: [9.5, 12.8] }

    it("saves as the signed-in user, never a user id from the payload, on the planner's today, and refreshes /plan", async () => {
        expect(await saveBeltSpeeds({ ...PAYLOAD, user_id: 'someone-else' })).toEqual({ ok: true, status: 'applied', message: null })
        expect(saveBeltEntry).toHaveBeenCalledWith(client, 'user-1', PAYLOAD, expect.objectContaining(CTX))
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('refuses an invalid payload and a signed-out caller without saving', async () => {
        expect(await saveBeltSpeeds({ ...PAYLOAD, speeds: [40] })).toEqual({ error: 'Enter 3 to 25 km/h.' })
        getUser.mockResolvedValue({ data: { user: null } })
        expect(await saveBeltSpeeds(PAYLOAD)).toEqual({ error: 'Not authenticated' })
        expect(saveBeltEntry).not.toHaveBeenCalled()
    })

    it('turns a thrown save into a plain error and logs only its code', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        saveBeltEntry.mockRejectedValue(new Error('treadmill_belt_entries upsert: 42501'))
        expect(await saveBeltSpeeds(PAYLOAD)).toEqual({ error: BELT_SAVE_FAILED })
        expect(log).toHaveBeenCalledWith('saveBeltSpeeds failed:', 'treadmill_belt_entries upsert: 42501')
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
        log.mockRestore()
    })
})

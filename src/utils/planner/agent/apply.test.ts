import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { applyPlanDiff } from './apply'
import { PLAN_ROW_COLUMNS, type PlanRow } from './types'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('applyPlanDiff', () => {
    const admin = makeAdminClient()
    const email = `apply-diff-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''

    async function addRow(fields: Record<string, unknown>): Promise<PlanRow> {
        const { data, error } = await user
            .from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runId, planned_time: '07:00', duration_minutes: 45, source: 'agent', ...fields })
            .select(PLAN_ROW_COLUMNS)
            .single()
        expect(error).toBeNull()
        return data as PlanRow
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
    })

    beforeEach(async () => {
        await user.from('planned_sessions').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('cancels, updates and inserts, and reports every id it touched', async () => {
        const kept = await addRow({ planned_date: '2026-10-07' })
        const edited = await addRow({ planned_date: '2026-10-08', title: 'Easy run' })
        const syncedGone = await addRow({ planned_date: '2026-10-09', google_event_id: 'evt-1' })
        const bareGone = await addRow({ planned_date: '2026-10-10' })

        const result = await applyPlanDiff(user, userId, {
            keep: [kept.id],
            update: [{ id: edited.id, patch: { planned_time: '07:30:00', duration_minutes: 50, title: 'Easy run + strides', notes: '6×20 s strides.', intensity: 'easy' } }],
            cancel: [syncedGone.id, bareGone.id],
            insert: [{ activity_type_id: runId, planned_date: '2026-10-11', planned_time: '09:00:00', duration_minutes: 90, title: 'Long run', notes: 'Easy.', intensity: 'easy', source: 'agent' }],
        }, [kept, edited, syncedGone, bareGone])

        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.changes.kept).toEqual([kept.id])
        expect(result.changes.updated).toEqual([edited.id])
        expect(result.changes.cancelled).toEqual([syncedGone.id, bareGone.id])
        expect(result.changes.inserted).toHaveLength(1)

        const { data } = await user.from('planned_sessions').select(PLAN_ROW_COLUMNS).eq('user_id', userId)
        const byId = new Map((data as PlanRow[]).map(r => [r.id, r]))
        expect(byId.get(edited.id)).toMatchObject({ planned_time: '07:30:00', title: 'Easy run + strides', intensity: 'easy' })
        expect(byId.get(edited.id)!.updated_at > edited.updated_at).toBe(true)
        expect(byId.get(syncedGone.id)?.status).toBe('cancelled')
        expect(byId.has(bareGone.id)).toBe(false)
        expect(byId.get(result.changes.inserted[0])).toMatchObject({ source: 'agent', status: 'planned', title: 'Long run' })
    })

    it('does nothing for an empty diff', async () => {
        expect(await applyPlanDiff(user, userId, { keep: [], update: [], cancel: [], insert: [] }, [])).toEqual({
            ok: true,
            changes: { kept: [], updated: [], cancelled: [], inserted: [] },
        })
    })
})

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { parseISO } from 'date-fns'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, addSession, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadPlannerContext, type LoadDeps } from './inputs'
import type { PlannerClock } from './types'

const stackIsUp = await checkStackIsUp()
const CLOCK: PlannerClock = { today: '2026-10-06', localTime: '09:00', timezone: 'Europe/Helsinki' }

describe.skipIf(!stackIsUp)('loadPlannerContext', () => {
    const admin = makeAdminClient()
    const email = `planner-inputs-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''
    let tennisId = ''

    const notConnected: LoadDeps = {
        getGoogleAccess: async () => ({ status: 'not_connected' }),
        fetchNaiveBusyIntervals: vi.fn(),
    }

    async function insert(table: string, rows: Record<string, unknown>[]) {
        const { error } = await user.from(table).insert(rows.map(row => ({ user_id: userId, ...row })))
        expect(error).toBeNull()
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
        tennisId = await addActivityType(admin, userId, 'Tennis', 'TENNIS')

        const { error: settingsError } = await user.from('planner_settings').upsert({
            user_id: userId,
            timezone: 'Europe/Helsinki',
            coach_notes: 'Three runs.',
            weekly_targets: [{ activity_type_id: runId, per_week: 3 }],
            commitments: [{ activity_type_id: tennisId, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
            timeframe_start: '06:00',
            timeframe_end: '21:00',
        }, { onConflict: 'user_id' })
        expect(settingsError).toBeNull()

        const metric = (date: string, sleepEnd: string) => ({ date, sleep_end: sleepEnd, resting_hr: 45, load_ratio: 0.95, vo2max: 51.2, raw: {}, fetched_at: new Date().toISOString() })
        await insert('garmin_daily_metrics', [
            metric('2026-10-06', '2026-10-06T03:15:00Z'),
            metric('2026-09-06', '2026-09-06T03:15:00Z'), // exactly today - 30: the baseline's first night, inside it
            metric('2026-09-05', '2026-09-05T03:15:00Z'), // 31 days before today: outside it
        ])
        await insert('garmin_activities', [
            { garmin_activity_id: 101, started_at: '2026-10-04T15:00:00Z', sport: 'running', duration_minutes: 50, distance_km: 9.1, raw: {} },
            { garmin_activity_id: 102, started_at: '2026-09-01T15:00:00Z', sport: 'running', duration_minutes: 40, raw: {} },
        ])
        await addSession(admin, userId, runId, '2026-10-03')
        await addSession(admin, userId, runId, '2026-09-01')

        let { data: exercise } = await admin.from('gym_exercises').select('id, name').limit(1).maybeSingle()
        if (!exercise) {
            const created = await admin.from('gym_exercises').insert({ name: `Test squat ${Date.now()}`, exercise_type: 'sets_reps_kg' }).select('id, name').single()
            exercise = created.data
        }
        await insert('gym_logs', [{ exercise_id: exercise!.id, completed_at: '2026-10-03T14:00:00Z', sets: 3, reps: 8, weight_kg: 60 }])

        await insert('weight_logs', ['2026-09-01', '2026-09-08', '2026-09-15', '2026-09-22', '2026-09-29'].map(date => ({ date, weight_kg: 74.5 })))

        await insert('planned_sessions', [
            { activity_type_id: runId, planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', status: 'planned', google_event_id: 'evt-live' },
            { activity_type_id: runId, planned_date: '2026-10-08', planned_time: '07:00', source: 'agent', status: 'cancelled', google_event_id: 'evt-cancelled' },
            { activity_type_id: runId, planned_date: '2026-10-05', planned_time: '07:00', source: 'agent', status: 'planned', google_event_id: 'evt-yesterday' },
            { activity_type_id: runId, planned_date: '2026-10-01', planned_time: '07:00', source: 'agent', status: 'planned', google_event_id: 'evt-old' },
            { activity_type_id: runId, planned_date: '2026-10-13', planned_time: '07:00', source: 'agent', status: 'planned' },
        ])
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('loads every input, each filtered to its window', async () => {
        const result = await loadPlannerContext(user, userId, CLOCK, notConnected)
        expect(result.ok).toBe(true)
        if (!result.ok) return
        const { inputs, google, warnings } = result.context

        expect(google).toBe('not_connected')
        expect(warnings).toEqual([])
        expect(inputs.clock).toEqual(CLOCK)
        expect(inputs.timeframe).toEqual({ start: '06:00', end: '21:00' })
        expect(inputs.profile.commitments).toHaveLength(1)
        // Today and the 30 days before it, for hrv_check (HRV spec §5); the brief keeps its own 7 readiness days.
        expect(inputs.metrics.map(m => m.date).sort()).toEqual(['2026-09-06', '2026-10-06'])
        expect(inputs.metrics[0]).toMatchObject({ load_ratio: 0.95, vo2max: 51.2 })
        expect(inputs.garminActivities.map(a => a.started_at.slice(0, 10))).toEqual(['2026-10-04'])
        expect(inputs.sessions.map(s => s.date)).toEqual(['2026-10-03'])
        expect(inputs.gymLogs).toHaveLength(1)
        expect(inputs.gymLogs[0]).toMatchObject({ sets: 3, reps: 8, weight_kg: 60, exercise_type: expect.any(String) })
        expect(inputs.weights.map(w => w.date).sort()).toEqual(['2026-09-08', '2026-09-15', '2026-09-22', '2026-09-29'])
        expect(inputs.planRows.map(r => r.planned_date)).toEqual(['2026-10-07'])
        expect(inputs.ownEventIds.sort()).toEqual(['evt-cancelled', 'evt-live', 'evt-yesterday'])
        expect(inputs.busy).toEqual([])
        expect(inputs.activityTypes.map(t => t.name).sort()).toEqual(['Run', 'Tennis'])
        expect(notConnected.fetchNaiveBusyIntervals).not.toHaveBeenCalled()
        // No running_plans row: no running block and no earlier run sessions (running plan Wave 2c, C2).
        expect(inputs.running).toBeNull()
        expect(result.context.earlierRunRows).toEqual([])
    })

    it('plans on when the running plan cannot be read, with a warning (running plan spec §3.3)', async () => {
        const result = await loadPlannerContext(user, userId, CLOCK, {
            ...notConnected,
            loadRunningInput: async () => ({ running: null, earlierRunRows: [], warning: 'running plan not read (running_plans read: 42501): runs planned from the weekly targets' }),
        })
        expect(result.ok).toBe(true)
        expect(result.ok && result.context.inputs.running).toBeNull()
        expect(result.ok && result.context.warnings).toContain('running plan not read (running_plans read: 42501): runs planned from the weekly targets')
    })

    it('reads the calendar for the window when Google is connected', async () => {
        const fetchBusy = vi.fn().mockResolvedValue([{ start: '2026-10-08T12:00:00', end: '2026-10-08T13:00:00', eventId: 'm' }])
        const result = await loadPlannerContext(user, userId, CLOCK, {
            getGoogleAccess: async () => ({ status: 'ok', accessToken: 'tok' }),
            fetchNaiveBusyIntervals: fetchBusy,
        })
        expect(result.ok && result.context.inputs.busy).toHaveLength(1)
        expect(fetchBusy).toHaveBeenCalledWith('tok', parseISO('2026-10-06'), parseISO('2026-10-13'), 'Europe/Helsinki')
    })

    it('plans without busy blocks, and says so, when Google access has expired', async () => {
        const result = await loadPlannerContext(user, userId, CLOCK, { ...notConnected, getGoogleAccess: async () => ({ status: 'expired' }) })
        expect(result.ok && result.context.google).toBe('expired')
        expect(result.ok && result.context.warnings).toEqual(['google access expired: planned without calendar busy blocks'])
    })

    it('fails, rather than plan blind, when the calendar cannot be read', async () => {
        const result = await loadPlannerContext(user, userId, CLOCK, {
            getGoogleAccess: async () => ({ status: 'ok', accessToken: 'tok' }),
            fetchNaiveBusyIntervals: vi.fn().mockRejectedValue(new Error('Failed to fetch Google Calendar events: status 503')),
        })
        expect(result).toEqual({ ok: false, error: 'calendar read failed' })
    })

    it('treats an unparseable profile as empty and records a warning', async () => {
        await user.from('planner_settings').update({ commitments: [{ nonsense: true }] }).eq('user_id', userId)
        const result = await loadPlannerContext(user, userId, CLOCK, notConnected)
        expect(result.ok && result.context.inputs.profile.commitments).toEqual([])
        expect(result.ok && result.context.warnings[0]).toMatch(/^training profile did not parse/)
    })
})

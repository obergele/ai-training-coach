import { describe, it, expect } from 'vitest'
import sleep from './__fixtures__/sleep.json'
import hrv from './__fixtures__/hrv.json'
import readiness from './__fixtures__/readiness.json'
import trainingStatus from './__fixtures__/training-status.json'
import maxMetrics from './__fixtures__/max-metrics.json'
import userSummary from './__fixtures__/user-summary.json'
import activities from './__fixtures__/activities.json'
import { mapActivities, mapDailyMetrics, withoutFailedEndpoints, type DailyPayloads } from './mapping'

const FETCHED = '2026-09-29T06:00:00.000Z'

describe('mapDailyMetrics', () => {
    const row = mapDailyMetrics('user-1', '2026-09-29', {
        sleep, hrv, readiness, trainingStatus, maxMetrics, userSummary,
    }, FETCHED)

    it('reads sleep score, minutes and GMT timestamps', () => {
        expect(row.sleep_score).toBe(82)
        expect(row.sleep_minutes).toBe(450)
        expect(row.sleep_start).toBe('2026-09-28T22:00:00.000Z')
        expect(row.sleep_end).toBe('2026-09-29T05:30:00.000Z')
    })

    it('reads HRV, readiness, training status and VO2max', () => {
        expect(row.hrv_last_night).toBe(55)
        expect(row.hrv_weekly_avg).toBe(52)
        expect(row.hrv_status).toBe('BALANCED')
        expect(row.training_readiness).toBeNull() // this watch produces no Training Readiness; readiness.json is []
        expect(row.training_status).toBe('PRODUCTIVE_1')
        expect(row.acute_load).toBe(320)
        expect(row.load_ratio).toBe(0.95) // acwrPercent 95 → ratio
        expect(row.vo2max).toBe(51.4) // from training-status.mostRecentVO2Max; max-metrics.json is []
    })

    it('picks the post-sleep readiness snapshot when the endpoint does return one', () => {
        const withReadiness = mapDailyMetrics('user-1', '2026-09-29', {
            readiness: [
                { score: 40, level: 'LOW', validSleep: false },
                { score: 71, level: 'HIGH', validSleep: true },
            ],
        }, FETCHED)
        expect(withReadiness.training_readiness).toBe(71)
    })

    it('prefers max-metrics for VO2max when Garmin fills it', () => {
        const withMaxMetrics = mapDailyMetrics('user-1', '2026-09-29', {
            trainingStatus, maxMetrics: [{ generic: { vo2MaxPreciseValue: 49.94 } }],
        }, FETCHED)
        expect(withMaxMetrics.vo2max).toBe(49.9)
    })

    it('reads the user summary', () => {
        expect(row.steps).toBe(8421)
        expect(row.stress_avg).toBe(27)
        expect(row.resting_hr).toBe(46)
        expect(row.body_battery_high).toBe(88)
        expect(row.body_battery_low).toBe(21)
        expect(row.body_battery_wake).toBe(84)
    })

    it('carries identity, raw payloads and fetched_at', () => {
        expect(row.user_id).toBe('user-1')
        expect(row.date).toBe('2026-09-29')
        expect(row.fetched_at).toBe(FETCHED)
        expect(Object.keys(row.raw).sort()).toEqual(
            ['hrv', 'max_metrics', 'readiness', 'sleep', 'training_status', 'user_summary'],
        )
    })

    it('is all nulls when every payload is missing', () => {
        const empty = mapDailyMetrics('user-1', '2026-09-29', {}, FETCHED)
        expect(empty.sleep_score).toBeNull()
        expect(empty.sleep_end).toBeNull()
        expect(empty.hrv_last_night).toBeNull()
        expect(empty.training_readiness).toBeNull()
        expect(empty.vo2max).toBeNull()
        expect(empty.steps).toBeNull()
        expect(empty.raw).toEqual({})
    })

    it('tolerates a sleep payload without a dailySleepDTO', () => {
        const partial = mapDailyMetrics('user-1', '2026-09-29', { sleep: { message: 'no data' } }, FETCHED)
        expect(partial.sleep_score).toBeNull()
        expect(partial.sleep_end).toBeNull()
    })
})

describe('withoutFailedEndpoints', () => {
    const row = mapDailyMetrics('user-1', '2026-09-29', {
        sleep, hrv, readiness, trainingStatus, maxMetrics, userSummary,
    }, FETCHED)

    it('keeps every non-hrv column and drops raw when only hrv failed', () => {
        const patch = withoutFailedEndpoints(row, new Set<keyof DailyPayloads>(['hrv']))
        expect(patch).not.toHaveProperty('hrv_last_night')
        expect(patch).not.toHaveProperty('hrv_weekly_avg')
        expect(patch).not.toHaveProperty('hrv_status')
        expect(patch).not.toHaveProperty('raw')
        expect(patch).toMatchObject({
            user_id: row.user_id,
            date: row.date,
            fetched_at: row.fetched_at,
            sleep_score: row.sleep_score,
            sleep_minutes: row.sleep_minutes,
            training_status: row.training_status,
            acute_load: row.acute_load,
            load_ratio: row.load_ratio,
            training_readiness: row.training_readiness,
            vo2max: row.vo2max,
            resting_hr: row.resting_hr,
            steps: row.steps,
        })
    })

    it('is unchanged when nothing failed', () => {
        expect(withoutFailedEndpoints(row, new Set())).toEqual(row)
    })
})

describe('mapActivities', () => {
    const rows = mapActivities('user-1', activities, FETCHED)

    it('maps a run with distance and training effects', () => {
        expect(rows[0]).toMatchObject({
            user_id: 'user-1',
            garmin_activity_id: 1234567890,
            started_at: '2026-09-27T05:12:34.000Z',
            sport: 'running',
            name: 'Morning Run',
            duration_minutes: 45,
            distance_km: 8.01,
            avg_hr: 148,
            max_hr: 171,
            aerobic_te: 3.2,
            anaerobic_te: 0.4,
            training_load: 93,
            fetched_at: FETCHED,
        })
        expect(rows[0].raw).toEqual(activities[0])
    })

    it('maps a gym session with nulls where Garmin sent nothing', () => {
        expect(rows[1]).toMatchObject({
            garmin_activity_id: 1234567891,
            sport: 'strength_training',
            duration_minutes: 60,
            distance_km: null,
            aerobic_te: null,
            anaerobic_te: null,
            training_load: null,
        })
    })

    it('skips entries without an activityId or start time, and non-arrays', () => {
        expect(mapActivities('user-1', [{ activityName: 'ghost' }], FETCHED)).toEqual([])
        expect(mapActivities('user-1', { not: 'a list' }, FETCHED)).toEqual([])
    })
})

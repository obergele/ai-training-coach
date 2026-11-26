import { describe, it, expect } from 'vitest'
import sleep from './__fixtures__/sleep.json'
import hrv from './__fixtures__/hrv.json'
import readiness from './__fixtures__/readiness.json'
import trainingStatus from './__fixtures__/training-status.json'
import maxMetrics from './__fixtures__/max-metrics.json'
import userSummary from './__fixtures__/user-summary.json'
import activities from './__fixtures__/activities.json'
import splitsOutdoor from './__fixtures__/splits-outdoor.json'
import splitsTreadmill from './__fixtures__/splits-treadmill.json'
import racePredictions from './__fixtures__/race-predictions.json'
import hrSettings from './__fixtures__/hr-settings.json'
import { mapActivities, mapDailyMetrics, mapHrSettings, mapLaps, mapRacePredictions, withoutFailedEndpoints, type DailyPayloads } from './mapping'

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

    it('maps a value its column cannot hold to null, and keeps the row', () => {
        // load_ratio is NUMERIC(4, 2) (< 100), vo2max NUMERIC(4, 1) (< 1000), steps INTEGER.
        const row = mapDailyMetrics('user-1', '2026-09-29', {
            trainingStatus: {
                mostRecentTrainingStatus: { latestTrainingStatusData: { device: { acuteTrainingLoadDTO: { acwrPercent: 12_000 } } } },
                mostRecentVO2Max: { generic: { vo2MaxPreciseValue: 1500 } },
            },
            userSummary: { totalSteps: 2 ** 31, restingHeartRate: 50 },
        }, FETCHED)
        expect(row).toMatchObject({ load_ratio: null, vo2max: null, steps: null, resting_hr: 50 })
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

    it('maps a value its column cannot hold to null, and keeps the activity', () => {
        // distance_km is NUMERIC(6, 2) (< 10000 km), aerobic_te NUMERIC(2, 1) (< 10).
        const [row] = mapActivities('user-1', [{
            activityId: 7, startTimeGMT: '2026-09-27 05:12:34', distance: 1e8, aerobicTrainingEffect: 12, averageHR: 140,
        }], FETCHED)
        expect(row).toMatchObject({ garmin_activity_id: 7, distance_km: null, aerobic_te: null, avg_hr: 140 })
    })
})

describe('mapLaps', () => {
    const outdoor = mapLaps('user-1', 4242, splitsOutdoor, FETCHED)
    const treadmill = mapLaps('user-1', 4343, splitsTreadmill, FETCHED)

    it('never produces the belt columns, so the lap sync cannot overwrite them (treadmill belt speeds D8)', () => {
        for (const row of [...outdoor, ...treadmill]) {
            expect(row).not.toHaveProperty('belt_speed_mps')
            expect(row).not.toHaveProperty('belt_distance_m')
        }
    })

    it('maps every lap of the payload', () => {
        expect(outdoor.length).toBe((splitsOutdoor as { lapDTOs: unknown[] }).lapDTOs.length)
        expect(outdoor.length).toBeGreaterThanOrEqual(3)
    })

    it('reads an outdoor lap\'s fields at the pinned paths', () => {
        expect(outdoor[0]).toMatchObject({
            user_id: 'user-1',
            garmin_activity_id: 4242,
            lap_index: 1,
            started_at: '2026-11-10T06:00:00.000Z',
            duration_seconds: 330,
            moving_seconds: 328,
            distance_m: 1000,
            avg_speed_mps: 3.03,
            avg_hr: 142,
            max_hr: 151,
            avg_cadence: 168,
            elevation_gain_m: 4,
            elevation_loss_m: 3,
            avg_power: 245,
            intensity_type: 'ACTIVE',
            wkt_step_index: null,
            fetched_at: FETCHED,
        })
    })

    it('maps a treadmill lap\'s missing elevation and power to null', () => {
        expect(treadmill[0]).toMatchObject({
            lap_index: 1,
            distance_m: 1000,
            avg_speed_mps: 2.778,
            avg_hr: 138,
            avg_cadence: 164,
            elevation_gain_m: null,
            elevation_loss_m: null,
            avg_power: null,
        })
    })

    it('keeps the raw lap', () => {
        expect(outdoor[0].raw).toEqual((splitsOutdoor as { lapDTOs: Record<string, unknown>[] }).lapDTOs[0])
    })

    it('returns nothing for a payload without laps', () => {
        expect(mapLaps('user-1', 1, { lapDTOs: [] }, FETCHED)).toEqual([])
        expect(mapLaps('user-1', 1, null, FETCHED)).toEqual([])
        expect(mapLaps('user-1', 1, { something: 'else' }, FETCHED)).toEqual([])
    })

    it('falls back to 1-based positions when lap indexes are missing or repeat', () => {
        const missing = mapLaps('user-1', 1, { lapDTOs: [{ distance: 1000 }, { distance: 1000 }] }, FETCHED)
        expect(missing.map(lap => lap.lap_index)).toEqual([1, 2])
        const repeated = mapLaps('user-1', 1, { lapDTOs: [{ lapIndex: 1 }, { lapIndex: 1 }, { lapIndex: 2 }] }, FETCHED)
        expect(repeated.map(lap => lap.lap_index)).toEqual([1, 2, 3])
    })

    it('reads wktStepIndex when the run came from a structured workout', () => {
        const [lap] = mapLaps('user-1', 1, { lapDTOs: [{ lapIndex: 1, wktStepIndex: 2, intensityType: 'INTERVAL' }] }, FETCHED)
        expect(lap.wkt_step_index).toBe(2)
        expect(lap.intensity_type).toBe('INTERVAL')
    })

    it('accepts a start time that already ends in Z', () => {
        const [lap] = mapLaps('user-1', 1, { lapDTOs: [{ lapIndex: 1, startTimeGMT: '2026-11-10T06:00:00.0Z' }] }, FETCHED)
        expect(lap.started_at).toBe('2026-11-10T06:00:00.000Z')
    })

    it('maps a measurement that cannot fit its column to null, and keeps the lap', () => {
        // A real 2025 lap reported 1009 m/s. avg_speed_mps is NUMERIC(6, 3), so that one
        // value failed the whole activity's lap upsert with 22003.
        const glitch = { lapIndex: 2, distance: 1000, duration: 330, averageSpeed: 1009.082, averageRunCadence: 2 ** 31 }
        const [lap] = mapLaps('user-1', 1, { lapDTOs: [glitch] }, FETCHED)
        expect(lap).toMatchObject({ lap_index: 2, distance_m: 1000, duration_seconds: 330, avg_speed_mps: null, avg_cadence: null })
        expect(lap.raw).toEqual(glitch)
    })

    it('keeps the largest value each column can hold', () => {
        const [lap] = mapLaps('user-1', 1, {
            lapDTOs: [{ lapIndex: 1, averageSpeed: 999.999, distance: 9_999_999.9, elevationGain: 99_999.9, maxHR: 2 ** 31 - 1, averagePower: -(2 ** 31) }],
        }, FETCHED)
        // INTEGER is asymmetric: -2^31 fits, 2^31 does not.
        expect(lap).toMatchObject({
            avg_speed_mps: 999.999, distance_m: 9_999_999.9, elevation_gain_m: 99_999.9, max_hr: 2 ** 31 - 1, avg_power: -(2 ** 31),
        })
    })
})

describe('mapRacePredictions', () => {
    it('reads the 5K, 10K and half predictions in seconds', () => {
        expect(mapRacePredictions(racePredictions)).toEqual({
            race_pred_5k_seconds: 1500,
            race_pred_10k_seconds: 3150,
            race_pred_half_seconds: 7020,
        })
    })

    it('accepts the payload as an array and as nothing', () => {
        expect(mapRacePredictions([{ time5K: 1490 }])).toEqual({
            race_pred_5k_seconds: 1490, race_pred_10k_seconds: null, race_pred_half_seconds: null,
        })
        expect(mapRacePredictions(undefined)).toEqual({
            race_pred_5k_seconds: null, race_pred_10k_seconds: null, race_pred_half_seconds: null,
        })
    })

    it('lands on the daily row and its raw block', () => {
        const row = mapDailyMetrics('user-1', '2026-09-29', { racePredictions }, FETCHED)
        expect(row.race_pred_half_seconds).toBe(7020)
        expect(row.raw.race_predictions).toEqual(racePredictions)
    })
})

describe('withoutFailedEndpoints with endpoints that were not fetched', () => {
    const row = mapDailyMetrics('user-1', '2026-09-28', { sleep, hrv, readiness, trainingStatus, maxMetrics, userSummary }, FETCHED)

    it('drops a not-fetched endpoint\'s columns but keeps raw', () => {
        const payload = withoutFailedEndpoints(row, new Set<keyof DailyPayloads>(), new Set<keyof DailyPayloads>(['racePredictions']))
        expect(payload).not.toHaveProperty('race_pred_5k_seconds')
        expect(payload).not.toHaveProperty('race_pred_half_seconds')
        expect(payload).toHaveProperty('raw')
        expect(payload).toHaveProperty('sleep_score')
    })

    it('still drops raw when an endpoint failed', () => {
        const payload = withoutFailedEndpoints(row, new Set<keyof DailyPayloads>(['racePredictions']))
        expect(payload).not.toHaveProperty('race_pred_10k_seconds')
        expect(payload).not.toHaveProperty('raw')
    })
})

describe('mapHrSettings', () => {
    const payloads = {
        heartRateZones: hrSettings.heartRateZones,
        latestLactateThreshold: hrSettings.latestLactateThreshold,
        userSettings: hrSettings['user-settings'],
    }

    it('reads max HR and LTHR from the RUNNING zones entry', () => {
        expect(mapHrSettings(payloads)).toEqual({ max: 190, lthr: 172 })
    })

    it('falls back to DEFAULT for max HR', () => {
        const zones = hrSettings.heartRateZones.map(z => (z.sport === 'RUNNING' ? { ...z, maxHeartRateUsed: null } : z))
        expect(mapHrSettings({ heartRateZones: zones })).toEqual({ max: 190, lthr: 172 })
    })

    it('falls back to the latest lactate threshold, then to user-settings, for LTHR', () => {
        expect(mapHrSettings({ latestLactateThreshold: hrSettings.latestLactateThreshold })).toEqual({ max: null, lthr: 172 })
        expect(mapHrSettings({ userSettings: hrSettings['user-settings'] })).toEqual({ max: null, lthr: 172 })
    })

    it('maps a value outside the tab\'s input range, or one INTEGER cannot hold, to null', () => {
        const zones = [{ sport: 'RUNNING', maxHeartRateUsed: 2 ** 31, lactateThresholdHeartRateUsed: 260 }]
        expect(mapHrSettings({ heartRateZones: zones })).toEqual({ max: null, lthr: null })
        expect(mapHrSettings({ heartRateZones: [{ sport: 'RUNNING', maxHeartRateUsed: 99, lactateThresholdHeartRateUsed: 99 }] })).toEqual({ max: null, lthr: null })
    })

    it('reads nothing from user-settings but the threshold', () => {
        const withPii = { userData: { lactateThresholdHeartRate: 168, birthDate: '1990-01-01', weight: 70000 } }
        expect(mapHrSettings({ userSettings: withPii })).toEqual({ max: null, lthr: 168 })
    })

    it('returns nulls for missing or malformed payloads', () => {
        expect(mapHrSettings({})).toEqual({ max: null, lthr: null })
        expect(mapHrSettings({ heartRateZones: 'nope', latestLactateThreshold: {}, userSettings: [] })).toEqual({ max: null, lthr: null })
    })

    // Distinct value per source, so a reversed precedence changes the result.
    describe('precedence with distinct values per source', () => {
        const distinctZones = [
            { sport: 'DEFAULT', maxHeartRateUsed: 190, lactateThresholdHeartRateUsed: 172 },
            { sport: 'RUNNING', maxHeartRateUsed: 185, lactateThresholdHeartRateUsed: 165 },
        ]
        const distinctLactate = [{ hearRate: 170 }]
        const distinctUserSettings = { userData: { lactateThresholdHeartRate: 168 } }

        it('takes max and LTHR from the RUNNING entry when every source is present', () => {
            expect(mapHrSettings({
                heartRateZones: distinctZones,
                latestLactateThreshold: distinctLactate,
                userSettings: distinctUserSettings,
            })).toEqual({ max: 185, lthr: 165 })
        })

        it('takes max from DEFAULT when the RUNNING entry is absent, and LTHR from the lactate threshold', () => {
            expect(mapHrSettings({
                heartRateZones: [distinctZones[0]],
                latestLactateThreshold: distinctLactate,
                userSettings: distinctUserSettings,
            })).toEqual({ max: 190, lthr: 170 })
        })

        it('takes LTHR from the lactate threshold before user-settings when zones carry none', () => {
            expect(mapHrSettings({
                heartRateZones: [{ sport: 'RUNNING', maxHeartRateUsed: 185, lactateThresholdHeartRateUsed: null }],
                latestLactateThreshold: distinctLactate,
                userSettings: distinctUserSettings,
            })).toEqual({ max: 185, lthr: 170 })
        })
    })
})

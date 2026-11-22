import { describe, it, expect } from 'vitest'
import {
    LONG_FINISH_KM, MAIN_SETS, MAINTENANCE_SETS, PEAK_RACE_PACE_STEPS, maintenanceChoice, raceWeekChoices,
    type MainSetId, type WeekChoice,
} from './catalogue'
import { FOUR_BY_FOUR_BAND_MAX_S, GOAL_PACE_MAX_M, SUB_THRESHOLD_MAX_S } from './constants'
import { raceWeeks } from './phases'

const label = (c: WeekChoice) => (c.quality === null ? null : 'set' in c.quality ? c.quality.set : c.quality.kind)

describe('the catalogue respects the caps per session', () => {
    it('holds sub-threshold time to 30 minutes, which 3×10 reaches exactly', () => {
        for (const set of Object.values(MAIN_SETS).filter(s => s.kind === 'tempo')) {
            expect(set.reps * set.work_s!).toBeLessThanOrEqual(SUB_THRESHOLD_MAX_S)
        }
        expect(MAIN_SETS.tempo_3x10.reps * MAIN_SETS.tempo_3x10.work_s!).toBe(SUB_THRESHOLD_MAX_S)
    })

    it('holds 4×4-band time to 18 minutes; 4×4 is 16', () => {
        for (const set of Object.values(MAIN_SETS).filter(s => s.kind === 'intervals')) {
            expect(set.reps * set.work_s!).toBeLessThanOrEqual(FOUR_BY_FOUR_BAND_MAX_S)
        }
        expect(MAIN_SETS.intervals_4x4.reps * MAIN_SETS.intervals_4x4.work_s!).toBe(16 * 60)
    })

    it('makes each distance\'s last race-pace step its goal-pace cap', () => {
        for (const distance of ['half', '10k', '5k'] as const) {
            const steps = PEAK_RACE_PACE_STEPS[distance]
            for (const id of steps) expect(MAIN_SETS[id].reps * MAIN_SETS[id].work_m!).toBeLessThanOrEqual(GOAL_PACE_MAX_M[distance])
            const last = MAIN_SETS[steps[steps.length - 1]]
            expect(last.reps * last.work_m!).toBe(GOAL_PACE_MAX_M[distance])
        }
        expect(Math.max(...LONG_FINISH_KM) * 1000).toBeLessThanOrEqual(GOAL_PACE_MAX_M.half)
    })

    it('gives each peak two race-pace steps, so the half stops at 3×3 km (no 2×5 km)', () => {
        expect(PEAK_RACE_PACE_STEPS).toEqual({
            half: ['rp_half_2x3k', 'rp_half_3x3k'],
            '10k': ['rp_10k_5x1500', 'rp_10k_4x2k'],
            '5k': ['rp_5k_6x800', 'rp_5k_5x1k'],
        })
        expect(MAIN_SETS.rp_half_3x3k).toEqual({ kind: 'race_pace', reps: 3, work_m: 3000, recover_s: 180 })
        expect(GOAL_PACE_MAX_M.half).toBe(9000)
    })

    it('jogs 2 min between 3×10 reps and 3 min between 4×4 reps', () => {
        expect(MAIN_SETS.tempo_3x10).toEqual({ kind: 'tempo', reps: 3, work_s: 600, recover_s: 120 })
        expect(MAIN_SETS.intervals_4x4).toEqual({ kind: 'intervals', reps: 4, work_s: 240, recover_s: 180 })
        expect(MAIN_SETS.rp_half_2x3k).toEqual({ kind: 'race_pace', reps: 2, work_m: 3000, recover_s: 180 })
        expect(MAIN_SETS.rp_10k_5x1500).toEqual({ kind: 'race_pace', reps: 5, work_m: 1500, recover_s: 120 })
        expect(MAIN_SETS.rp_5k_6x800).toEqual({ kind: 'race_pace', reps: 6, work_m: 800, recover_s: 120 })
        expect(MAIN_SETS.rp_taper_3x1k).toEqual({ kind: 'race_pace', reps: 3, work_m: 1000, recover_s: 120 })
    })
})

describe('raceWeekChoices', () => {
    it('lays out a half plan that starts before winter', () => {
        const weeks = raceWeeks('half', '2026-11-23', '2027-04-11')
        const choices = raceWeekChoices(weeks, 'half', '2026-11-10')
        expect(choices.map(label)).toEqual([
            // base: tempo ramps 3×6 → 3×8 → 3×10, intervals 3×4 → 4×4; cutbacks (weeks 4 and 8) fall back one step
            'tempo_3x6', 'intervals_3x4', 'tempo_3x8', 'intervals_3x4',
            'tempo_3x10', 'intervals_4x4', 'tempo_3x10', 'intervals_3x4',
            // build: 3×10 and 4×4; the week-12 cutback runs 3×4
            'tempo_3x10', 'intervals_4x4', 'tempo_3x10', 'intervals_3x4', 'tempo_3x10', 'intervals_4x4',
            // peak: race pace alternating with 3×10
            'rp_half_2x3k', 'tempo_3x10', 'rp_half_3x3k', 'tempo_3x10',
            // taper week −1, race week, recovery
            'rp_taper_3x1k', 'race', null,
        ])
        expect(choices.map(c => (c.long.kind === 'long_finish' ? c.long.finish_km : 0)))
            .toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 5, 0, 0, 0])
    })

    it('places a time trial in the first outdoor week after winter and again once the anchor is 8 weeks old', () => {
        const weeks = raceWeeks('10k', '2027-03-01', '2027-06-27')
        const choices = raceWeekChoices(weeks, '10k', '2026-12-20')
        expect(choices.map(label)).toEqual([
            'time_trial', 'intervals_3x4', 'tempo_3x6', 'intervals_3x4', 'tempo_3x8', 'intervals_4x4',
            'tempo_3x10', 'intervals_3x4', 'tempo_3x10', 'time_trial', 'tempo_3x10', 'intervals_3x4',
            'rp_10k_5x1500', 'intervals_4x4', 'rp_10k_4x2k', 'intervals_4x4',
            'race', null,
        ])
    })

    it('never places a time trial in winter, peak or taper', () => {
        const weeks = raceWeeks('5k', '2026-11-23', '2027-03-14')
        const choices = raceWeekChoices(weeks, '5k', '2026-01-01')
        weeks.forEach((week, i) => {
            if (choices[i].quality?.kind === 'time_trial') {
                expect(week.season).toBe('summer')
                expect(['base', 'build']).toContain(week.phase)
            }
        })
        expect(choices.filter(c => c.quality?.kind === 'time_trial')).toHaveLength(1)
        expect(label(choices[0])).toBe('time_trial')
    })
})

describe('maintenanceChoice', () => {
    it('alternates the lighter sessions in a distance block', () => {
        expect([0, 1, 2, 3].map(p => maintenanceChoice('distance', p))).toEqual([
            { kind: 'tempo', set: 'tempo_2x10' },
            { kind: 'intervals', set: 'intervals_3x4' },
            { kind: 'tempo', set: 'tempo_2x10' },
            { kind: 'intervals', set: 'intervals_3x4' },
        ])
    })

    it('alternates the full sessions in a pace block and ends it with a time trial', () => {
        expect([0, 1, 2, 3].map(p => maintenanceChoice('pace', p))).toEqual([
            { kind: 'tempo', set: 'tempo_3x10' },
            { kind: 'intervals', set: 'intervals_4x4' },
            { kind: 'tempo', set: 'tempo_3x10' },
            { kind: 'time_trial' },
        ])
        const sets: readonly MainSetId[] = MAINTENANCE_SETS.pace
        expect(sets).toEqual(['tempo_3x10', 'intervals_4x4'])
    })
})

describe('raceWeekChoices: weeks before a regeneration take their trials from the rows', () => {
    // A half from 2026-04-06. Anchored on 2026-02-10, the rule places a trial on 2026-04-13, 62 days on.
    const weeks = raceWeeks('half', '2026-04-06', '2026-10-25')
    const placed = raceWeekChoices(weeks, 'half', '2026-02-10')

    it('keeps a past trial after its result re-anchors, so the ramp after it does not skip a step', () => {
        // The trial's own result is the new anchor, 2026-04-15; the rule alone no longer places it.
        const reanchored = raceWeekChoices(weeks, 'half', '2026-04-15', { before: '2026-04-20', trials: new Set(['2026-04-13']) })
        expect(reanchored.slice(0, 8).map(label)).toEqual([
            'tempo_3x6', 'time_trial', 'tempo_3x8', 'intervals_3x4',
            'tempo_3x10', 'intervals_3x4', 'tempo_3x10', 'intervals_3x4',
        ])
        expect(reanchored).toEqual(placed)
        // Without the rows, the trial week runs 3×4 and 2026-05-11 jumps a step, to 4×4.
        const ruleOnly = raceWeekChoices(weeks, 'half', '2026-04-15')
        expect([label(ruleOnly[1]), label(ruleOnly[5])]).toEqual(['intervals_3x4', 'intervals_4x4'])
    })

    it('makes a week before `before` a trial only if it is listed, and applies the rule from `before` on', () => {
        // Unlisted, 2026-04-13 is not a trial; from 2026-04-20 the rule sees the stale anchor (69 days) and places one.
        const unlisted = raceWeekChoices(weeks, 'half', '2026-02-10', { before: '2026-04-20', trials: new Set() })
        expect(unlisted.slice(0, 4).map(label)).toEqual(['tempo_3x6', 'intervals_3x4', 'time_trial', 'intervals_3x4'])
        // Listed, 2026-04-06 is a trial the rule would not have placed (55 days); it moves the anchor to 2026-04-06,
        // so the rule's next trial is 2026-06-08, 63 days on.
        const listed = raceWeekChoices(weeks, 'half', '2026-02-10', { before: '2026-04-20', trials: new Set(['2026-04-06']) })
        expect(listed.slice(0, 4).map(label)).toEqual(['time_trial', 'intervals_3x4', 'tempo_3x6', 'intervals_3x4'])
        expect(weeks.filter((_, i) => listed[i].quality?.kind === 'time_trial').map(w => w.week_start)).toEqual(['2026-04-06', '2026-06-08', '2026-08-10'])
    })
})

describe('the time-trial anchor only moves forward', () => {
    it('does not place a trial when a forced post-winter trial would have aged a fresher anchor', () => {
        const weeks = raceWeeks('10k', '2027-03-01', '2027-06-27')
        const choices = raceWeekChoices(weeks, '10k', '2027-04-07')
        const trials = weeks.filter((_, i) => choices[i].quality?.kind === 'time_trial').map(w => w.week_start)
        expect(trials).not.toContain('2027-05-03')
    })
})

describe('a cutback the review asked for (Wave 3 R2)', () => {
    it('holds no time trial in a maintenance pace block', () => {
        expect(maintenanceChoice('pace', 3)).toEqual({ kind: 'time_trial' })
        expect(maintenanceChoice('pace', 3, true)).toEqual({ kind: 'intervals', set: 'intervals_3x4' })
    })

    it("moves a race plan's rule-placed time trial to the next eligible week", () => {
        // The first outdoor week after winter, with an anchor older than 8 weeks: a trial week.
        const usual = raceWeekChoices(raceWeeks('10k', '2026-03-02', '2026-07-04'), '10k', '2025-12-01')
        expect(usual[0].quality).toEqual({ kind: 'time_trial' })
        const restarted = raceWeekChoices(raceWeeks('10k', '2026-03-02', '2026-07-04', ['2026-03-02']), '10k', '2025-12-01')
        expect(restarted[0].quality).not.toEqual({ kind: 'time_trial' })
        expect(restarted[1].quality).toEqual({ kind: 'time_trial' })
    })
})

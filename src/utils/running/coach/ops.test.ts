import { describe, it, expect, vi } from 'vitest'
import { generatePlan } from '@/utils/running/plan/generate'
import { reviewOutputSchema, type ReviewOperation } from './ops-schema'
import { planReviewOps, reviewLimits, upcomingWorkouts, validateReviewOps } from './ops'
import { FITNESS, PLAN, ROWS, context, op, out, row, withQuality } from './__fixtures__/review-context'

// The real generator, watched: one test checks that a refused set is not regenerated.
vi.mock('@/utils/running/plan/generate', async importOriginal => {
    const actual = await importOriginal<typeof import('@/utils/running/plan/generate')>()
    return { ...actual, generatePlan: vi.fn(actual.generatePlan) }
})

describe('reviewLimits (§7.6, R12, R13)', () => {
    it('allows a raise on quality_strong in two of the last three quality runs, and no cut without quality_short', () => {
        expect(reviewLimits(context({ workouts: withQuality([['quality_strong'], [], ['quality_strong']]) }))).toEqual({
            max_operations: 3, min_shorten_fraction: 0.6, vdot_delta_min: -2, vdot_delta_max: 0.5,
            raise_allowed: true, cut_allowed: false, hold_weeks_max: 2, cutback_allowed: true, taper_weeks: null,
        })
        expect(reviewLimits(context({ workouts: withQuality([['quality_short'], ['quality_short'], []]) }))).toMatchObject({ raise_allowed: false, cut_allowed: true })
    })

    it('allows no raise within 21 days of the last raise or re-anchor', () => {
        const recent = { ...PLAN, fitness: { ...FITNESS, last_reanchor_on: '2026-03-01' } }
        expect(reviewLimits(context({ plan: recent, workouts: withQuality([['quality_strong'], ['quality_strong'], []]) })).raise_allowed).toBe(false)
    })

    it('holds only the weeks the plan has, and allows no cutback when next week is not in it', () => {
        expect(reviewLimits(context({ today: '2026-04-15' }))).toMatchObject({ hold_weeks_max: 1, cutback_allowed: true })
        expect(reviewLimits(context({ today: '2026-04-22' }))).toMatchObject({ hold_weeks_max: 0, cutback_allowed: false })
    })
})

describe('reviewLimits: the morning after a race (I1)', () => {
    const strong = withQuality([['quality_strong'], ['quality_strong'], []])
    const short = withQuality([['quality_short'], ['quality_short'], []])

    it('allows no regenerating operation while the plan has not started, and still allows an ease', () => {
        const waiting = { ...PLAN, start_week: '2026-03-30' }
        expect(reviewLimits(context({ plan: waiting, workouts: strong }))).toMatchObject({ raise_allowed: false, cut_allowed: false, hold_weeks_max: 0, cutback_allowed: false })
        expect(reviewLimits(context({ plan: waiting, workouts: short }))).toMatchObject({ cut_allowed: false })
        const violations = (o: ReviewOperation) => planReviewOps(out(o), context({ plan: waiting, workouts: short })).violations
        expect(violations(op({ op: 'cutback_next_week' }))).toEqual(['cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).'])
        expect(violations(op({ op: 'adjust_fitness', vdot_delta: -1 }))).toEqual(['adjust_fitness: cutting is not allowed now (limits.cut_allowed is false).'])
        expect(violations(op({ op: 'hold_progression', weeks: 1 }))).toEqual(['hold_progression: at most 0 week(s) can be held now (limits.hold_weeks_max).'])
        expect(planReviewOps(out(op({ op: 'ease_workout', workout_id: '2026-03-30:2', to: 'shorter', distance_km: Math.round(row('2026-03-30:2').distance_km * 0.6 * 10 + 1) / 10 })),
            context({ plan: waiting })).violations).toEqual([])
    })

    // While this week is before start_week the not-started guard alone refuses these, so this pins the combined
    // case (a recovery week before start_week) rather than the phase read on its own.
    it('refuses raise and cut in a recovery week before start_week', () => {
        const recovery = (rows: ReturnType<typeof withQuality>) => rows.map(r => (r.week_start === '2026-03-16' ? { ...r, phase: 'recovery' as const } : r))
        const plan = { ...PLAN, start_week: '2026-03-23' }
        expect(reviewLimits(context({ plan, workouts: recovery(strong) }))).toMatchObject({ raise_allowed: false, cut_allowed: false, hold_weeks_max: 0 })
        const refused = planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: 0.5 })), context({ plan, workouts: recovery(strong) }))
        expect(refused.violations).toEqual(['adjust_fitness: raising is not allowed now (limits.raise_allowed is false).'])
        expect(planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: -1 })), context({ plan, workouts: recovery(short) })).violations)
            .toEqual(['adjust_fitness: cutting is not allowed now (limits.cut_allowed is false).'])
    })
})

describe('upcomingWorkouts', () => {
    it('lists the planned workouts of every week overlapping today to today + 13', () => {
        expect([...new Set(upcomingWorkouts(context()).map(w => w.week_start))]).toEqual(['2026-03-16', '2026-03-23', '2026-03-30'])
        expect(upcomingWorkouts(context()).some(w => w.id === '2026-03-16:1')).toBe(false)
    })
})

describe('planReviewOps: the limits', () => {
    it('refuses more than three operations, an operation twice, and a hold with a cutback', () => {
        const hold = op({ op: 'hold_progression', weeks: 1 })
        expect(planReviewOps(out(hold, hold, op({ op: 'cutback_next_week' }), op({ op: 'adjust_fitness', vdot_delta: -1 })), context()).violations).toEqual(expect.arrayContaining([
            'operations: at most 3, got 4.',
            'operations: hold_progression appears more than once.',
            'operations: hold_progression and cutback_next_week cannot both apply; choose one.',
        ]))
    })

    it('does not regenerate for a hold with a cutback, since the set is refused anyway', () => {
        vi.mocked(generatePlan).mockClear()
        const result = planReviewOps(out(op({ op: 'hold_progression', weeks: 1 }), op({ op: 'cutback_next_week' })), context())
        expect(result.violations).toEqual(['operations: hold_progression and cutback_next_week cannot both apply; choose one.'])
        expect(generatePlan).not.toHaveBeenCalled()
        vi.mocked(generatePlan).mockClear()
        expect(planReviewOps(out(op({ op: 'hold_progression', weeks: 1 })), context()).violations).toEqual([])
        expect(generatePlan).toHaveBeenCalledTimes(1)
    })

    it('bounds adjust_fitness and asks for the evidence', () => {
        const violations = (delta: number | null, workouts = withQuality([[], [], []])) =>
            planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: delta })), context({ workouts })).violations
        expect(violations(1)).toEqual(['adjust_fitness: vdot_delta must be from -2 to 0.5, and not 0.'])
        expect(violations(0)).toEqual(['adjust_fitness: vdot_delta must be from -2 to 0.5, and not 0.'])
        expect(violations(null)).toEqual(['adjust_fitness: vdot_delta must be from -2 to 0.5, and not 0.'])
        expect(violations(0.5)).toEqual(['adjust_fitness: raising is not allowed now (limits.raise_allowed is false).'])
        expect(violations(-1)).toEqual(['adjust_fitness: cutting is not allowed now (limits.cut_allowed is false).'])
    })

    it('bounds hold_progression and cutback_next_week', () => {
        expect(planReviewOps(out(op({ op: 'hold_progression', weeks: 3 })), context()).violations).toEqual(['hold_progression: weeks must be 1 or 2.'])
        // A fractional weeks parses (ops-schema.ts) and is refused here, with a violation the retry can act on.
        expect(reviewOutputSchema.safeParse(out(op({ op: 'hold_progression', weeks: 1.5 }))).success).toBe(true)
        expect(planReviewOps(out(op({ op: 'hold_progression', weeks: 1.5 })), context()).violations).toEqual(['hold_progression: weeks must be 1 or 2.'])
        expect(planReviewOps(out(op({ op: 'hold_progression', weeks: 2 })), context({ today: '2026-04-15' })).violations)
            .toEqual(['hold_progression: at most 1 week(s) can be held now (limits.hold_weeks_max).'])
        expect(planReviewOps(out(op({ op: 'cutback_next_week' })), context({ today: '2026-04-22' })).violations)
            .toEqual(['cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).'])
    })

    it('eases only a planned workout from upcoming, by its own rules', () => {
        const ease = (over: Partial<ReviewOperation>) => planReviewOps(out(op({ op: 'ease_workout', ...over })), context()).violations
        expect(ease({ workout_id: 'nope', to: 'easy' })).toEqual(['ease_workout: workout_id must be the id of a planned run in upcoming; got nope.'])
        expect(ease({ workout_id: '2026-04-13:1', to: 'easy' })).toEqual(['ease_workout: workout_id must be the id of a planned run in upcoming; got 2026-04-13:1.'])
        expect(ease({ workout_id: '2026-03-16:1', to: 'easy' })).toEqual(['ease_workout: workout_id must be the id of a planned run in upcoming; got 2026-03-16:1.'])
        expect(ease({ workout_id: '2026-03-23:2', to: null })).toEqual(['ease_workout: to must be "easy" or "shorter".'])
        expect(ease({ workout_id: '2026-03-23:2', to: 'easy' })).toEqual([`ease_workout 2026-03-23:2: "${row('2026-03-23:2').title}" is already easy; use to "shorter".`])
    })

    it('turns a generation that breaks an invariant into a violation, never a throw', () => {
        const broken = context({ workouts: withQuality([[], [], []]).filter(r => r.id !== '2026-03-09:3') })
        expect(planReviewOps(out(op({ op: 'hold_progression', weeks: 1 })), broken).violations)
            .toContain('the operations break invariant 1: week 2026-03-09 has slots 1,2; summer needs 1,2,3')
    })
})

describe('planReviewOps: application, in memory (§7.6 order)', () => {
    it('adjusts fitness and regenerates from next Monday at the new paces', () => {
        const ctx = context({ workouts: withQuality([['quality_short'], ['quality_short'], []]) })
        const plan = planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: -1 })), ctx)
        expect(plan.violations).toEqual([])
        expect(plan.fitness).toMatchObject({ vdot: 44, source: 'manual', date: '2026-02-20', last_raise_on: null })
        expect(plan.applied).toEqual([{ step: 'op', op: 'adjust_fitness', vdot_from: 45, vdot_to: 44 }])
        expect(plan.regeneration!.fromWeek).toBe('2026-03-23')
        const quality = plan.regeneration!.drafts.find(d => d.week_start === '2026-03-30' && d.slot === 1)!
        expect(quality.distance_km).toBeLessThan(row('2026-03-30:1').distance_km)
    })

    it('refuses a raise that rounds to no change, so last_raise_on is never stamped for it (M3)', () => {
        const ctx = context({ workouts: withQuality([['quality_strong'], ['quality_strong'], []]) })
        const plan = planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: 0.04 })), ctx)
        expect(plan.violations).toEqual(['adjust_fitness: vdot_delta changes nothing after rounding.'])
        expect(plan.fitness).toBeNull()
        expect(plan.applied).toEqual([])
    })

    it('stamps last_raise_on when fitness rises', () => {
        const ctx = context({ workouts: withQuality([['quality_strong'], ['quality_strong'], []]) })
        expect(planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: 0.5 })), ctx).fitness).toMatchObject({ vdot: 45.5, last_raise_on: '2026-03-18' })
    })

    it('holds this week\'s planned level from next Monday, and restarts the rhythm on a cutback', () => {
        const thisWeek = ROWS.filter(r => r.week_start === '2026-03-16')
        const km = Math.round(thisWeek.reduce((s, r) => s + r.distance_km, 0) * 100) / 100
        const held = planReviewOps(out(op({ op: 'hold_progression', weeks: 2 })), context())
        expect(held.violations).toEqual([])
        expect(held.adjustments).toEqual({ hold: { from_week: '2026-03-23', until_week: '2026-03-30', km, long_km: row('2026-03-16:2').distance_km } })
        expect(held.applied).toEqual([{ step: 'op', op: 'hold_progression', weeks: 2, until_week: '2026-03-30' }])

        const cut = planReviewOps(out(op({ op: 'cutback_next_week' })), context())
        expect(cut.adjustments).toEqual({ restarts: ['2026-03-23'] })
        expect(cut.applied).toEqual([{ step: 'op', op: 'cutback_next_week', week: '2026-03-23' }])
        expect(cut.regeneration!.fromWeek).toBe('2026-03-23')
    })

    it('keeps an earlier restart when it restarts the rhythm again (W15)', () => {
        // A restart before the plan's start is kept in the list but ignored by the rhythm, so the fixture's rows still hold.
        const ctx = context({ plan: { ...context().plan, adjustments: { restarts: ['2026-02-23'] } } })
        expect(planReviewOps(out(op({ op: 'cutback_next_week' })), ctx).adjustments).toEqual({ restarts: ['2026-02-23', '2026-03-23'] })
    })

    it('eases onto the regenerated rows, by id, at the adjusted paces', () => {
        const ctx = context({ workouts: withQuality([['quality_short'], ['quality_short'], []]) })
        const plan = planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: -1 }), op({ op: 'ease_workout', workout_id: '2026-03-30:1', to: 'easy' })), ctx)
        expect(plan.violations).toEqual([])
        const regenerated = plan.regeneration!.drafts.find(d => d.week_start === '2026-03-30' && d.slot === 1)!
        expect(plan.eases).toEqual([{ id: '2026-03-30:1', row: expect.objectContaining({ kind: 'easy', est_minutes: regenerated.est_minutes }) }])
        expect(plan.applied.map(a => a.op)).toEqual(['adjust_fitness', 'ease_workout'])
        expect(plan.applied[1]).toEqual({
            step: 'op', op: 'ease_workout', workout_id: '2026-03-30:1', to: 'easy', from_title: regenerated.title,
            distance_km: null, week_start: '2026-03-30', scheduled: null,
        })
    })

    it('never fails the week after an eased long run on the chain (R5)', () => {
        const long = row('2026-03-30:2')
        const shorter = Math.round(long.distance_km * 0.6 * 10 + 1) / 10
        const plan = planReviewOps(out(op({ op: 'ease_workout', workout_id: long.id, to: 'shorter', distance_km: shorter })), context())
        expect(plan.violations).toEqual([])
        expect(plan.regeneration).toBeNull()
        expect(plan.eases[0].row.distance_km).toBe(shorter)
        expect(validateReviewOps(out(op({ op: 'ease_workout', workout_id: long.id, to: 'shorter', distance_km: shorter })), context())).toEqual({ ok: true })
    })

    it('applies nothing when anything is invalid', () => {
        const plan = planReviewOps(out(op({ op: 'cutback_next_week' }), op({ op: 'adjust_fitness', vdot_delta: 3 })), context())
        expect(plan.applied).toEqual([])
        expect(validateReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: 3 })), context())).toEqual({
            ok: false, violations: ['adjust_fitness: vdot_delta must be from -2 to 0.5, and not 0.'],
        })
    })
})

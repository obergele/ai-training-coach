'use client'

import { useEffect, useState } from 'react'
import { toZonedTime } from 'date-fns-tz'
import { HeroScoreboard } from '@/components/arena/hero-scoreboard'
import { SafetyNetPips } from '@/components/arena/safety-net-pips'
import { TugOfWarBar } from '@/components/arena/tug-of-war-bar'
import {
    SAFETY_NET_GYM_TARGET,
    SAFETY_NET_RUN_TARGET,
    tugOfWarPosition,
} from '@/utils/competition/score'
import type { CompetitionContext, DayIndex, WeekScore } from '@/utils/competition/types'
import type { CelebrateMode } from './celebrate-mode'
import { DailyShowdown } from './daily-showdown'
import { WeekCountdown } from './week-countdown'
import { useCelebration } from './use-celebration'

/**
 * The screen the whole feature exists for. Spec §4.A, top to bottom:
 * countdown, hero scoreboard, safety net, tug-of-war, daily showdown.
 *
 * Everything here is viewer-relative — every player sees themselves on the
 * left — while the data underneath is slot-absolute. The mapping happens once,
 * here, and the child components never see a PlayerSlot.
 */

/** Monday-first day index in the competition's timezone. */
export function todayIndexIn(timezone: string, now: Date): DayIndex {
    // getDay() is Sunday-first; DayEntry.day is Monday-first.
    return ((toZonedTime(now, timezone).getDay() + 6) % 7) as DayIndex
}

export function ThisWeekPanel({
    competition,
    thisWeek,
    celebrate = null,
}: {
    competition: CompetitionContext
    thisWeek: WeekScore
    /**
     * Which celebration to play once on mount, or null for none.
     *
     * 'self' arrives from src/app/log/actions.ts after the viewer logs a
     * current-week session. 'opponent' arrives from a feature 12 push
     * notification, which is only ever about the other player. The mode
     * decides whose point comes off below and which digit counts up —
     * read it from the wrong player and this panel states something false
     * about who trained.
     */
    celebrate?: CelebrateMode | null
}) {
    /**
     * useCelebration fires true for exactly one RENDER of its own hook
     * instance, not for the whole mount — see its doc comment. But
     * `todayIndex` below only resolves after an effect runs, which is
     * necessarily a LATER render than the one useCelebration fires on. If the
     * animated props were wired straight to useCelebration's return value,
     * that second render would flip them all back off mid-flight: the hero's
     * count-up timer gets cancelled before it fires, the bar's
     * requestAnimationFrame gets cancelled before it can transition away from
     * animateFrom (freezing it at the pre-log position forever), and today's
     * box — gated on todayIndex, which is only non-null from that second
     * render on — would never get to animate at all.
     *
     * Latching the decision into local state once, on mount, keeps every
     * animated prop below true for the panel's whole lifetime instead.
     *
     * That latch depends on this panel REMOUNTING on the navigation that sets
     * the flag, which it does today: the celebration arrives as a router.push
     * to /arena, so the whole Arena tree is new. A future change that keeps
     * this panel mounted across that navigation — a client-side cache, a
     * layout that hoists the panels, a transition that reuses the tree —
     * would leave `celebrating` stuck at whatever it was on the mount before
     * and silently kill the celebration. Nothing here would fail; the
     * animation would just stop happening.
     */
    const celebrateOnce = useCelebration(celebrate)
    const [celebrating, setCelebrating] = useState(celebrateOnce)

    /**
     * Latch the first KNOWN mode, which is not always the first render's.
     *
     * usePrefersReducedMotion deliberately answers "reduced" on the server,
     * so that SSR never paints an animation's start state to someone who
     * opted out. The cost is that a hydrating render reads reduced = true and
     * useCelebration returns null; React corrects the preference immediately
     * afterwards, but a plain useState initialiser has already taken the null
     * and kept it forever.
     *
     * Feature 10 never hit that: its celebration arrives by router.push from
     * the log form, a client-side navigation with no hydration in it, so the
     * very first render already knows the real preference. Feature 12's push
     * notification is a service worker opening or navigating a window, which
     * is ALWAYS a full document load — so the deep link took the one path
     * where the gate was already shut. It shipped animating nothing.
     *
     * Guarded on `!celebrating` so it stays a once-per-mount latch: the mode
     * is written once and never revised, exactly as before.
     * celebration-hydration.test.tsx is what holds this.
     */
    useEffect(() => {
        /* eslint-disable-next-line react-hooks/set-state-in-effect */
        if (celebrateOnce && !celebrating) setCelebrating(celebrateOnce)
    }, [celebrateOnce, celebrating])

    /**
     * Read after mount, not during render. The server and the client can
     * disagree about the day across a midnight boundary, and that disagreement
     * would be a hydration mismatch on the pulsing ghost's class. Before the
     * effect runs no ghost pulses, which is the correct steady state anyway.
     */
    const [todayIndex, setTodayIndex] = useState<DayIndex | null>(null)

    // Read today's index on mount, not during render: intentionally reads a
    // value (the client's wall-clock day) that can disagree with the server
    // across a midnight boundary, which is exactly the hydration-mismatch
    // case this rule exists to flag elsewhere — here it is the point.
    useEffect(() => {
        /* eslint-disable-next-line react-hooks/set-state-in-effect */
        setTodayIndex(todayIndexIn(thisWeek.timezone, new Date()))
    }, [thisWeek.timezone])

    const opponentSlot = competition.me === 'p1' ? 'p2' : 'p1'
    const left = thisWeek[competition.me]
    const right = thisWeek[opponentSlot]
    const tied = thisWeek.outcome === 'tie-condition'

    /**
     * tugOfWarPosition's sign is slot-absolute: positive means p1 leads. The
     * bar's is viewer-relative and inverted from it — negative means the LEFT
     * player dominates, and the left player is always the viewer. So a p1
     * viewer's own lead has to flip sign to push left, and a p2 viewer's
     * p1-positive value already points at the right side, where p1 is sitting.
     */
    const absolute = tugOfWarPosition(thisWeek.p1.points, thisWeek.p2.points)
    const position = competition.me === 'p1' ? -absolute : absolute

    /**
     * Slot-absolute, then flipped to viewer-relative exactly as `position` is
     * on the line above — the two must be computed the same way or the bar
     * animates the wrong direction. Exactly one point was just scored, so
     * removing it from the SCORER reconstructs where the bar stood a moment
     * ago. Which player that is depends on the mode, and reading it from the
     * viewer unconditionally is the bug feature 12 would otherwise have
     * shipped: a push is always about the opponent.
     *
     * "Exactly one point" holds for both modes, for two different reasons.
     * For 'self' it is arenaRedirectFor in src/app/log/actions.ts, which only
     * appends `celebrate=1` for a session in the current week, on or after
     * the competition's `started_on`, and of an activity type that scores. A
     * Sick day and a below-the-floor date both reach the Arena without the
     * flag. For 'opponent' it is the deep link itself: that URL is only ever
     * reached by tapping a notification, and a notification only exists
     * because emit_competition_event wrote a row, which it does only for a
     * session that scored.
     */
    const animateFrom = celebrating
        ? (() => {
              const scorer = celebrating === 'self' ? competition.me : opponentSlot
              const p1Before = scorer === 'p1' ? thisWeek.p1.points - 1 : thisWeek.p1.points
              const p2Before = scorer === 'p2' ? thisWeek.p2.points - 1 : thisWeek.p2.points
              const absoluteBefore = tugOfWarPosition(p1Before, p2Before)
              return competition.me === 'p1' ? -absoluteBefore : absoluteBefore
          })()
        : undefined

    return (
        <div data-testid="this-week-panel" className="flex flex-col gap-6">
            <WeekCountdown isoWeek={thisWeek.isoWeek} timezone={thisWeek.timezone} tied={tied} />

            <HeroScoreboard
                leftPoints={left.points}
                rightPoints={right.points}
                leftAccent={left.accent}
                rightAccent={right.accent}
                leftName={left.displayName}
                rightName={right.displayName}
                animate={celebrating === 'self' ? 'left' : celebrating === 'opponent' ? 'right' : null}
            />

            <div className="flex items-center justify-between gap-4">
                <SafetyNetPips
                    runCount={left.runCount}
                    gymCount={left.gymCount}
                    runTarget={SAFETY_NET_RUN_TARGET}
                    gymTarget={SAFETY_NET_GYM_TARGET}
                    secured={left.safetyNetSecured}
                    accent={left.accent}
                />
                <SafetyNetPips
                    runCount={right.runCount}
                    gymCount={right.gymCount}
                    runTarget={SAFETY_NET_RUN_TARGET}
                    gymTarget={SAFETY_NET_GYM_TARGET}
                    secured={right.safetyNetSecured}
                    accent={right.accent}
                />
            </div>

            <TugOfWarBar
                position={position}
                leftAccent={left.accent}
                rightAccent={right.accent}
                tieSecured={tied}
                animateFrom={animateFrom}
            />

            <DailyShowdown
                left={left}
                right={right}
                showGhosts
                todayIndex={todayIndex}
                animateDay={celebrating === 'self' ? todayIndex : null}
            />
        </div>
    )
}

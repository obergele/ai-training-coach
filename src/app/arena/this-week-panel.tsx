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
import { DailyShowdown } from './daily-showdown'
import { WeekCountdown } from './week-countdown'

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
    celebrate = false,
}: {
    competition: CompetitionContext
    thisWeek: WeekScore
    /** Wave 5 Track A drives the choreography off this. Unused here. */
    celebrate?: boolean
}) {
    void celebrate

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
            />

            <DailyShowdown left={left} right={right} showGhosts todayIndex={todayIndex} />
        </div>
    )
}

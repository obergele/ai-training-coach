import { HeroScoreboard } from '@/components/arena/hero-scoreboard'
import { SafetyNetPips } from '@/components/arena/safety-net-pips'
import { TugOfWarBar } from '@/components/arena/tug-of-war-bar'
import {
    SAFETY_NET_GYM_TARGET,
    SAFETY_NET_RUN_TARGET,
    tugOfWarPosition,
} from '@/utils/competition/score'
import type {
    CompetitionContext,
    PlayerSide,
    PlayerSlot,
    WeekOutcome,
    WeekScore,
} from '@/utils/competition/types'
import { DailyShowdown } from './daily-showdown'
import { GloryBanner } from './glory-banner'

/**
 * Spec §4.B: the same screen as This Week, settled. The banner takes the
 * countdown's slot, the loser desaturates, the bar is locked with its starting
 * centre marked, and nothing moves.
 *
 * No timers, no ticking state, no pulse. If something on this screen animates,
 * it is a bug.
 */

/** Viewer-relative side to dim. Null whenever the week was not won. */
export function loserSide(outcome: WeekOutcome, me: PlayerSlot): PlayerSide | null {
    if (outcome !== 'p1' && outcome !== 'p2') return null

    const loser: PlayerSlot = outcome === 'p1' ? 'p2' : 'p1'

    return loser === me ? 'left' : 'right'
}

export function LastWeekPanel({
    competition,
    lastWeek,
}: {
    competition: CompetitionContext
    lastWeek: WeekScore | null
}) {
    /**
     * `null` is the only empty case this panel recognises, and it covers two
     * causes it does not need to tell apart: the first week of the rivalry,
     * and a failed RPC. Whether a *previous* week predates the competition is
     * already decided upstream — `loadArenaScreen` in `queries.ts` computes
     * `previousWeekExisted` from the week's real end date and only fetches
     * `lastWeek` when that holds. `started_on` is not pinned to a Monday, so
     * a week can overlap the competition's start without being contained by
     * it; re-testing containment here against `lastWeek.weekStart` would
     * treat a real, in-range week as absent whenever the start date fell
     * midweek. Do not re-decide it here — this is one of three places that
     * used to encode this rule, and the disagreement between them was the
     * bug.
     */
    if (!lastWeek) {
        return (
            <div data-testid="last-week-panel" className="py-8 text-center">
                <p className="text-xl font-black tracking-wide uppercase">NO PREVIOUS WEEK</p>
            </div>
        )
    }

    const opponentSlot = competition.me === 'p1' ? 'p2' : 'p1'
    const left = lastWeek[competition.me]
    const right = lastWeek[opponentSlot]
    const loser = loserSide(lastWeek.outcome, competition.me)
    const tied = lastWeek.outcome === 'tie-condition'

    const winnerName =
        lastWeek.outcome === 'p1' || lastWeek.outcome === 'p2'
            ? lastWeek[lastWeek.outcome].displayName
            : null

    // Slot-absolute sign flipped for a p1 viewer — the bar reads negative as
    // left-dominant and the viewer is always on the left. Same mapping This
    // Week does, for the same reason.
    const absolute = tugOfWarPosition(lastWeek.p1.points, lastWeek.p2.points)
    const position = competition.me === 'p1' ? -absolute : absolute

    return (
        <div data-testid="last-week-panel" className="flex flex-col gap-6">
            <GloryBanner outcome={lastWeek.outcome} isoWeek={lastWeek.isoWeek} winnerName={winnerName} />

            <HeroScoreboard
                leftPoints={left.points}
                rightPoints={right.points}
                leftAccent={left.accent}
                rightAccent={right.accent}
                leftName={left.displayName}
                rightName={right.displayName}
                loser={loser}
            />

            <div className="flex items-center justify-between gap-4">
                <SafetyNetPips
                    runCount={left.runCount}
                    gymCount={left.gymCount}
                    runTarget={SAFETY_NET_RUN_TARGET}
                    gymTarget={SAFETY_NET_GYM_TARGET}
                    secured={left.safetyNetSecured}
                    accent={left.accent}
                    desaturated={loser === 'left'}
                />
                <SafetyNetPips
                    runCount={right.runCount}
                    gymCount={right.gymCount}
                    runTarget={SAFETY_NET_RUN_TARGET}
                    gymTarget={SAFETY_NET_GYM_TARGET}
                    secured={right.safetyNetSecured}
                    accent={right.accent}
                    desaturated={loser === 'right'}
                />
            </div>

            <TugOfWarBar
                position={position}
                leftAccent={left.accent}
                rightAccent={right.accent}
                frozen
                tieSecured={tied}
            />

            <DailyShowdown left={left} right={right} showGhosts={false} loser={loser} />
        </div>
    )
}

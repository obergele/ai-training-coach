import type { CompetitionContext, WeekScore } from '@/utils/competition/types'

/** Placeholder. Feature 07 replaces this body; the props stay. */
export function ThisWeekPanel({
    competition,
    thisWeek,
}: {
    competition: CompetitionContext
    thisWeek: WeekScore
}) {
    return (
        <div data-testid="this-week-panel" className="flex flex-col gap-1 py-8 text-center">
            <p className="text-xl font-bold uppercase tracking-wide">THIS WEEK</p>
            <p className="text-sm text-muted-foreground">
                Week {thisWeek.isoWeek} — {competition.p1.displayName} vs {competition.p2.displayName}
            </p>
        </div>
    )
}

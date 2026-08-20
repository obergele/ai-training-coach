import type { CompetitionContext, WeekScore } from '@/utils/competition/types'

/** Placeholder. Feature 08 replaces this body; the props stay. */
export function LastWeekPanel({
    competition,
    lastWeek,
}: {
    competition: CompetitionContext
    lastWeek: WeekScore | null
}) {
    return (
        <div data-testid="last-week-panel" className="flex flex-col gap-1 py-8 text-center">
            <p className="text-xl font-bold uppercase tracking-wide">LAST WEEK</p>
            <p className="text-sm text-muted-foreground">
                {lastWeek
                    ? `Week ${lastWeek.isoWeek} — ${competition.p1.displayName} vs ${competition.p2.displayName}`
                    : 'NO PREVIOUS WEEK'}
            </p>
        </div>
    )
}

import type { CompetitionContext, YearGrid } from '@/utils/competition/types'

/** Placeholder. Feature 09 replaces this body; the props stay. */
export function AllTimePanel({
    competition,
    yearGrid,
}: {
    competition: CompetitionContext
    yearGrid: YearGrid | null
}) {
    return (
        <div data-testid="all-time-panel" className="flex flex-col gap-1 py-8 text-center">
            <p className="text-xl font-bold uppercase tracking-wide">ALL-TIME</p>
            <p className="text-sm text-muted-foreground">
                {yearGrid
                    ? `${yearGrid.weeks.length} weeks of ${yearGrid.isoYear} — since ${competition.startedOn}`
                    : 'NO SEASON DATA'}
            </p>
        </div>
    )
}

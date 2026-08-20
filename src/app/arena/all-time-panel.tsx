import type { CompetitionContext, YearGrid } from '@/utils/competition/types'
import { groupWeeksByMonth } from '@/utils/competition/year-grid-months'
import { WeekBox } from './week-box'

/**
 * Spec §4.C: the whole ISO year as one colour block — twelve month rows,
 * 52 or 53 boxes, each filled in the winner's accent.
 *
 * Six week columns, not five: a 31-day month holds at most five Mondays, and
 * a December that also owns the next ISO year's week 1 holds six.
 *
 * The gap is 0.375rem rather than a hairline because the tie box's radiant
 * border bleeds outside its own square — at a tighter gap the glow collides
 * with the neighbouring week.
 */
export function AllTimePanel({
    competition,
    yearGrid,
}: {
    competition: CompetitionContext
    yearGrid: YearGrid | null
}) {
    if (!yearGrid) {
        return (
            <div data-testid="all-time-panel" className="py-8 text-center">
                <p className="text-xl font-black tracking-wide uppercase">NO SEASON DATA</p>
            </div>
        )
    }

    const rows = groupWeeksByMonth(yearGrid, competition.timezone)

    return (
        <div data-testid="all-time-panel" className="flex flex-col gap-1.5">
            <p className="text-xs font-bold tracking-[0.2em] text-muted-foreground uppercase">
                {yearGrid.isoYear}
            </p>

            {rows.map((row) => (
                <div
                    key={row.month}
                    data-testid="month-row"
                    className="grid grid-cols-[2.25rem_repeat(6,1fr)] items-center gap-1.5"
                >
                    <span className="text-[0.625rem] font-black tracking-widest text-muted-foreground uppercase">
                        {row.label}
                    </span>

                    {row.weeks.map((week) => (
                        <WeekBox
                            key={week.isoWeek}
                            isoWeek={week.isoWeek}
                            state={week.state}
                            p1Accent={competition.p1.accent}
                            p2Accent={competition.p2.accent}
                            p1Name={competition.p1.displayName}
                            p2Name={competition.p2.displayName}
                        />
                    ))}
                </div>
            ))}
        </div>
    )
}

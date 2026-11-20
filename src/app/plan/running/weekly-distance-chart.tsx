'use client'

import { format, parseISO } from 'date-fns'
import { Bar, BarChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { WeekDistance } from '@/utils/running/tab/chart'
import { formatKm, weekLabel } from '@/utils/running/tab/format'

/** B17: one series, one hue from the theme. Done is solid; planned is the same hue at 25%, outlined. */
const COLOR = 'var(--chart-2)'

export type ChartDatum = WeekDistance & { done: number; ahead: number }

/** Stacked: done (solid) under ahead (light). Past weeks are all done, future weeks all ahead, this week both. */
export function chartData(series: readonly WeekDistance[]): ChartDatum[] {
    return series.map(w => ({
        ...w,
        done: w.actual_km ?? 0,
        ahead: w.remaining_km ?? (w.actual_km === null ? w.planned_km ?? 0 : 0),
    }))
}

/** Consecutive winter weeks, for the background bands. */
export function winterRuns(series: readonly WeekDistance[]): { from: string; to: string }[] {
    const runs: { from: string; to: string }[] = []
    series.forEach((w, i) => {
        if (w.season !== 'winter') return
        if (i > 0 && series[i - 1].season === 'winter') runs[runs.length - 1].to = w.week_start
        else runs.push({ from: w.week_start, to: w.week_start })
    })
    return runs
}

function WeekTooltip({ week }: { week: ChartDatum }) {
    return (
        <div className="rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-sm">
            <p className="mb-1 font-medium">{weekLabel(week.week_start)}</p>
            {week.actual_km !== null && <p>Done: {formatKm(week.actual_km)}</p>}
            {week.planned_km !== null && <p className="text-muted-foreground">Planned: {formatKm(week.planned_km)}</p>}
        </div>
    )
}

/**
 * Weekly distance (running plan spec §9.3; Wave 2b B17): done km solid,
 * planned km light and outlined, this week both stacked; winter weeks on a
 * muted band; race week marked. A tap anywhere in a week's column opens its
 * row. The table under it carries the same numbers for screen readers, so the
 * drawing itself is aria-hidden.
 */
export function WeeklyDistanceChart({ series, onSelectWeek }: { series: readonly WeekDistance[]; onSelectWeek: (week: string) => void }) {
    if (series.length === 0) return null
    const data = chartData(series)
    const winter = winterRuns(series)
    const race = series.find(w => w.marker === 'race')
    return (
        <figure className="space-y-2">
            <p className="text-xs text-muted-foreground">Kilometres per week</p>
            <div className="h-48 w-full" aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                        data={data}
                        margin={{ top: 16, right: 4, left: 0, bottom: 0 }}
                        barCategoryGap={2}
                        onClick={state => {
                            if (typeof state?.activeLabel === 'string') onSelectWeek(state.activeLabel)
                        }}
                    >
                        {winter.map(r => (
                            <ReferenceArea key={r.from} x1={r.from} x2={r.to} fill="var(--muted)" fillOpacity={1} strokeOpacity={0} />
                        ))}
                        <XAxis dataKey="week_start" tickFormatter={(w: string) => format(parseISO(w), 'd MMM')} fontSize={11} tickLine={false} axisLine={false} minTickGap={16} />
                        <YAxis fontSize={11} tickLine={false} axisLine={false} width={32} allowDecimals={false} />
                        <Tooltip
                            cursor={{ fill: 'var(--accent)' }}
                            content={({ active, payload }) => (active && payload?.length ? <WeekTooltip week={payload[0].payload as ChartDatum} /> : null)}
                        />
                        <Bar dataKey="done" stackId="km" fill={COLOR} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        <Bar dataKey="ahead" stackId="km" fill={COLOR} fillOpacity={0.25} stroke={COLOR} strokeWidth={1.5} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        {race && (
                            <ReferenceLine
                                x={race.week_start}
                                stroke="var(--foreground)"
                                strokeDasharray="3 3"
                                label={{ value: 'Race', position: 'top', fontSize: 11, fill: 'var(--foreground)' }}
                            />
                        )}
                    </BarChart>
                </ResponsiveContainer>
            </div>
            <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR }} />
                    Done
                </span>
                <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm border-[1.5px]" style={{ borderColor: COLOR, background: 'color-mix(in oklab, var(--chart-2) 25%, transparent)' }} />
                    Planned
                </span>
                {winter.length > 0 && (
                    <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-sm bg-muted" />
                        Treadmill season
                    </span>
                )}
            </figcaption>
            <table className="sr-only">
                <caption>Weekly running distance</caption>
                <thead>
                    <tr>
                        <th scope="col">Week</th>
                        <th scope="col">Done</th>
                        <th scope="col">Planned</th>
                    </tr>
                </thead>
                <tbody>
                    {series.map(w => (
                        <tr key={w.week_start}>
                            <th scope="row">{weekLabel(w.week_start)}{w.marker === 'race' ? ' (race week)' : ''}</th>
                            <td>{w.actual_km === null ? '–' : formatKm(w.actual_km)}</td>
                            <td>{w.planned_km === null ? '–' : formatKm(w.planned_km)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </figure>
    )
}

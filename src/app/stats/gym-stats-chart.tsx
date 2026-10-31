'use client'

import type { ReactNode } from 'react'
import { format } from 'date-fns'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { bucketLabel, type Bucket, type RepMaxPoint, type VolumeMetric, type VolumePoint } from '@/utils/gym/stats'

const ACCENT = '#8b5cf6' // violet, the Gym card's colour on /workout

const METRIC_LABEL: Record<VolumeMetric, string> = {
    reps: 'Rep count',
    weight: 'Avg weight',
    volume: 'Total volume',
}

const AXIS_TICK: Record<Bucket, string> = {
    day: 'd MMM',
    week: 'd MMM',
    month: 'MMM yy',
    year: 'yyyy',
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

/** Axis labels: in full below 10,000, where compact would round 1,350 to "1.4K". */
export function axisNumber(value: number): string {
    return Math.abs(value) < 10_000 ? value.toLocaleString('en-US') : compact.format(value)
}

function formatMetric(value: number, metric: VolumeMetric): string {
    if (metric === 'reps') return `${value.toLocaleString('en-US')} reps`
    return `${value.toLocaleString('en-US')} kg`
}

export type GymStatsChartProps =
    | { view: 'repmax'; points: RepMaxPoint[]; start: Date | null; now: Date; emptyMessage: string }
    | { view: 'volume'; points: VolumePoint[]; bucket: Bucket; metric: VolumeMetric; emptyMessage: string }

function TooltipBox({ children }: { children: ReactNode }) {
    return <div className="rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-sm">{children}</div>
}

export function RepMaxTooltipContent({ point }: { point: RepMaxPoint }) {
    return (
        <TooltipBox>
            <p className="mb-1 font-medium">{format(point.ts, 'MMM d, yyyy')}</p>
            <p className="font-mono text-violet-500">Est. 1RM: {point.oneRepMax} kg</p>
            <p className="text-muted-foreground">{point.sets} × {point.reps} @ {point.weightKg} kg</p>
        </TooltipBox>
    )
}

export function VolumeTooltipContent({ point, bucket, metric }: { point: VolumePoint; bucket: Bucket; metric: VolumeMetric }) {
    return (
        <TooltipBox>
            <p className="mb-1 font-medium">{bucketLabel(point.ts, bucket)}</p>
            {point.value != null && (
                <p className="font-mono text-violet-500">{METRIC_LABEL[metric]}: {formatMetric(point.value, metric)}</p>
            )}
        </TooltipBox>
    )
}

/** /stats' one chart: estimated 1RM as a line over time, or volume as bars per period. */
export function GymStatsChart(props: GymStatsChartProps) {
    if (props.points.length === 0) {
        return (
            <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
                {props.emptyMessage}
            </div>
        )
    }

    if (props.view === 'repmax') {
        const { points, start, now } = props
        return (
            <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                    <XAxis
                        dataKey="ts"
                        type="number"
                        scale="time"
                        domain={[start?.getTime() ?? points[0].ts, now.getTime()]}
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(ts: number) => format(ts, 'd MMM')}
                        minTickGap={24}
                    />
                    <YAxis
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        unit=" kg"
                        width={56}
                        allowDecimals={false}
                        domain={['auto', 'auto']}
                    />
                    <Tooltip
                        cursor={{ stroke: 'hsl(var(--muted-foreground))', strokeWidth: 1, strokeDasharray: '4 4' }}
                        content={({ active, payload }) =>
                            active && payload?.length ? <RepMaxTooltipContent point={payload[0].payload as RepMaxPoint} /> : null
                        }
                    />
                    <Line
                        type="monotone"
                        dataKey="oneRepMax"
                        stroke={ACCENT}
                        strokeWidth={2}
                        dot={{ r: 3, fill: ACCENT }}
                        activeDot={{ r: 5 }}
                    />
                </LineChart>
            </ResponsiveContainer>
        )
    }

    const { points, bucket, metric } = props
    return (
        <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                <XAxis
                    dataKey="ts"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(ts: number) => format(ts, AXIS_TICK[bucket])}
                    interval="preserveStartEnd"
                    minTickGap={16}
                />
                <YAxis
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                    allowDecimals={metric === 'weight'}
                    tickFormatter={axisNumber}
                />
                <Tooltip
                    cursor={{ fill: '#333', opacity: 0.4 }}
                    content={({ active, payload }) =>
                        active && payload?.length ? (
                            <VolumeTooltipContent point={payload[0].payload as VolumePoint} bucket={bucket} metric={metric} />
                        ) : null
                    }
                />
                <Bar dataKey="value" fill={ACCENT} radius={[3, 3, 0, 0]} maxBarSize={32} />
            </BarChart>
        </ResponsiveContainer>
    )
}

'use client'

import { useMemo } from 'react'
import { format } from 'date-fns'
import { Bar, Cell, ComposedChart, CartesianGrid, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { compositionAxisDomain, pctChangeDomain, type CompositionPoint } from '@/utils/goals/body-composition'

const GOOD = '#22c55e'
const BAD = '#ef4444'

interface BodyCompositionChartProps {
    title: string
    color: string
    points: CompositionPoint[]
    /** Muscle mass going up is good; body fat going up is not. Colours the % change bars. */
    increaseIsGood: boolean
}

/** A body composition reading over time (kg, line) with its change from the previous reading (%, bars). */
export function BodyCompositionChart({ title, color, points, increaseIsGood }: BodyCompositionChartProps) {
    const domain = useMemo(() => compositionAxisDomain(points), [points])
    const ticks = useMemo(
        () => Array.from({ length: domain[1] - domain[0] + 1 }, (_, i) => domain[0] + i),
        [domain],
    )
    const dateTicks = useMemo(() => {
        const step = Math.max(1, Math.ceil(points.length / 5))
        return points.filter((_, i) => i % step === 0).map((p) => p.ts)
    }, [points])

    if (points.length === 0) return null

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">{title}</CardTitle>
            </CardHeader>
            <CardContent className="h-72 px-2">
                <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={points} margin={{ top: 5, right: 10, left: 5, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                        <XAxis
                            dataKey="ts"
                            scale="time"
                            type="number"
                            domain={[points[0].ts, points[points.length - 1].ts]}
                            padding={{ left: 20, right: 20 }}
                            fontSize={12}
                            tickLine={false}
                            axisLine={false}
                            tickFormatter={(ts: number) => format(new Date(ts), 'MMM d, yyyy')}
                            ticks={dateTicks}
                        />
                        <YAxis
                            yAxisId="left"
                            fontSize={11}
                            tickLine={false}
                            axisLine={false}
                            unit=" kg"
                            domain={domain}
                            ticks={ticks}
                        />
                        <YAxis
                            yAxisId="right"
                            fontSize={11}
                            tickLine={false}
                            axisLine={false}
                            unit="%"
                            orientation="right"
                            width={48}
                            domain={pctChangeDomain(points)}
                        />
                        <ReferenceLine yAxisId="right" y={0} stroke="#555" strokeDasharray="3 3" />
                        <Tooltip
                            contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                            itemStyle={{ color: 'hsl(var(--foreground))' }}
                            labelStyle={{ color: 'hsl(var(--foreground))', marginBottom: '4px', fontWeight: 'bold' }}
                            labelFormatter={(ts) => format(new Date(Number(ts)), 'MMM d, yyyy')}
                            formatter={(value: number | undefined, name?: string) => {
                                if (name === 'value') return [value != null ? `${value} kg` : '—', title]
                                if (name === 'pctChange') return [value != null ? `${value}%` : '—', '% Change']
                                return [value, name]
                            }}
                        />
                        <Legend
                            content={() => (
                                <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', fontSize: '12px', marginTop: '4px' }}>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <svg width="12" height="12"><circle cx="6" cy="6" r="5" fill={color} /></svg>
                                        {title} (kg)
                                    </span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <svg width="12" height="4"><rect width="12" height="4" rx="1" fill={GOOD} /></svg>
                                        % Change
                                    </span>
                                </div>
                            )}
                        />
                        <Line
                            yAxisId="left"
                            type="monotone"
                            dataKey="value"
                            name="value"
                            stroke={color}
                            strokeWidth={2}
                            dot={{ r: 3, fill: color }}
                            activeDot={{ r: 5 }}
                            connectNulls
                        />
                        <Bar yAxisId="right" dataKey="pctChange" name="pctChange" barSize={12} radius={[2, 2, 0, 0]} opacity={0.7}>
                            {points.map((point, index) => {
                                const improved = point.pctChange != null && (increaseIsGood ? point.pctChange >= 0 : point.pctChange <= 0)
                                return <Cell key={`${title}-cell-${index}`} fill={improved ? GOOD : BAD} />
                            })}
                        </Bar>
                    </ComposedChart>
                </ResponsiveContainer>
            </CardContent>
        </Card>
    )
}

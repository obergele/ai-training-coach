'use client'

import { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { parseISO, subDays, isAfter, startOfDay, format, eachDayOfInterval, isSameDay } from 'date-fns'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, LineChart, Line, Legend, CartesianGrid, ComposedChart, Cell, ReferenceLine } from 'recharts'

type Session = {
    id: string
    date: string
    duration_minutes: number
    load: number
    activity_type: { name: string }
}

type WeightLog = {
    date: string
    muscle_mass_kg: number | null
    body_fat_mass_kg: number | null
}

type WeeklyStats = {
    total: number
    both: number
    either: number
    neither: number
    sick: number
}

export function StatsDashboard({ sessions, weeklyStats, weightLogs }: { sessions: Session[], weeklyStats: WeeklyStats, weightLogs: WeightLog[] }) {
    const now = startOfDay(new Date())
    const sevenDaysAgo = subDays(now, 7)
    const thirtyDaysAgo = subDays(now, 30)

    const { weeklyDuration, weeklyLoad, monthlyDuration, monthlyLoad } = useMemo(() => {
        let wDur = 0, wLoad = 0, mDur = 0, mLoad = 0
        sessions.forEach(s => {
            const d = parseISO(s.date)
            if (isAfter(d, thirtyDaysAgo) || isSameDay(d, thirtyDaysAgo)) {
                mDur += (s.duration_minutes || 0)
                mLoad += (s.load || 0)
                if (isAfter(d, sevenDaysAgo) || isSameDay(d, sevenDaysAgo)) {
                    wDur += (s.duration_minutes || 0)
                    wLoad += (s.load || 0)
                }
            }
        })
        return { weeklyDuration: wDur, weeklyLoad: wLoad, monthlyDuration: mDur, monthlyLoad: mLoad }
    }, [sessions, now, sevenDaysAgo, thirtyDaysAgo])

    const activityBreakdown = useMemo(() => {
        const stats: Record<string, { duration: number, count: number }> = {}
        sessions.forEach(s => {
            const name = s.activity_type?.name || 'Unknown'

            if (!stats[name]) {
                stats[name] = { duration: 0, count: 0 }
            }
            stats[name].duration += (s.duration_minutes || 0)
            stats[name].count += 1
        })

        const durationData = Object.entries(stats)
            .filter(([name]) => name.toLowerCase() !== 'sick')
            .map(([name, data]) => ({ name, value: Math.round(data.duration / 60 * 10) / 10 })) // Convert to hours for better display
            .sort((a, b) => b.value - a.value)

        const countData = Object.entries(stats)
            .map(([name, data]) => ({ name, value: data.count }))
            .sort((a, b) => b.value - a.value)

        return { durationData, countData }
    }, [sessions])

    const rollingLoadData = useMemo(() => {
        // Generate last 30 days
        const days = eachDayOfInterval({ start: thirtyDaysAgo, end: now })
        return days.map(day => {
            // For each day, calculate 7-day load and 28-day load ending on this day
            const start7 = subDays(day, 6) // inclusive
            const start28 = subDays(day, 27) // inclusive

            let load7 = 0
            let load28 = 0
            sessions.forEach(s => {
                const d = parseISO(s.date)
                if ((isAfter(d, start28) || isSameDay(d, start28)) && (d <= day || isSameDay(d, day))) {
                    load28 += (s.load || 0)
                    if (isAfter(d, start7) || isSameDay(d, start7)) {
                        load7 += (s.load || 0)
                    }
                }
            })

            return {
                dateStr: format(day, 'MMM d, yyyy'),
                '7D Load': load7,
                '28D Load': load28,
            }
        })
    }, [sessions, now, thirtyDaysAgo])

    const muscleMassChartData = useMemo(() => {
        const filtered = weightLogs
            .filter(w => w.muscle_mass_kg !== null)
            .map(w => ({
                ts: parseISO(w.date).getTime(),
                dateStr: format(parseISO(w.date), 'MMM d, yyyy'),
                value: w.muscle_mass_kg as number,
            }))
        // Calculate percentage change from previous measurement
        return filtered.map((d, i) => {
            let pctChange: number | undefined = undefined
            if (i > 0) {
                const prev = filtered[i - 1].value
                if (prev !== 0) {
                    pctChange = Math.round(((d.value - prev) / prev) * 1000) / 10
                }
            }
            return { ...d, pctChange }
        })
    }, [weightLogs])

    const bodyFatChartData = useMemo(() => {
        const filtered = weightLogs
            .filter(w => w.body_fat_mass_kg !== null)
            .map(w => ({
                ts: parseISO(w.date).getTime(),
                dateStr: format(parseISO(w.date), 'MMM d, yyyy'),
                value: w.body_fat_mass_kg as number,
            }))
        return filtered.map((d, i) => {
            let pctChange: number | undefined = undefined
            if (i > 0) {
                const prev = filtered[i - 1].value
                if (prev !== 0) {
                    pctChange = Math.round(((d.value - prev) / prev) * 1000) / 10
                }
            }
            return { ...d, pctChange }
        })
    }, [weightLogs])

    // Helper to build axis domain with 0.5 kg padding
    const buildAxisDomain = (data: { value: number }[]): [number, number] => {
        if (data.length === 0) return [0, 10]
        const vals = data.map(d => d.value)
        const min = Math.min(...vals)
        const max = Math.max(...vals)
        const span = Math.max(max - min, 2)
        const mid = (min + max) / 2
        const half = span / 2 + 0.5
        return [Math.floor(mid - half), Math.ceil(mid + half)]
    }

    const buildTicks = (domain: [number, number]) =>
        Array.from({ length: domain[1] - domain[0] + 1 }, (_, i) => domain[0] + i)

    const muscleDomain = useMemo(() => buildAxisDomain(muscleMassChartData), [muscleMassChartData])
    const bodyFatDomain = useMemo(() => buildAxisDomain(bodyFatChartData), [bodyFatChartData])
    const muscleTicks = useMemo(() => buildTicks(muscleDomain), [muscleDomain])
    const bodyFatTicks = useMemo(() => buildTicks(bodyFatDomain), [bodyFatDomain])

    // Percentage change axis domain – symmetric around 0
    const pctDomain = (data: { pctChange?: number }[]): [number, number] => {
        const vals = data.map(d => d.pctChange).filter((v): v is number => v !== undefined)
        if (vals.length === 0) return [-1, 1]
        const absMax = Math.max(Math.ceil(Math.max(...vals.map(Math.abs))), 1)
        return [-absMax, absMax]
    }

    const COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#9333ea', '#0891b2', '#475569']

    // Calculate dynamic ticks for Duration (Hours) to be multiples of 60
    const maxHours = Math.max(...activityBreakdown.durationData.map(d => d.value), 0)
    const hourTicks = []
    for (let i = 0; i <= maxHours + 60; i += 60) {
        hourTicks.push(i)
    }

    // Calculate dynamic ticks for Sessions to be scaled multiples of 10
    const maxSessions = Math.max(...activityBreakdown.countData.map(d => d.value), 0)
    let sessionStep = 10
    if (maxSessions > 100) sessionStep = 20
    if (maxSessions > 250) sessionStep = 50
    if (maxSessions > 500) sessionStep = 100
    if (maxSessions > 1000) sessionStep = 200

    const sessionTicks = []
    for (let i = 0; i <= maxSessions + sessionStep; i += sessionStep) {
        sessionTicks.push(i)
    }

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4">
                <Card>
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">Last 7 Days</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">{Math.round(weeklyDuration / 60 * 10) / 10}h</div>
                        <p className="text-xs text-muted-foreground">{weeklyLoad} Load</p>
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">Last 30 Days</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">{Math.round(monthlyDuration / 60 * 10) / 10}h</div>
                        <p className="text-xs text-muted-foreground">{monthlyLoad} Load</p>
                    </CardContent>
                </Card>
            </div>

            {weeklyStats && weeklyStats.total > 0 && (
                <Card>
                    <CardHeader className="pb-2">
                        <CardTitle className="text-base text-muted-foreground">Year-to-Date Weekly Goals</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-2">
                            <div className="flex justify-between items-end border-b pb-2">
                                <div>
                                    <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider mb-1">Both Met</p>
                                    <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-500">{weeklyStats.both}</span>
                                    <span className="text-sm font-medium text-emerald-600/70 ml-1">wks</span>
                                </div>
                                <span className="font-semibold text-emerald-600 dark:text-emerald-500">{Math.round((weeklyStats.both / weeklyStats.total) * 100)}%</span>
                            </div>

                            <div className="flex justify-between items-end border-b pb-2">
                                <div>
                                    <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider mb-1">Either Met</p>
                                    <span className="text-2xl font-bold text-amber-500">{weeklyStats.either}</span>
                                    <span className="text-sm font-medium text-amber-500/70 ml-1">wks</span>
                                </div>
                                <span className="font-semibold text-amber-500">{Math.round((weeklyStats.either / weeklyStats.total) * 100)}%</span>
                            </div>

                            <div className="flex justify-between items-end border-b pb-2">
                                <div>
                                    <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider mb-1">Neither Met</p>
                                    <span className="text-2xl font-bold text-red-500">{weeklyStats.neither}</span>
                                    <span className="text-sm font-medium text-red-500/70 ml-1">wks</span>
                                </div>
                                <span className="font-semibold text-red-500">{Math.round((weeklyStats.neither / weeklyStats.total) * 100)}%</span>
                            </div>

                            <div className="flex justify-between items-end border-b pb-2">
                                <div>
                                    <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider mb-1">Had Sick Day</p>
                                    <span className="text-2xl font-bold text-blue-500">{weeklyStats.sick}</span>
                                    <span className="text-sm font-medium text-blue-500/70 ml-1">wks</span>
                                </div>
                                <span className="font-semibold text-blue-500">{Math.round((weeklyStats.sick / weeklyStats.total) * 100)}%</span>
                            </div>
                        </div>
                        <div className="mt-4 text-xs text-muted-foreground">
                            Based on {weeklyStats.total} total weeks with recorded goals this year.
                        </div>
                    </CardContent>
                </Card>
            )}

            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Rolling Load</CardTitle>
                </CardHeader>
                <CardContent className="h-64 px-2">
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={rollingLoadData} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                            <XAxis dataKey="dateStr" fontSize={12} tickLine={false} axisLine={false} tickFormatter={(val, i) => i % 7 === 0 ? val : ''} />
                            <YAxis fontSize={12} tickLine={false} axisLine={false} />
                            <Tooltip labelStyle={{ color: '#000' }} />
                            <Legend wrapperStyle={{ fontSize: '12px' }} />
                            <Line type="monotone" dataKey="7D Load" stroke="#2563eb" strokeWidth={2} dot={false} />
                            <Line type="monotone" dataKey="28D Load" stroke="#16a34a" strokeWidth={2} dot={false} />
                        </LineChart>
                    </ResponsiveContainer>
                </CardContent>
            </Card>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Activity Breakdown (Hours)</CardTitle>
                    </CardHeader>
                    <CardContent className="h-64 px-2">
                        {activityBreakdown.durationData.length > 0 ? (
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={activityBreakdown.durationData} margin={{ top: 5, right: 20, left: 10, bottom: 0 }} layout="vertical">
                                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#333" />
                                    <XAxis type="number" fontSize={12} tickLine={false} axisLine={false} ticks={hourTicks} />
                                    <YAxis type="category" dataKey="name" fontSize={12} tickLine={false} axisLine={false} width={80} />
                                    <Tooltip
                                        cursor={{ fill: '#333' }}
                                        contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                                        itemStyle={{ color: 'hsl(var(--foreground))' }}
                                        labelStyle={{ color: 'hsl(var(--foreground))', marginBottom: '4px', fontWeight: 'bold' }}
                                    />
                                    <Bar dataKey="value" fill="#2563eb" radius={[0, 4, 4, 0]} name="Hours" />
                                </BarChart>
                            </ResponsiveContainer>
                        ) : (
                            <div className="h-full flex items-center justify-center text-muted-foreground">No data yet</div>
                        )}
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Activity Breakdown (Sessions)</CardTitle>
                    </CardHeader>
                    <CardContent className="h-64 px-2">
                        {activityBreakdown.countData.length > 0 ? (
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={activityBreakdown.countData} margin={{ top: 5, right: 20, left: 10, bottom: 0 }} layout="vertical">
                                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#333" />
                                    <XAxis type="number" fontSize={12} tickLine={false} axisLine={false} ticks={sessionTicks} />
                                    <YAxis type="category" dataKey="name" fontSize={12} tickLine={false} axisLine={false} width={80} />
                                    <Tooltip
                                        cursor={{ fill: '#333' }}
                                        contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                                        itemStyle={{ color: 'hsl(var(--foreground))' }}
                                        labelStyle={{ color: 'hsl(var(--foreground))', marginBottom: '4px', fontWeight: 'bold' }}
                                    />
                                    <Bar dataKey="value" fill="#16a34a" radius={[0, 4, 4, 0]} name="Sessions" />
                                </BarChart>
                            </ResponsiveContainer>
                        ) : (
                            <div className="h-full flex items-center justify-center text-muted-foreground">No data yet</div>
                        )}
                    </CardContent>
                </Card>
            </div>

            {muscleMassChartData.length > 0 && (
                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Muscle Mass</CardTitle>
                    </CardHeader>
                    <CardContent className="h-72 px-2">
                        <ResponsiveContainer width="100%" height="100%">
                            <ComposedChart data={muscleMassChartData} margin={{ top: 5, right: 10, left: 5, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                                <XAxis
                                    dataKey="ts"
                                    scale="time"
                                    type="number"
                                    domain={[
                                        muscleMassChartData[0]?.ts ?? 'dataMin',
                                        muscleMassChartData[muscleMassChartData.length - 1]?.ts ?? 'dataMax',
                                    ]}
                                    padding={{ left: 20, right: 20 }}
                                    fontSize={12}
                                    tickLine={false}
                                    axisLine={false}
                                    tickFormatter={(ts: number) => format(new Date(ts), 'MMM d, yyyy')}
                                    ticks={(() => {
                                        if (muscleMassChartData.length === 0) return []
                                        const step = Math.max(1, Math.ceil(muscleMassChartData.length / 5))
                                        return muscleMassChartData
                                            .filter((_, i) => i % step === 0)
                                            .map(d => d.ts)
                                    })()}
                                />
                                <YAxis
                                    yAxisId="left"
                                    fontSize={11}
                                    tickLine={false}
                                    axisLine={false}
                                    unit=" kg"
                                    domain={muscleDomain}
                                    ticks={muscleTicks}
                                />
                                <YAxis
                                    yAxisId="right"
                                    fontSize={11}
                                    tickLine={false}
                                    axisLine={false}
                                    unit="%"
                                    orientation="right"
                                    width={48}
                                    domain={pctDomain(muscleMassChartData)}
                                />
                                <ReferenceLine yAxisId="right" y={0} stroke="#555" strokeDasharray="3 3" />
                                <Tooltip
                                    contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                                    itemStyle={{ color: 'hsl(var(--foreground))' }}
                                    labelStyle={{ color: 'hsl(var(--foreground))', marginBottom: '4px', fontWeight: 'bold' }}
                                    labelFormatter={(ts) => format(new Date(Number(ts)), 'MMM d, yyyy')}
                                    formatter={(value: number | undefined, name?: string) => {
                                        if (name === 'value') return [value != null ? `${value} kg` : '—', 'Muscle Mass']
                                        if (name === 'pctChange') return [value != null ? `${value}%` : '—', '% Change']
                                        return [value, name]
                                    }}
                                />
                                <Legend
                                    content={() => (
                                        <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', fontSize: '12px', marginTop: '4px' }}>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#2563eb" /></svg>
                                                Muscle Mass (kg)
                                            </span>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <svg width="12" height="4"><rect width="12" height="4" rx="1" fill="#22c55e" /></svg>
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
                                    stroke="#2563eb"
                                    strokeWidth={2}
                                    dot={{ r: 3, fill: '#2563eb' }}
                                    activeDot={{ r: 5 }}
                                    connectNulls
                                />
                                <Bar yAxisId="right" dataKey="pctChange" name="pctChange" barSize={12} radius={[2, 2, 0, 0]} opacity={0.7}>
                                    {muscleMassChartData.map((entry, index) => (
                                        <Cell
                                            key={`mm-cell-${index}`}
                                            fill={entry.pctChange != null && entry.pctChange >= 0 ? '#22c55e' : '#ef4444'}
                                        />
                                    ))}
                                </Bar>
                            </ComposedChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>
            )}

            {bodyFatChartData.length > 0 && (
                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Body Fat</CardTitle>
                    </CardHeader>
                    <CardContent className="h-72 px-2">
                        <ResponsiveContainer width="100%" height="100%">
                            <ComposedChart data={bodyFatChartData} margin={{ top: 5, right: 10, left: 5, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                                <XAxis
                                    dataKey="ts"
                                    scale="time"
                                    type="number"
                                    domain={[
                                        bodyFatChartData[0]?.ts ?? 'dataMin',
                                        bodyFatChartData[bodyFatChartData.length - 1]?.ts ?? 'dataMax',
                                    ]}
                                    padding={{ left: 20, right: 20 }}
                                    fontSize={12}
                                    tickLine={false}
                                    axisLine={false}
                                    tickFormatter={(ts: number) => format(new Date(ts), 'MMM d, yyyy')}
                                    ticks={(() => {
                                        if (bodyFatChartData.length === 0) return []
                                        const step = Math.max(1, Math.ceil(bodyFatChartData.length / 5))
                                        return bodyFatChartData
                                            .filter((_, i) => i % step === 0)
                                            .map(d => d.ts)
                                    })()}
                                />
                                <YAxis
                                    yAxisId="left"
                                    fontSize={11}
                                    tickLine={false}
                                    axisLine={false}
                                    unit=" kg"
                                    domain={bodyFatDomain}
                                    ticks={bodyFatTicks}
                                />
                                <YAxis
                                    yAxisId="right"
                                    fontSize={11}
                                    tickLine={false}
                                    axisLine={false}
                                    unit="%"
                                    orientation="right"
                                    width={48}
                                    domain={pctDomain(bodyFatChartData)}
                                />
                                <ReferenceLine yAxisId="right" y={0} stroke="#555" strokeDasharray="3 3" />
                                <Tooltip
                                    contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                                    itemStyle={{ color: 'hsl(var(--foreground))' }}
                                    labelStyle={{ color: 'hsl(var(--foreground))', marginBottom: '4px', fontWeight: 'bold' }}
                                    labelFormatter={(ts) => format(new Date(Number(ts)), 'MMM d, yyyy')}
                                    formatter={(value: number | undefined, name?: string) => {
                                        if (name === 'value') return [value != null ? `${value} kg` : '—', 'Body Fat']
                                        if (name === 'pctChange') return [value != null ? `${value}%` : '—', '% Change']
                                        return [value, name]
                                    }}
                                />
                                <Legend
                                    content={() => (
                                        <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', fontSize: '12px', marginTop: '4px' }}>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#f97316" /></svg>
                                                Body Fat (kg)
                                            </span>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <svg width="12" height="4"><rect width="12" height="4" rx="1" fill="#22c55e" /></svg>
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
                                    stroke="#f97316"
                                    strokeWidth={2}
                                    dot={{ r: 3, fill: '#f97316' }}
                                    activeDot={{ r: 5 }}
                                    connectNulls
                                />
                                <Bar yAxisId="right" dataKey="pctChange" name="pctChange" barSize={12} radius={[2, 2, 0, 0]} opacity={0.7}>
                                    {bodyFatChartData.map((entry, index) => (
                                        <Cell
                                            key={`bf-cell-${index}`}
                                            fill={entry.pctChange != null && entry.pctChange <= 0 ? '#22c55e' : '#ef4444'}
                                        />
                                    ))}
                                </Bar>
                            </ComposedChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>
            )}
        </div>
    )
}

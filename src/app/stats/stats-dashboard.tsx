'use client'

import { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { parseISO, subDays, isAfter, startOfDay, format, eachDayOfInterval, isSameDay } from 'date-fns'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, LineChart, Line, Legend, CartesianGrid } from 'recharts'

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

    const bodyCompositionData = useMemo(() => {
        return weightLogs
            .filter(w => w.muscle_mass_kg !== null || w.body_fat_mass_kg !== null)
            .map(w => ({
                ts: parseISO(w.date).getTime(),
                dateStr: format(parseISO(w.date), 'MMM d, yyyy'),
                'Muscle Mass': w.muscle_mass_kg !== null ? w.muscle_mass_kg : undefined,
                'Body Fat': w.body_fat_mass_kg !== null ? w.body_fat_mass_kg : undefined,
            }))
    }, [weightLogs])

    // Build equal-span domains for both axes so visual scale is comparable,
    // and generate 1 kg integer tick arrays for grid lines.
    const bodyCompositionAxes = useMemo(() => {
        const mmVals = bodyCompositionData.map(d => d['Muscle Mass']).filter((v): v is number => v !== undefined)
        const bfVals = bodyCompositionData.map(d => d['Body Fat']).filter((v): v is number => v !== undefined)
        if (mmVals.length === 0 && bfVals.length === 0) {
            return { muscleDomain: ['auto', 'auto'] as const, fatDomain: ['auto', 'auto'] as const, muscleTicks: [], fatTicks: [] }
        }
        // Tight raw ranges
        const mmMin = mmVals.length ? Math.min(...mmVals) : 0
        const mmMax = mmVals.length ? Math.max(...mmVals) : 0
        const bfMin = bfVals.length ? Math.min(...bfVals) : 0
        const bfMax = bfVals.length ? Math.max(...bfVals) : 0
        // Use the larger raw span, then expand both to that span
        const mmSpan = mmMax - mmMin
        const bfSpan = bfMax - bfMin
        const sharedSpan = Math.max(mmSpan, bfSpan, 2) // at least 2 kg visible
        // Centre each domain on their midpoint
        const mmMid = (mmMin + mmMax) / 2
        const bfMid = (bfMin + bfMax) / 2
        const half = sharedSpan / 2 + 0.5 // +0.5 padding on each side
        const mmDomMin = Math.floor(mmMid - half)
        const mmDomMax = Math.ceil(mmMid + half)
        const bfDomMin = Math.floor(bfMid - half)
        const bfDomMax = Math.ceil(bfMid + half)
        // 1 kg integer ticks
        const range = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
        return {
            muscleDomain: [mmDomMin, mmDomMax] as [number, number],
            fatDomain: [bfDomMin, bfDomMax] as [number, number],
            muscleTicks: range(mmDomMin, mmDomMax),
            fatTicks: range(bfDomMin, bfDomMax),
        }
    }, [bodyCompositionData])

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

            {bodyCompositionData.length > 0 && (
                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Body Composition</CardTitle>
                    </CardHeader>
                    <CardContent className="h-64 px-2">
                        <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={bodyCompositionData} margin={{ top: 5, right: 5, left: 5, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                                <XAxis
                                    dataKey="ts"
                                    scale="time"
                                    type="number"
                                    domain={[
                                        bodyCompositionData[0]?.ts ?? 'dataMin',
                                        bodyCompositionData[bodyCompositionData.length - 1]?.ts ?? 'dataMax',
                                    ]}
                                    padding={{ left: 0, right: 0 }}
                                    fontSize={12}
                                    tickLine={false}
                                    axisLine={false}
                                    tickFormatter={(ts: number) => format(new Date(ts), 'MMM d, yyyy')}
                                    ticks={(() => {
                                        if (bodyCompositionData.length === 0) return []
                                        // Pick ~5 evenly spaced ticks snapped to actual data points
                                        const step = Math.max(1, Math.ceil(bodyCompositionData.length / 5))
                                        return bodyCompositionData
                                            .filter((_, i) => i % step === 0)
                                            .map(d => d.ts)
                                    })()}
                                />
                                <YAxis yAxisId="left" fontSize={11} tickLine={false} axisLine={false} unit=" kg"
                                    domain={bodyCompositionAxes.muscleDomain}
                                    ticks={bodyCompositionAxes.muscleTicks}
                                />
                                <YAxis yAxisId="right" fontSize={11} tickLine={false} axisLine={false} unit=" kg"
                                    domain={bodyCompositionAxes.fatDomain}
                                    ticks={bodyCompositionAxes.fatTicks}
                                    orientation="right"
                                    width={52}
                                />
                                <Tooltip
                                    contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                                    itemStyle={{ color: 'hsl(var(--foreground))' }}
                                    labelStyle={{ color: 'hsl(var(--foreground))', marginBottom: '4px', fontWeight: 'bold' }}
                                    labelFormatter={(ts) => format(new Date(Number(ts)), 'MMM d, yyyy')}
                                    formatter={(value, name) => [value != null ? `${value} kg` : '—', name ?? '']}
                                    itemSorter={(item) => item.dataKey === 'Muscle Mass' ? 0 : 1}
                                />
                                <Legend
                                    content={() => (
                                        <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', fontSize: '12px', marginTop: '4px' }}>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#2563eb" /></svg>
                                                Muscle Mass
                                            </span>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <svg width="12" height="12"><circle cx="6" cy="6" r="5" fill="#f97316" /></svg>
                                                Body Fat
                                            </span>
                                        </div>
                                    )}
                                />
                                <Line
                                    yAxisId="left"
                                    type="monotone"
                                    dataKey="Muscle Mass"
                                    stroke="#2563eb"
                                    strokeWidth={2}
                                    dot={{ r: 3, fill: '#2563eb' }}
                                    activeDot={{ r: 5 }}
                                    connectNulls
                                />
                                <Line
                                    yAxisId="right"
                                    type="monotone"
                                    dataKey="Body Fat"
                                    stroke="#f97316"
                                    strokeWidth={2}
                                    dot={{ r: 3, fill: '#f97316' }}
                                    activeDot={{ r: 5 }}
                                    connectNulls
                                />
                            </LineChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>
            )}
        </div>
    )
}

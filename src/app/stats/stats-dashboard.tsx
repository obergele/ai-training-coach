'use client'

import { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { parseISO, subDays, isAfter, startOfDay, format, eachDayOfInterval, isSameDay } from 'date-fns'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, PieChart, Pie, Cell, LineChart, Line, Legend } from 'recharts'

type Session = {
    id: string
    date: string
    duration_minutes: number
    load: number
    activity_type: { name: string }
}

export function StatsDashboard({ sessions }: { sessions: Session[] }) {
    const now = startOfDay(new Date())
    const sevenDaysAgo = subDays(now, 7)
    const thirtyDaysAgo = subDays(now, 30)

    const { weeklyDuration, weeklyLoad, monthlyDuration, monthlyLoad } = useMemo(() => {
        let wDur = 0, wLoad = 0, mDur = 0, mLoad = 0
        sessions.forEach(s => {
            const d = parseISO(s.date)
            if (isAfter(d, thirtyDaysAgo) || isSameDay(d, thirtyDaysAgo)) {
                mDur += s.duration_minutes
                mLoad += s.load
                if (isAfter(d, sevenDaysAgo) || isSameDay(d, sevenDaysAgo)) {
                    wDur += s.duration_minutes
                    wLoad += s.load
                }
            }
        })
        return { weeklyDuration: wDur, weeklyLoad: wLoad, monthlyDuration: mDur, monthlyLoad: mLoad }
    }, [sessions, now, sevenDaysAgo, thirtyDaysAgo])

    const activityBreakdown = useMemo(() => {
        const counts: Record<string, number> = {}
        sessions.forEach(s => {
            const name = s.activity_type?.name || 'Unknown'
            counts[name] = (counts[name] || 0) + s.duration_minutes
        })
        return Object.entries(counts).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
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
                    load28 += s.load
                    if (isAfter(d, start7) || isSameDay(d, start7)) {
                        load7 += s.load
                    }
                }
            })

            return {
                dateStr: format(day, 'MMM d'),
                '7D Load': load7,
                '28D Load': load28,
            }
        })
    }, [sessions, now, thirtyDaysAgo])

    const COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#9333ea', '#0891b2', '#475569']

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

            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Rolling Load</CardTitle>
                </CardHeader>
                <CardContent className="h-64 px-2">
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={rollingLoadData} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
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

            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Activity Breakdown (Duration)</CardTitle>
                </CardHeader>
                <CardContent className="h-64">
                    {activityBreakdown.length > 0 ? (
                        <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                                <Pie data={activityBreakdown} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={60} outerRadius={80} paddingAngle={2}>
                                    {activityBreakdown.map((entry, index) => (
                                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                    ))}
                                </Pie>
                                <Tooltip />
                                <Legend wrapperStyle={{ fontSize: '12px' }} />
                            </PieChart>
                        </ResponsiveContainer>
                    ) : (
                        <div className="h-full flex items-center justify-center text-muted-foreground">No data yet</div>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}

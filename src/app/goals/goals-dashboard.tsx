'use client'

import { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { parseISO, getDayOfYear, isLeapYear, format } from 'date-fns'
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts'
import { Progress } from "@/components/ui/progress"

export function GoalsDashboard({ sessions, currentGoal, currentWeekDuration, currentWeekLoad, weightLogs }: any) {

    const cumulativeData = useMemo(() => {
        // Determine the current calendar year and the 3 preceding ones
        const currentYear = new Date().getFullYear()
        const yearsAllowed = [currentYear, currentYear - 1, currentYear - 2, currentYear - 3]

        // Initialize cumulative sums per day for each year
        // Array of 366 days (1 to 366). Index 0 is a dummy for 1-based indexing.
        const dailyMatrix: Record<string, number>[] = Array.from({ length: 367 }, () => ({}))

        // Populate daily duration increments
        sessions.forEach((s: any) => {
            const d = parseISO(s.date)
            const y = d.getFullYear()
            if (yearsAllowed.includes(y)) {
                const dayStr = y.toString()
                const doy = getDayOfYear(d)

                if (!dailyMatrix[doy][dayStr]) dailyMatrix[doy][dayStr] = 0
                // Convert duration directly to hours for the graph
                dailyMatrix[doy][dayStr] += (s.duration_minutes / 60)
            }
        })

        // Accumulate historically
        const runningTotals: Record<string, number> = {}
        yearsAllowed.forEach(y => runningTotals[y.toString()] = 0)

        const result = []
        const currentYearDOY = getDayOfYear(new Date())

        for (let i = 1; i <= 366; i++) {
            const dataPoint: Record<string, any> = { dayOfYear: i }

            yearsAllowed.forEach(y => {
                const yStr = y.toString()
                runningTotals[yStr] += (dailyMatrix[i][yStr] || 0)

                // For the current year, stop projecting a flat horizontal line into the future
                if (y === currentYear && i > currentYearDOY) {
                    // Do not add the value to dataPoint for future days
                } else {
                    // Only render days that actually exist in the given year (i.e. handle leap years logically)
                    if (i === 366 && !isLeapYear(new Date(y, 0, 1))) {
                        return
                    }
                    dataPoint[yStr] = Math.round(runningTotals[yStr] * 10) / 10
                }
            })

            result.push(dataPoint)
        }

        return result
    }, [sessions])

    // Process Weight data for the chart
    const weightChartData = useMemo(() => {
        if (!weightLogs || weightLogs.length === 0) return []

        return weightLogs.map((log: any) => ({
            dateStr: format(new Date(log.date), 'MMM d'),
            weight: Number(log.weight_kg),
            target: 95.0
        }))
    }, [weightLogs])

    // Calculate progress percentages safely
    const durationPct = Math.min(100, Math.round((currentWeekDuration / currentGoal?.duration_target_minutes) * 100)) || 0
    const loadPct = Math.min(100, Math.round((currentWeekLoad / currentGoal?.load_target) * 100)) || 0

    // Auto-compute YAxis dynamic scale for the Cumulative Chart
    let maxHours = 0
    cumulativeData.forEach(d => {
        Object.values(d).forEach(val => {
            if (typeof val === 'number' && val > maxHours && val !== d.dayOfYear) {
                maxHours = val
            }
        })
    })

    const hourTicks = []
    const step = maxHours > 500 ? 100 : 50
    for (let i = 0; i <= maxHours + step; i += step) hourTicks.push(i)

    const COLORS = ['#2563eb', '#64748b', '#94a3b8', '#cbd5e1'] // Current, -1, -2, -3 colors

    // Helper: Turn 420 mins into "7h 0m"
    const customTimeFormatter = (value: number) => {
        if (!value) return "0h 0m"
        const hours = Math.floor(value / 60)
        const mins = value % 60
        return `${hours}h ${mins}m`
    }

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Card>
                    <CardHeader className="pb-2">
                        <CardTitle className="text-base">Weekly Duration Goal</CardTitle>
                        <CardDescription>Target: {customTimeFormatter(currentGoal?.duration_target_minutes)}</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="flex justify-between mb-2 text-sm">
                            <span>{customTimeFormatter(currentWeekDuration)}</span>
                            <span className="font-medium text-muted-foreground">{durationPct}%</span>
                        </div>
                        <Progress value={durationPct} className="h-2" />
                    </CardContent>
                </Card>

                <Card>
                    <CardHeader className="pb-2">
                        <CardTitle className="text-base">Weekly Load Goal</CardTitle>
                        <CardDescription>Target: {currentGoal?.load_target}</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="flex justify-between mb-2 text-sm">
                            <span>{currentWeekLoad}</span>
                            <span className="font-medium text-muted-foreground">{loadPct}%</span>
                        </div>
                        <Progress value={loadPct} className="h-2" />
                    </CardContent>
                </Card>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Cumulative Duration (Hours)</CardTitle>
                    <CardDescription>Current Year vs Previous 3 Years</CardDescription>
                </CardHeader>
                <CardContent className="h-80 px-2">
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={cumulativeData} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                            <XAxis
                                dataKey="dayOfYear"
                                fontSize={12}
                                tickLine={false}
                                axisLine={false}
                                type="number"
                                domain={[1, 366]}
                                tickFormatter={(val) => {
                                    // roughly map day format to month labels for the X-axis
                                    const d = new Date(new Date().getFullYear(), 0, val)
                                    // Only show the label on the first day of the month
                                    if (d.getDate() === 1 || val === 1) return format(d, 'MMM')
                                    return ''
                                }}
                            />
                            <YAxis fontSize={12} tickLine={false} axisLine={false} ticks={hourTicks} />
                            <Tooltip
                                contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                                itemStyle={{ color: 'hsl(var(--foreground))' }}
                                labelFormatter={(val) => `Day ${val}`}
                            />
                            <Legend wrapperStyle={{ fontSize: '12px' }} />

                            <Line type="monotone" dataKey={new Date().getFullYear().toString()} name="This Year" stroke={COLORS[0]} strokeWidth={3} dot={false} />
                            <Line type="monotone" dataKey={(new Date().getFullYear() - 1).toString()} name="Last Year" stroke={COLORS[1]} strokeWidth={2} dot={false} strokeDasharray="5 5" />
                            <Line type="monotone" dataKey={(new Date().getFullYear() - 2).toString()} name={`${new Date().getFullYear() - 2}`} stroke={COLORS[2]} strokeWidth={1} dot={false} strokeDasharray="3 3" />
                            <Line type="monotone" dataKey={(new Date().getFullYear() - 3).toString()} name={`${new Date().getFullYear() - 3}`} stroke={COLORS[3]} strokeWidth={1} dot={false} strokeDasharray="3 3" />

                        </LineChart>
                    </ResponsiveContainer>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Weight Goal (95kg)</CardTitle>
                    <CardDescription>Trailing 6 Months Progression</CardDescription>
                </CardHeader>
                <CardContent className="h-80 px-2">
                    {weightChartData.length > 0 ? (
                        <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={weightChartData} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                                <XAxis
                                    dataKey="dateStr"
                                    fontSize={12}
                                    tickLine={false}
                                    axisLine={false}
                                />
                                <YAxis
                                    fontSize={12}
                                    tickLine={false}
                                    axisLine={false}
                                    domain={[90, 'auto']}
                                    tickFormatter={(val) => `${val}kg`}
                                />
                                <Tooltip
                                    contentStyle={{ backgroundColor: 'hsl(var(--popover))', borderColor: 'hsl(var(--border))', borderRadius: '8px' }}
                                    itemStyle={{ color: 'hsl(var(--foreground))' }}
                                    formatter={(value: any, name: any) => [
                                        `${value} kg`,
                                        name === 'weight' ? 'Recorded Weight' : 'Target Weight'
                                    ]}
                                />
                                <Legend wrapperStyle={{ fontSize: '12px' }} />

                                <Line
                                    type="monotone"
                                    dataKey="weight"
                                    name="Recorded Weight"
                                    stroke="#2563eb"
                                    strokeWidth={3}
                                    dot={{ r: 4, fill: '#2563eb' }}
                                    activeDot={{ r: 6 }}
                                />
                                <Line
                                    type="monotone"
                                    dataKey="target"
                                    name="Target Weight (95kg)"
                                    stroke="#ef4444"
                                    strokeWidth={2}
                                    strokeDasharray="5 5"
                                    dot={false}
                                />
                            </LineChart>
                        </ResponsiveContainer>
                    ) : (
                        <div className="flex h-full items-center justify-center text-muted-foreground">
                            No weight data logged in the last 6 months.
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}

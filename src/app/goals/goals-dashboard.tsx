'use client'

import { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { parseISO, getDayOfYear, isLeapYear, format, startOfMonth, addMonths } from 'date-fns'
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts'
import { Progress } from "@/components/ui/progress"

import { AlertCircle } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"

type GoalSession = { date: string; duration_minutes?: number | null }
type WeightLog = { date: string; weight_kg: number | string }
type WeeklyGoal = { duration_target_minutes: number; load_target: number }
type WeightPoint = { timestamp: number; target: number; weight?: number; projection?: number }

interface GoalsDashboardProps {
    sessions: GoalSession[]
    currentGoal: WeeklyGoal
    currentWeekDuration: number
    currentWeekLoad: number
    weightLogs: WeightLog[]
    hasSickDayThisWeek: boolean
}

export function GoalsDashboard({ sessions, currentGoal, currentWeekDuration, currentWeekLoad, weightLogs, hasSickDayThisWeek }: GoalsDashboardProps) {

    const cumulativeData = useMemo(() => {
        // Determine the current calendar year and the 3 preceding ones
        const currentYear = new Date().getFullYear()
        const yearsAllowed = [currentYear, currentYear - 1, currentYear - 2, currentYear - 3]

        // Initialize cumulative sums per day for each year
        // Array of 366 days (1 to 366). Index 0 is a dummy for 1-based indexing.
        const dailyMatrix: Record<string, number>[] = Array.from({ length: 367 }, () => ({}))

        // Populate daily duration increments
        sessions.forEach((s) => {
            const d = parseISO(s.date)
            const y = d.getFullYear()
            if (yearsAllowed.includes(y)) {
                const dayStr = y.toString()
                const doy = getDayOfYear(d)

                if (!dailyMatrix[doy][dayStr]) dailyMatrix[doy][dayStr] = 0
                // Convert duration directly to hours for the graph
                dailyMatrix[doy][dayStr] += ((s.duration_minutes || 0) / 60)
            }
        })

        // Accumulate historically
        const runningTotals: Record<string, number> = {}
        yearsAllowed.forEach(y => runningTotals[y.toString()] = 0)

        const result = []
        const currentYearDOY = getDayOfYear(new Date())

        for (let i = 1; i <= 366; i++) {
            const dataPoint: Record<string, number> = { dayOfYear: i }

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

        return weightLogs.map((log) => ({
            timestamp: new Date(log.date).getTime(),
            weight: Number(log.weight_kg),
            target: 95.0
        }))
    }, [weightLogs])

    const combinedChartData = useMemo(() => {
        if (weightChartData.length === 0) return []

        // clone the array to mutate
        const merged: WeightPoint[] = weightChartData.map((d) => ({ ...d }))

        if (merged.length < 2) return merged

        let maxWeightObj = merged[0]
        let latestObj = merged[0]

        for (const log of merged) {
            if (log.weight! > maxWeightObj.weight!) {
                maxWeightObj = log
            }
            if (log.timestamp > latestObj.timestamp) {
                latestObj = log
            }
        }

        // If the latest weight is strictly less than the highest (visible) weight
        // AND the latest weight happened after the highest weight
        // AND the latest weight isn't already below the target
        if (latestObj.weight! < maxWeightObj.weight! && latestObj.timestamp > maxWeightObj.timestamp && latestObj.weight! > 95.0) {
            const timeDiffDays = (latestObj.timestamp - maxWeightObj.timestamp) / (1000 * 60 * 60 * 24)
            const dailyLoss = (maxWeightObj.weight! - latestObj.weight!) / timeDiffDays

            // Project 6 months (approx 182.5 days) forward
            let projectedWeight = latestObj.weight! - (dailyLoss * 182.5)
            let projectedTimestamp = latestObj.timestamp + (182.5 * 24 * 60 * 60 * 1000)

            // Clamp the projection so it stops exactly when it reaches the 95.0kg target
            if (projectedWeight < 95.0) {
                // Calculate the exact number of days it takes to reach 95.0kg
                const weightToLose = latestObj.weight! - 95.0
                const daysToTarget = weightToLose / dailyLoss

                projectedWeight = 95.0
                projectedTimestamp = latestObj.timestamp + (daysToTarget * 24 * 60 * 60 * 1000)
            }

            // Add the projection anchors to the existing data points
            maxWeightObj.projection = maxWeightObj.weight!
            latestObj.projection = latestObj.weight!

            // Push the future data point where it hits the target (or 6 months max)
            merged.push({
                timestamp: projectedTimestamp,
                target: 95.0,
                projection: Number(projectedWeight.toFixed(1))
            })
        }

        return merged.sort((a, b) => a.timestamp - b.timestamp)
    }, [weightChartData])

    // Generate Month Ticks (1st of each month) for the continuous XAxis
    const monthTicks = useMemo(() => {
        if (combinedChartData.length === 0) return []
        const startTs = combinedChartData[0].timestamp
        const endTs = combinedChartData[combinedChartData.length - 1].timestamp

        const ticks = []
        let currentMonth = startOfMonth(new Date(startTs))

        while (currentMonth.getTime() <= endTs) {
            ticks.push(currentMonth.getTime())
            currentMonth = addMonths(currentMonth, 1)
        }

        // Ensure the array isn't absolutely massive or infinite if something bugs
        return ticks
    }, [combinedChartData])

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
            {hasSickDayThisWeek && (
                <Alert variant="default" className="bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300">
                    <AlertCircle className="h-4 w-4" color="currentColor" />
                    <AlertTitle>Sick Day Logged</AlertTitle>
                    <AlertDescription>
                        You have logged a sick day this week. It is not expected for you to meet your weekly duration and load goals. Rest and recover! 
                    </AlertDescription>
                </Alert>
            )}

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
                        {durationPct < 100 && (
                            <p className="text-xs text-muted-foreground mt-2 text-right">
                                {customTimeFormatter(currentGoal.duration_target_minutes - currentWeekDuration)} remaining
                            </p>
                        )}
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
                        {loadPct < 100 && (
                            <p className="text-xs text-muted-foreground mt-2 text-right">
                                {currentGoal.load_target - currentWeekLoad} remaining
                            </p>
                        )}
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
                    <CardTitle className="text-base">Weight Goal</CardTitle>
                    <CardDescription>Trailing 6 Months Progression</CardDescription>
                </CardHeader>
                <CardContent className="h-80 px-2">
                    {combinedChartData.length > 0 ? (
                        <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={combinedChartData} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#333" />
                                <XAxis
                                    dataKey="timestamp"
                                    type="number"
                                    scale="time"
                                    domain={['dataMin', 'dataMax']}
                                    fontSize={12}
                                    tickLine={false}
                                    axisLine={false}
                                    ticks={monthTicks}
                                    tickFormatter={(unixTime) => format(new Date(unixTime), 'MMM')}
                                />
                                <YAxis
                                    fontSize={12}
                                    tickLine={false}
                                    axisLine={false}
                                    domain={[90, 'auto']}
                                    tickFormatter={(val) => `${val}kg`}
                                />
                                <Tooltip
                                    cursor={{ stroke: 'hsl(var(--muted-foreground))', strokeWidth: 1, strokeDasharray: '4 4' }}
                                    content={({ active, payload, label }) => {
                                        if (active && payload && payload.length) {
                                            const weightData = payload.find(p => p.dataKey === 'weight')
                                            const projectionData = payload.find(p => p.dataKey === 'projection')

                                            // Don't show tooltip at all if there's no visible data we want to display
                                            if (!weightData && !projectionData) return null

                                            return (
                                                <div className="bg-popover border border-border rounded-lg shadow-sm p-3 text-sm text-foreground">
                                                    <p className="font-medium mb-1">{label ? format(new Date(label as number | string), 'MMM d, yyyy') : ''}</p>
                                                    {weightData && (
                                                        <p className="text-blue-600 dark:text-blue-500 font-medium font-mono">
                                                            Weight: {weightData.value} kg
                                                        </p>
                                                    )}
                                                    {projectionData && !weightData && (
                                                        <p className="text-emerald-600 dark:text-emerald-500 font-medium font-mono">
                                                            {Number(projectionData.value) === 95.0 ? 'Target' : 'Projected'}: {projectionData.value} kg
                                                        </p>
                                                    )}
                                                </div>
                                            )
                                        }
                                        return null
                                    }}
                                />
                                <Legend wrapperStyle={{ fontSize: '12px' }} />

                                <Line
                                    type="monotone"
                                    dataKey="weight"
                                    name="Recorded Weight"
                                    stroke="#2563eb"
                                    strokeWidth={3}
                                    dot={{ r: 2, fill: '#2563eb' }}
                                    activeDot={{ r: 4 }}
                                />
                                <Line
                                    type="monotone"
                                    dataKey="projection"
                                    name="projection"
                                    stroke="#10b981"
                                    strokeWidth={2}
                                    strokeDasharray="4 4"
                                    connectNulls={true}
                                    dot={false}
                                    activeDot={{ r: 4 }}
                                />
                                <Line
                                    type="monotone"
                                    dataKey="target"
                                    name="target"
                                    stroke="#ef4444"
                                    strokeWidth={2}
                                    strokeDasharray="5 5"
                                    dot={false}
                                    activeDot={false}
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

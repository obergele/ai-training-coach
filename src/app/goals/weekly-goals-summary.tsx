import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { WeeklyGoalsSummary as Summary } from '@/utils/goals/weekly-summary'

const BUCKETS = [
    { key: 'both', label: 'Both Met', color: 'text-emerald-600 dark:text-emerald-500', unitColor: 'text-emerald-600/70' },
    { key: 'either', label: 'Either Met', color: 'text-amber-500', unitColor: 'text-amber-500/70' },
    { key: 'neither', label: 'Neither Met', color: 'text-red-500', unitColor: 'text-red-500/70' },
    { key: 'sick', label: 'Had Sick Day', color: 'text-blue-500', unitColor: 'text-blue-500/70' },
] as const

/** Year-to-date count of goal weeks by outcome. Renders nothing before the first goal week. */
export function WeeklyGoalsSummary({ summary }: { summary: Summary }) {
    if (summary.total === 0) return null

    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-base text-muted-foreground">Year-to-Date Weekly Goals</CardTitle>
            </CardHeader>
            <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-2">
                    {BUCKETS.map(({ key, label, color, unitColor }) => (
                        <div key={key} className="flex justify-between items-end border-b pb-2">
                            <div>
                                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider mb-1">{label}</p>
                                <span className={`text-2xl font-bold ${color}`}>{summary[key]}</span>
                                <span className={`text-sm font-medium ml-1 ${unitColor}`}>wks</span>
                            </div>
                            <span className={`font-semibold ${color}`}>{Math.round((summary[key] / summary.total) * 100)}%</span>
                        </div>
                    ))}
                </div>
                <div className="mt-4 text-xs text-muted-foreground">
                    Based on {summary.total} total weeks with recorded goals this year.
                </div>
            </CardContent>
        </Card>
    )
}

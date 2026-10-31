import { getISOWeek, getISOWeekYear, parseISO } from 'date-fns'

export type WeeklyGoalTarget = {
    year: number
    week: number
    duration_target_minutes: number
    load_target: number
}

export type GoalSession = {
    date: string
    duration_minutes: number | null
    load: number | null
    activity_type_id: string | null
}

export type WeeklyGoalsSummary = {
    total: number
    both: number
    either: number
    neither: number
    sick: number
}

/**
 * Year-to-date outcome of the weekly goals: how many of `isoYear`'s goal weeks
 * met both the duration and load targets, one of them, or neither, and how many
 * had a sick day logged. Weeks are ISO weeks, as the goals are keyed.
 */
export function summariseWeeklyGoals(
    goals: WeeklyGoalTarget[],
    sessions: GoalSession[],
    isoYear: number,
    sickActivityId: string | undefined,
): WeeklyGoalsSummary {
    const weeks = new Map<number, { duration: number; load: number; hasSick: boolean }>()

    for (const s of sessions) {
        const d = parseISO(s.date)
        if (getISOWeekYear(d) !== isoYear) continue
        const week = getISOWeek(d)
        const entry = weeks.get(week) ?? { duration: 0, load: 0, hasSick: false }
        entry.duration += s.duration_minutes ?? 0
        entry.load += s.load ?? 0
        if (sickActivityId && s.activity_type_id === sickActivityId) entry.hasSick = true
        weeks.set(week, entry)
    }

    const summary: WeeklyGoalsSummary = { total: 0, both: 0, either: 0, neither: 0, sick: 0 }

    for (const g of goals) {
        if (g.year !== isoYear) continue
        const stats = weeks.get(g.week) ?? { duration: 0, load: 0, hasSick: false }
        const metDuration = stats.duration >= g.duration_target_minutes
        const metLoad = stats.load >= g.load_target

        summary.total++
        if (metDuration && metLoad) summary.both++
        else if (metDuration || metLoad) summary.either++
        else summary.neither++
        if (stats.hasSick) summary.sick++
    }

    return summary
}

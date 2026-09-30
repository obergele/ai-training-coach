import { addDays, format, getDay, parseISO } from 'date-fns'
import type { Commitment } from '@/utils/planner/profile'
import { FREEZE_MINUTES, PLAN_WINDOW_DAYS, type PlanRow, type PlannerClock } from './types'

/**
 * Calendar arithmetic for the coach. Everything here works on naive local
 * dates (yyyy-MM-dd) and times (HH:mm): the clock was converted from the
 * profile's timezone once, at the start of the run, and nothing downstream
 * needs to know which zone it was.
 */

export function windowDates(today: string): string[] {
    const start = parseISO(today)
    return Array.from({ length: PLAN_WINDOW_DAYS }, (_, offset) => format(addDays(start, offset), 'yyyy-MM-dd'))
}

export function hhmm(time: string): string {
    return time.slice(0, 5)
}

export function toMinutes(time: string): number {
    const [hours, minutes] = time.split(':').map(Number)
    return hours * 60 + minutes
}

export function fromMinutes(total: number): string {
    const hours = Math.floor(total / 60)
    const minutes = total % 60
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/** Half-open intervals: a session ending at 10:00 does not overlap one starting at 10:00. */
export function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
    return aStart < bEnd && bStart < aEnd
}

/**
 * A session the coach may no longer touch: today, and started or starting
 * within FREEZE_MINUTES. The validator refuses proposals inside that hour,
 * so a saved session there could never be re-proposed; freezing it is what
 * stops the diff from cancelling it (deviation D6).
 */
export function isFrozen(row: Pick<PlanRow, 'planned_date' | 'planned_time'>, clock: PlannerClock): boolean {
    if (row.planned_date !== clock.today || row.planned_time === null) return false
    return toMinutes(hhmm(row.planned_time)) < toMinutes(clock.localTime) + FREEZE_MINUTES
}

export type CommitmentSlot = {
    date: string
    activity_type_id: string
    start_time: string
    duration_minutes: number
    label: string
}

/** Each weekly commitment, placed on every date of the window whose weekday matches. */
export function commitmentSlots(commitments: Commitment[], today: string): CommitmentSlot[] {
    return windowDates(today).flatMap(date => {
        const weekday = getDay(parseISO(date))
        return commitments
            .filter(commitment => commitment.weekday === weekday)
            .map(commitment => ({
                date,
                activity_type_id: commitment.activity_type_id,
                start_time: commitment.start_time,
                duration_minutes: commitment.duration_minutes,
                label: commitment.label,
            }))
    })
}

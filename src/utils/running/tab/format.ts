import { format, parseISO } from 'date-fns'
import { addDays } from '@/utils/running/plan/season'
import type { Phase, RaceDistance } from '@/utils/running/plan/types'

/** The Running tab's words and numbers (running plan spec §9.2). Pure. */

export const PHASE_LABEL: Record<Phase, string> = {
    base: 'Base', build: 'Build', peak: 'Peak', taper: 'Taper', recovery: 'Recovery',
    maintenance_distance: 'Distance block', maintenance_pace: 'Pace block',
}

export const DISTANCE_LABEL: Record<RaceDistance, string> = { '5k': '5K', '10k': '10K', half: 'Half marathon' }

/** 6300 → '1:45:00'; 1340 → '22:20'. */
export function formatDuration(totalSeconds: number): string {
    const s = Math.round(totalSeconds)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = String(s % 60).padStart(2, '0')
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** 268 → '4:28/km'. */
export function formatPace(sPerKm: number): string {
    const s = Math.round(sPerKm)
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}/km`
}

/** [fast, slow]: one pace when they agree, else '5:30–6:12/km'. */
export function formatPaceRange([fast, slow]: readonly [number, number]): string {
    if (Math.round(fast) === Math.round(slow)) return formatPace(fast)
    return `${formatPace(fast).replace('/km', '')}–${formatPace(slow)}`
}

/** At most one decimal: 12 → '12 km', 12.5 → '12.5 km'. */
export function formatKm(km: number): string {
    const rounded = Math.round(km * 10) / 10
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} km`
}

/** '16–22 Nov', or across a month '30 Nov – 6 Dec'. */
export function weekLabel(weekStart: string): string {
    const start = parseISO(weekStart)
    const end = parseISO(addDays(weekStart, 6))
    return start.getMonth() === end.getMonth()
        ? `${format(start, 'd')}–${format(end, 'd MMM')}`
        : `${format(start, 'd MMM')} – ${format(end, 'd MMM')}`
}

/** 'Tue 24 Nov'. */
export function dayLabel(date: string): string {
    return format(parseISO(date), 'EEE d MMM')
}

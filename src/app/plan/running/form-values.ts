import { RACE_DISTANCE_M } from '@/utils/running/plan/constants'
import type { ManualResult, RaceDistance } from '@/utils/running/plan/types'

/**
 * The Running tab's raw field values and the payloads they make (Wave 2b
 * B13). Pure. Text the user typed that is not a number becomes NaN, never a
 * silent 0, so the shared schema refuses it with its own message.
 */

export type TimeFields = { h: string; m: string; s: string }
export type ResultChoice = RaceDistance | 'other'
export type ResultFields = { distance: ResultChoice; km: string; time: TimeFields; date: string | null }
export type HrFields = { max: string; rest: string; lthr: string }

export const EMPTY_TIME: TimeFields = { h: '', m: '', s: '' }
export const EMPTY_RESULT: ResultFields = { distance: '5k', km: '', time: EMPTY_TIME, date: null }

const DIGITS = /^\d+$/
const blank = (v: string) => v.trim() === ''

/** Seconds from the h / min / s boxes; an empty box is 0. */
export function toSeconds(t: TimeFields): number {
    const parts = [t.h, t.m, t.s].map(v => v.trim())
    if (parts.some(v => v !== '' && !DIGITS.test(v))) return Number.NaN
    const [h, m, s] = parts.map(v => (v === '' ? 0 : Number(v)))
    return h * 3600 + m * 60 + s
}

export function fromSeconds(total: number): TimeFields {
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    return { h: h > 0 ? String(h) : '', m: String(m), s: String(total % 60).padStart(2, '0') }
}

/** The result the fields describe; null when nothing was entered. */
export function toResult(f: ResultFields): ManualResult | null {
    const timeBlank = blank(f.time.h) && blank(f.time.m) && blank(f.time.s)
    if (timeBlank && f.date === null && (f.distance !== 'other' || blank(f.km))) return null
    const km = Number(f.km.trim().replace(',', '.'))
    const distance_m = f.distance !== 'other' ? RACE_DISTANCE_M[f.distance]
        : blank(f.km) || !Number.isFinite(km) ? Number.NaN
        : Math.round(km * 1000)
    return { distance_m, seconds: toSeconds(f.time), date: f.date ?? '' }
}

export function fromResult(r: ManualResult | null): ResultFields {
    if (!r) return EMPTY_RESULT
    const named = (Object.keys(RACE_DISTANCE_M) as RaceDistance[]).find(d => RACE_DISTANCE_M[d] === r.distance_m)
    return { distance: named ?? 'other', km: named ? '' : String(r.distance_m / 1000), time: fromSeconds(r.seconds), date: r.date }
}

/** An HR box: empty is null. */
export function toHr(v: string): number | null {
    const t = v.trim()
    if (t === '') return null
    return DIGITS.test(t) ? Number(t) : Number.NaN
}

export function fromHr(v: number | null): string {
    return v === null ? '' : String(v)
}

import { parseISO } from 'date-fns'

export type CompositionReading = { date: string; value: number | null }
export type CompositionPoint = { ts: number; value: number; pctChange?: number }

/**
 * One point per reading, in the order given, each after the first carrying its
 * percent change from the previous reading (one decimal).
 */
export function compositionSeries(readings: CompositionReading[]): CompositionPoint[] {
    const points = readings
        .filter((r): r is { date: string; value: number } => r.value !== null)
        .map((r) => ({ ts: parseISO(r.date).getTime(), value: Number(r.value) }))

    return points.map((p, i) => {
        if (i === 0) return p
        const prev = points[i - 1].value
        if (prev === 0) return p
        return { ...p, pctChange: Math.round(((p.value - prev) / prev) * 1000) / 10 }
    })
}

/** Whole-kilo value axis spanning at least 2 kg, padded by 0.5 kg each side. */
export function compositionAxisDomain(points: { value: number }[]): [number, number] {
    if (points.length === 0) return [0, 10]
    const vals = points.map((p) => p.value)
    const min = Math.min(...vals)
    const max = Math.max(...vals)
    const span = Math.max(max - min, 2)
    const mid = (min + max) / 2
    const half = span / 2 + 0.5
    return [Math.floor(mid - half), Math.ceil(mid + half)]
}

/** Percent-change axis, symmetric around zero, on whole percent. */
export function pctChangeDomain(points: { pctChange?: number }[]): [number, number] {
    const vals = points.map((p) => p.pctChange).filter((v): v is number => v !== undefined)
    if (vals.length === 0) return [-1, 1]
    const absMax = Math.max(Math.ceil(Math.max(...vals.map(Math.abs))), 1)
    return [-absMax, absMax]
}

import { hhmm, isFrozen, windowDates, type CommitmentSlot } from './window'
import type { PlanDiff, PlanRow, PlannerClock, ProposedSession } from './types'

/**
 * Saved plan + validated proposal → the writes that turn one into the other
 * (spec §7.1). Pure; applyPlanDiff performs it.
 *
 * Order of business:
 *   1. commitment rows against the profile's commitments: keep the match,
 *      cancel what no longer matches (deviation D8), insert what is missing;
 *   2. every other frozen row is kept untouched (deviation D6);
 *   3. the rest are matched to proposals by date + activity type + ordinal,
 *      each side in time order: equal → keep, different → update, saved
 *      only → cancel, proposed only → insert as an agent row.
 *
 * Rows before today are never considered: yesterday's plan is history.
 */

function byTime(a: PlanRow, b: PlanRow): number {
    const ta = a.planned_time ?? '99'
    const tb = b.planned_time ?? '99'
    return ta < tb ? -1 : ta > tb ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
    const groups = new Map<string, T[]>()
    for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
    return groups
}

export function diffPlan(input: {
    saved: PlanRow[]
    proposal: ProposedSession[]
    commitments: CommitmentSlot[]
    clock: PlannerClock
}): PlanDiff {
    const { clock } = input
    const last = windowDates(clock.today).at(-1)!
    const saved = input.saved.filter(r => r.status === 'planned' && r.planned_date >= clock.today && r.planned_date <= last)
    const diff: PlanDiff = { keep: [], update: [], cancel: [], insert: [] }

    // 1. Commitments.
    const slotKey = (date: string, typeId: string, time: string) => `${date}|${typeId}|${time}`
    const wanted = new Map(input.commitments.map(slot => [slotKey(slot.date, slot.activity_type_id, slot.start_time), slot]))
    for (const row of saved.filter(r => r.source === 'commitment').sort(byTime)) {
        const key = slotKey(row.planned_date, row.activity_type_id, row.planned_time === null ? '' : hhmm(row.planned_time))
        if (wanted.has(key)) {
            diff.keep.push(row.id)
            wanted.delete(key)
        } else if (isFrozen(row, clock)) {
            diff.keep.push(row.id)
        } else {
            diff.cancel.push(row.id)
        }
    }
    for (const slot of wanted.values()) {
        diff.insert.push({
            activity_type_id: slot.activity_type_id,
            planned_date: slot.date,
            planned_time: `${slot.start_time}:00`,
            duration_minutes: slot.duration_minutes,
            title: slot.label,
            notes: null,
            intensity: null,
            source: 'commitment',
        })
    }

    // 2. Frozen sessions are untouchable.
    const open: PlanRow[] = []
    for (const row of saved.filter(r => r.source !== 'commitment').sort(byTime)) {
        if (isFrozen(row, clock)) diff.keep.push(row.id)
        else open.push(row)
    }

    // 3. Match by date + activity type + ordinal.
    const groupKey = (date: string, typeId: string) => `${date}|${typeId}`
    const savedGroups = groupBy(open, r => groupKey(r.planned_date, r.activity_type_id))
    const proposedGroups = groupBy(
        [...input.proposal].sort((a, b) => (a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : 0)),
        s => groupKey(s.date, s.activity_type_id),
    )

    for (const [key, rows] of savedGroups) {
        const proposals = proposedGroups.get(key) ?? []
        rows.forEach((row, ordinal) => {
            const p = proposals[ordinal]
            if (!p) {
                diff.cancel.push(row.id)
                return
            }
            const unchanged =
                row.planned_time !== null &&
                hhmm(row.planned_time) === p.start_time &&
                row.duration_minutes === p.duration_minutes &&
                row.title === p.title &&
                row.notes === p.notes &&
                row.intensity === p.intensity
            if (unchanged) {
                diff.keep.push(row.id)
            } else {
                diff.update.push({
                    id: row.id,
                    patch: {
                        planned_time: `${p.start_time}:00`,
                        duration_minutes: p.duration_minutes,
                        title: p.title,
                        notes: p.notes,
                        intensity: p.intensity,
                    },
                })
            }
        })
    }

    for (const [key, proposals] of proposedGroups) {
        const taken = savedGroups.get(key)?.length ?? 0
        for (const p of proposals.slice(taken)) {
            diff.insert.push({
                activity_type_id: p.activity_type_id,
                planned_date: p.date,
                planned_time: `${p.start_time}:00`,
                duration_minutes: p.duration_minutes,
                title: p.title,
                notes: p.notes,
                intensity: p.intensity,
                source: 'agent',
            })
        }
    }

    return diff
}

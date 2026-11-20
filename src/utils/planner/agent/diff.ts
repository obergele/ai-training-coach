import { hhmm, isFrozen, windowDates, type CommitmentSlot } from './window'
import type { NewPlanRow, PlanDiff, PlanRow, PlannerClock, ProposedSession, SessionPatch } from './types'

/**
 * Saved plan + validated proposal → the writes that turn one into the other
 * (spec §7.1; running plan spec §8). Pure; applyPlanDiff performs it.
 *
 * Order of business:
 *   1. commitment rows against the profile's commitments: keep the match,
 *      cancel what no longer matches (deviation D8), insert what is missing;
 *   2. every other frozen row is kept untouched (deviation D6), and a
 *      proposal for the run it holds is ignored (running plan C4);
 *   3. runs are matched by running_workout_id, so moving one to another day
 *      is an update of its date (running plan C9). That includes a run's
 *      earlier session, dated before today, which moves into the window
 *      rather than have a second session inserted beside it (C3). A run
 *      session in the window whose run is not placed is cancelled; an
 *      earlier one stays as history;
 *   4. the rest are matched by date + activity type + ordinal, each side in
 *      time order: equal → keep, different → update, saved only → cancel,
 *      proposed only → insert as an agent row.
 *
 * Rows before today are never considered, except an earlier run session in
 * step 3: yesterday's plan is history.
 */

function byTime(a: PlanRow, b: PlanRow): number {
    const ta = a.planned_time ?? '99'
    const tb = b.planned_time ?? '99'
    return ta < tb ? -1 : ta > tb ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function byKey<T>(key: (item: T) => string) {
    return (a: T, b: T) => {
        const ka = key(a)
        const kb = key(b)
        return ka < kb ? -1 : ka > kb ? 1 : 0
    }
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
    const groups = new Map<string, T[]>()
    for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
    return groups
}

function patchOf(p: ProposedSession): SessionPatch {
    return { planned_time: `${p.start_time}:00`, duration_minutes: p.duration_minutes, title: p.title, notes: p.notes, intensity: p.intensity }
}

function agentRowOf(p: ProposedSession): NewPlanRow {
    return {
        activity_type_id: p.activity_type_id,
        planned_date: p.date,
        planned_time: `${p.start_time}:00`,
        duration_minutes: p.duration_minutes,
        title: p.title,
        notes: p.notes,
        intensity: p.intensity,
        source: 'agent',
    }
}

/** Same start, length, text and intensity; a run also compares its date and type, which the ordinal path holds equal by grouping. */
function sameDetails(row: PlanRow, p: ProposedSession): boolean {
    return row.planned_time !== null &&
        hhmm(row.planned_time) === p.start_time &&
        row.duration_minutes === p.duration_minutes &&
        row.title === p.title &&
        row.notes === p.notes &&
        row.intensity === p.intensity
}

export function diffPlan(input: {
    saved: PlanRow[]
    proposal: ProposedSession[]
    commitments: CommitmentSlot[]
    clock: PlannerClock
    /** Planned sessions before today that hold a run still planned (running plan C3). */
    earlier?: PlanRow[]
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

    // 2. Frozen sessions are untouchable, and so is the run each one holds (running plan C4).
    const open: PlanRow[] = []
    const frozenRuns = new Set<string>()
    for (const row of saved.filter(r => r.source !== 'commitment').sort(byTime)) {
        if (isFrozen(row, clock)) {
            diff.keep.push(row.id)
            if (row.running_workout_id !== null) frozenRuns.add(row.running_workout_id)
        } else {
            open.push(row)
        }
    }

    // 3. Runs, by running_workout_id. One live session per workout is what the partial unique
    // index allows, so a placed run updates the row that holds it, wherever it is dated (C3, C9).
    const earlier = (input.earlier ?? []).filter(r => r.status === 'planned' && r.planned_date < clock.today)
    const runRows = new Map<string, PlanRow>()
    for (const row of [...earlier, ...open]) {
        if (row.running_workout_id !== null) runRows.set(row.running_workout_id, row)
    }
    const placed = new Set<string>()
    for (const p of input.proposal.filter(s => s.running_workout_id !== null).sort(byKey(s => `${s.date} ${s.start_time}`))) {
        const id = p.running_workout_id!
        // The validator refuses both; never insert a second live session for a workout.
        if (frozenRuns.has(id) || placed.has(id)) continue
        placed.add(id)
        const row = runRows.get(id)
        if (!row) {
            diff.insert.push({ ...agentRowOf(p), running_workout_id: id })
        } else if (row.planned_date === p.date && row.activity_type_id === p.activity_type_id && sameDetails(row, p)) {
            diff.keep.push(row.id)
        } else {
            diff.update.push({ id: row.id, patch: { ...patchOf(p), planned_date: p.date, activity_type_id: p.activity_type_id } })
        }
    }
    for (const row of open) {
        if (row.running_workout_id !== null && !placed.has(row.running_workout_id)) diff.cancel.push(row.id)
    }

    // 4. Everything else, by date + activity type + ordinal.
    const groupKey = (date: string, typeId: string) => `${date}|${typeId}`
    const savedGroups = groupBy(open.filter(r => r.running_workout_id === null), r => groupKey(r.planned_date, r.activity_type_id))
    const proposedGroups = groupBy(
        input.proposal.filter(s => s.running_workout_id === null).sort(byKey(s => s.start_time)),
        s => groupKey(s.date, s.activity_type_id),
    )

    for (const [key, rows] of savedGroups) {
        const proposals = proposedGroups.get(key) ?? []
        rows.forEach((row, ordinal) => {
            const p = proposals[ordinal]
            if (!p) {
                diff.cancel.push(row.id)
            } else if (sameDetails(row, p)) {
                diff.keep.push(row.id)
            } else {
                diff.update.push({ id: row.id, patch: patchOf(p) })
            }
        })
    }

    for (const [key, proposals] of proposedGroups) {
        const taken = savedGroups.get(key)?.length ?? 0
        for (const p of proposals.slice(taken)) diff.insert.push(agentRowOf(p))
    }

    return diff
}

'use client'

import type { CSSProperties } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import {
    formatDistance,
    formatDuration,
    formatLoad,
    formatSessionDate,
    formatTe,
    formatTime,
} from '@/utils/competition/format'
import type { PlayerAccent, SessionDetail } from '@/utils/competition/types'

/**
 * One day's sessions for one player, in full.
 *
 * Read-only, for BOTH players — this is a scoreboard, not an editor, and it
 * renders the opponent's sessions as readily as the viewer's. There is
 * deliberately no link to /session/[id] even for the viewer's own row: the
 * Arena is not a way into the log.
 *
 * Every value arrives with the page render (design §3 D5), so there is no
 * fetch on open and therefore no loading or error state to design.
 */

export type SessionDetailSheetProps = {
    open: boolean
    onOpenChange: (open: boolean) => void
    playerName: string
    /** 'yyyy-MM-dd'. The day being shown, not any one session's date. */
    date: string
    sessions: SessionDetail[]
    accent: PlayerAccent
}

function Stat({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex items-baseline justify-between gap-4 py-1">
            <dt className="text-xs tracking-wide text-muted-foreground uppercase">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums">{value}</dd>
        </div>
    )
}

export function SessionDetailSheet({
    open,
    onOpenChange,
    playerName,
    date,
    sessions,
    accent,
}: SessionDetailSheetProps) {
    // Custom properties are not part of CSSProperties, hence the cast — the
    // same pattern WorkoutBox uses.
    const accentVars = {
        '--arena-accent': `var(--arena-${accent})`,
    } as CSSProperties

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent style={accentVars} data-testid="session-detail-sheet">
                <DialogTitle className="text-[var(--arena-accent)]">{playerName}</DialogTitle>
                <DialogDescription>{formatSessionDate(date)}</DialogDescription>

                <div className="mt-4 flex flex-col gap-4">
                    {sessions.map((session, index) => (
                        <dl
                            key={`${session.date}-${session.time}-${index}`}
                            data-testid={`session-card-${index}`}
                            className="rounded-lg border border-arena-empty p-3"
                        >
                            <p className="mb-2 text-base font-black tracking-wide uppercase">
                                {session.activityName}
                            </p>
                            <Stat label="Date" value={formatSessionDate(session.date)} />
                            <Stat label="Time" value={formatTime(session.time)} />
                            <Stat label="Duration" value={formatDuration(session.durationMinutes)} />
                            {/* Omitted, not dashed: a gym session has no distance to
                                report, which is different from one whose distance is
                                missing. */}
                            {session.distanceKm !== null && (
                                <Stat label="Distance" value={formatDistance(session.distanceKm, 2)} />
                            )}
                            <Stat label="Aerobic TE" value={formatTe(session.aerobicTe)} />
                            <Stat label="Anaerobic TE" value={formatTe(session.anaerobicTe)} />
                            <Stat label="Load" value={formatLoad(session.load)} />
                        </dl>
                    ))}
                </div>
            </DialogContent>
        </Dialog>
    )
}

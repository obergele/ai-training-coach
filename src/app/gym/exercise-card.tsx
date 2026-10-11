'use client'

import { useState, useEffect } from 'react'
import { CheckCircle2, Dumbbell, Timer, Zap, type LucideIcon } from 'lucide-react'
import { CardTimer } from '@/components/workout-card-timer'
import { nextDurationSeconds } from '@/utils/gym/progression'
import { ProgressionHint } from './progression-hint'
import type { GymExercise } from './page'

// ─── Card field state ─────────────────────────────────────────────────────────

export interface CardFields {
    sets: string
    reps: string
    weight_kg: string
    duration_seconds: string
}

function makeDefaultFields(ex: GymExercise): CardFields {
    return {
        sets: String(ex.last_sets ?? ex.default_sets),
        // Plyometric drills log reps too; only time exercises have none.
        reps: ex.exercise_type !== 'sets_time'
            ? String(ex.last_reps ?? ex.default_reps ?? '')
            : '',
        // With a last log, kg shows exactly what the progression baseline
        // uses (a NULL weight is 0 kg, spec §3.2), so the card opens on
        // "= last". Only a never-done exercise falls back to the default.
        weight_kg: ex.exercise_type === 'sets_reps_kg'
            ? String(ex.last_reps != null ? (ex.last_weight_kg ?? 0) : (ex.default_weight_kg ?? 0))
            : '',
        // Last time plus 5%, at least one second more (spec §3.8).
        duration_seconds: ex.exercise_type === 'sets_time'
            ? String(nextDurationSeconds(ex.last_duration_seconds, ex.default_duration_seconds) ?? '')
            : '',
    }
}

// ─── Exercise Card ─────────────────────────────────────────────────────────────

interface ExerciseCardProps {
    exercise: GymExercise
    index: number
    onComplete: (ex: GymExercise, fields: CardFields) => Promise<void>
}

const CARD_ACCENT_COLORS = [
    { border: 'from-violet-500/30 to-purple-500/10 border-violet-500/30', badge: 'bg-violet-500/20 text-violet-300', pill: 'bg-violet-500' },
    { border: 'from-cyan-500/30 to-blue-500/10 border-cyan-500/30', badge: 'bg-cyan-500/20 text-cyan-300', pill: 'bg-cyan-500' },
    { border: 'from-amber-500/30 to-orange-500/10 border-amber-500/30', badge: 'bg-amber-500/20 text-amber-300', pill: 'bg-amber-500' },
]

const TYPE_BADGES: Record<GymExercise['exercise_type'], { Icon: LucideIcon; label: string }> = {
    sets_reps_kg: { Icon: Dumbbell, label: 'Weights' },
    sets_time: { Icon: Timer, label: 'Time' },
    plyometric: { Icon: Zap, label: 'Plyo' },
}

export function ExerciseCard({ exercise: ex, index, onComplete }: ExerciseCardProps) {
    const [fields, setFields] = useState<CardFields>(() => makeDefaultFields(ex))
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useState(false)
    const accent = CARD_ACCENT_COLORS[index % CARD_ACCENT_COLORS.length]
    // A type this build does not know (data migrated ahead of the code) gets
    // no badge, rather than one contradicting the reps-only fields it renders.
    const badge: { Icon: LucideIcon; label: string } | undefined = TYPE_BADGES[ex.exercise_type]

    // Reset fields when exercise changes: intentionally re-sync local field state
    // to the new exercise prop.
    /* eslint-disable react-hooks/set-state-in-effect */
    useEffect(() => {
        setFields(makeDefaultFields(ex))
        setSaved(false)
    }, [ex.id])
    /* eslint-enable react-hooks/set-state-in-effect */

    const setField = (name: keyof CardFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
        setFields((prev) => ({ ...prev, [name]: e.target.value }))

    async function handleDone() {
        if (saving || saved) return
        setSaving(true)
        await onComplete(ex, fields)
        setSaved(true)
        setSaving(false)
    }

    const lastLog = ex.last_completed_at
        ? new Date(ex.last_completed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
        : null

    return (
        <div
            id={`gym-card-${ex.id}`}
            className={`gym-card bg-gradient-to-br ${accent.border}`}
            style={{ animationDelay: `${index * 60}ms` }}
        >
            {/* Card header */}
            <div className="gym-card-header">
                <div className="gym-card-title-wrap">
                    <span className="gym-card-num">{index + 1}</span>
                    <div>
                        <h2 className="gym-card-name">{ex.name}</h2>
                        {lastLog ? (
                            <p className="gym-card-last">Last done: {lastLog}</p>
                        ) : (
                            <p className="gym-card-last gym-card-never">Never done</p>
                        )}
                    </div>
                </div>
                {badge && (
                    <span className={`gym-type-badge ${accent.badge}`}>
                        <badge.Icon className="w-3 h-3" /> {badge.label}
                    </span>
                )}
            </div>

            {/* Fields */}
            <div className="gym-fields">
                <div className="gym-field">
                    <label className="gym-field-label">Sets</label>
                    <input
                        id={`gym-${ex.id}-sets`}
                        type="number"
                        inputMode="numeric"
                        min="1"
                        className="gym-input"
                        value={fields.sets}
                        onChange={setField('sets')}
                    />
                </div>

                {ex.exercise_type === 'sets_time' ? (
                    <div className="gym-field gym-field-wide">
                        <label className="gym-field-label">Seconds</label>
                        <input
                            id={`gym-${ex.id}-seconds`}
                            type="number"
                            inputMode="numeric"
                            min="1"
                            className="gym-input"
                            value={fields.duration_seconds}
                            onChange={setField('duration_seconds')}
                        />
                    </div>
                ) : (
                    <>
                        <div className="gym-field">
                            <label className="gym-field-label">Reps</label>
                            <input
                                id={`gym-${ex.id}-reps`}
                                type="number"
                                inputMode="numeric"
                                min="1"
                                className="gym-input"
                                value={fields.reps}
                                onChange={setField('reps')}
                            />
                        </div>
                        {ex.exercise_type === 'sets_reps_kg' && (
                            <>
                                <div className="gym-field">
                                    <label className="gym-field-label">kg</label>
                                    <input
                                        id={`gym-${ex.id}-kg`}
                                        type="number"
                                        inputMode="decimal"
                                        min="0"
                                        step="0.5"
                                        className="gym-input"
                                        value={fields.weight_kg}
                                        onChange={setField('weight_kg')}
                                    />
                                </div>
                                <ProgressionHint exercise={ex} reps={fields.reps} weightKg={fields.weight_kg} />
                            </>
                        )}
                    </>
                )}

            {/* Compact countdown timer for time-based exercises */}
            {ex.exercise_type === 'sets_time' && (
                <CardTimer
                    durationSeconds={Math.max(1, parseInt(fields.duration_seconds) || 0)}
                />
            )}
            </div>

            {/* Done button */}
            <button
                id={`gym-done-${ex.id}`}
                onClick={handleDone}
                disabled={saving || saved}
                className={`gym-done-btn ${saved ? 'gym-done-btn-saved' : ''} ${accent.pill}`}
            >
                {saved ? (
                    <><CheckCircle2 className="w-5 h-5" /> Done!</>
                ) : saving ? (
                    <span className="gym-spinner" />
                ) : (
                    <><CheckCircle2 className="w-5 h-5" /> Mark Complete</>
                )}
            </button>
        </div>
    )
}

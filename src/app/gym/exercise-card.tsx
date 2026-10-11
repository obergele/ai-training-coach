'use client'

import { useState, useEffect } from 'react'
import { CheckCircle2, Dumbbell, Timer } from 'lucide-react'
import { CardTimer } from '@/components/workout-card-timer'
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
        reps: ex.exercise_type === 'sets_reps_kg'
            ? String(ex.last_reps ?? ex.default_reps ?? '')
            : '',
        weight_kg: ex.exercise_type === 'sets_reps_kg'
            ? String(ex.last_weight_kg ?? ex.default_weight_kg ?? '0')
            : '',
        duration_seconds: ex.exercise_type === 'sets_time'
            ? String(ex.last_duration_seconds ?? ex.default_duration_seconds ?? '')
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

export function ExerciseCard({ exercise: ex, index, onComplete }: ExerciseCardProps) {
    const [fields, setFields] = useState<CardFields>(() => makeDefaultFields(ex))
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useState(false)
    const accent = CARD_ACCENT_COLORS[index % CARD_ACCENT_COLORS.length]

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
                <span className={`gym-type-badge ${accent.badge}`}>
                    {ex.exercise_type === 'sets_time' ? <><Timer className="w-3 h-3" /> Time</> : <><Dumbbell className="w-3 h-3" /> Weights</>}
                </span>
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

                {ex.exercise_type === 'sets_reps_kg' ? (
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
                    </>
                ) : (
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

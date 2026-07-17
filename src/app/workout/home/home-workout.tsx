'use client'

import { useState } from 'react'
import { Activity, CheckCircle2, Info, Timer } from 'lucide-react'
import { CardTimer } from '@/components/workout-card-timer'
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { pickRandomExercises } from '@/utils/workout/random'

export interface HomeExercise {
    id: string
    name: string
    exercise_type: 'sets_reps' | 'sets_time'
    default_sets: number
    default_reps: number | null
    default_duration_seconds: number | null
    per_side: boolean
    instructions: string
    sort_order: number
    // Populated from last log
    last_completed_at: string | null
    last_sets: number | null
    last_reps: number | null
    last_duration_seconds: number | null
}

export interface LogHomeExerciseInput {
    exercise_id: string
    sets: number
    reps?: number
    duration_seconds?: number
}

const VISIBLE_CARDS = 3

// ─── Card field state ─────────────────────────────────────────────────────────

interface CardFields {
    sets: string
    reps: string
    duration_seconds: string
}

function makeDefaultFields(ex: HomeExercise): CardFields {
    return {
        sets: String(ex.last_sets ?? ex.default_sets),
        reps: ex.exercise_type === 'sets_reps'
            ? String(ex.last_reps ?? ex.default_reps ?? '')
            : '',
        duration_seconds: ex.exercise_type === 'sets_time'
            ? String(ex.last_duration_seconds ?? ex.default_duration_seconds ?? '')
            : '',
    }
}

// ─── Exercise Card ─────────────────────────────────────────────────────────────

interface HomeExerciseCardProps {
    exercise: HomeExercise
    index: number
    onComplete: (ex: HomeExercise, fields: CardFields) => Promise<boolean>
}

const CARD_ACCENT_COLORS = [
    { border: 'from-violet-500/30 to-purple-500/10 border-violet-500/30', badge: 'bg-violet-500/20 text-violet-300', pill: 'bg-violet-500' },
    { border: 'from-cyan-500/30 to-blue-500/10 border-cyan-500/30', badge: 'bg-cyan-500/20 text-cyan-300', pill: 'bg-cyan-500' },
    { border: 'from-amber-500/30 to-orange-500/10 border-amber-500/30', badge: 'bg-amber-500/20 text-amber-300', pill: 'bg-amber-500' },
]

function HomeExerciseCard({ exercise: ex, index, onComplete }: HomeExerciseCardProps) {
    const [fields, setFields] = useState<CardFields>(() => makeDefaultFields(ex))
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useState(false)
    const accent = CARD_ACCENT_COLORS[index % CARD_ACCENT_COLORS.length]

    const setField = (name: keyof CardFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
        setFields((prev) => ({ ...prev, [name]: e.target.value }))

    async function handleDone() {
        if (saving || saved) return
        setSaving(true)
        const ok = await onComplete(ex, fields)
        if (ok) setSaved(true)
        setSaving(false)
    }

    const lastLog = ex.last_completed_at
        ? new Date(ex.last_completed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
        : null

    const perSide = ex.per_side && (
        <span className="home-per-side"> /side</span>
    )

    return (
        <article
            id={`home-card-${ex.id}`}
            aria-label={ex.name}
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
                    {ex.exercise_type === 'sets_time' ? <><Timer className="w-3 h-3" /> Time</> : <><Activity className="w-3 h-3" /> Reps</>}
                </span>
            </div>

            {/* Physio instructions */}
            <Collapsible>
                <CollapsibleTrigger
                    className="home-info-btn"
                    aria-label={`Instructions for ${ex.name}`}
                >
                    <Info className="w-5 h-5" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                    <p className="home-instructions">{ex.instructions}</p>
                </CollapsibleContent>
            </Collapsible>

            {/* Fields */}
            <div className="gym-fields">
                <div className="gym-field">
                    <label className="gym-field-label" htmlFor={`home-${ex.id}-sets`}>Sets</label>
                    <input
                        id={`home-${ex.id}-sets`}
                        type="number"
                        inputMode="numeric"
                        min="1"
                        className="gym-input"
                        value={fields.sets}
                        onChange={setField('sets')}
                    />
                </div>

                {ex.exercise_type === 'sets_reps' ? (
                    <div className="gym-field">
                        <label className="gym-field-label" htmlFor={`home-${ex.id}-reps`}>
                            Reps{perSide}
                        </label>
                        <input
                            id={`home-${ex.id}-reps`}
                            type="number"
                            inputMode="numeric"
                            min="1"
                            className="gym-input"
                            value={fields.reps}
                            onChange={setField('reps')}
                        />
                    </div>
                ) : (
                    <div className="gym-field gym-field-wide">
                        <label className="gym-field-label" htmlFor={`home-${ex.id}-seconds`}>
                            Seconds{perSide}
                        </label>
                        <input
                            id={`home-${ex.id}-seconds`}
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
                id={`home-done-${ex.id}`}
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
        </article>
    )
}

// ─── Main Client Component ────────────────────────────────────────────────────

interface HomeWorkoutProps {
    pool: HomeExercise[]
    initialExercises: HomeExercise[]
    /** Ids of exercises already completed today (kept out of draws until tomorrow). */
    initialCompletedIds?: string[]
    onLogExerciseAction: (input: LogHomeExerciseInput) => Promise<{
        completed_at: string
        error?: string
    }>
}

export function HomeWorkout({
    pool,
    initialExercises,
    initialCompletedIds = [],
    onLogExerciseAction,
}: HomeWorkoutProps) {
    const [exercisePool, setExercisePool] = useState<HomeExercise[]>(pool)
    const [completedIds, setCompletedIds] = useState<Set<string>>(
        () => new Set(initialCompletedIds),
    )
    const [cards, setCards] = useState<HomeExercise[]>(initialExercises)
    // Bumped on every redraw so cards remount with fresh field state even
    // when the same exercise is drawn again (tiny pools).
    const [drawId, setDrawId] = useState(0)
    const [error, setError] = useState<string | null>(null)

    const remaining = exercisePool.filter((e) => !completedIds.has(e.id))

    async function handleComplete(ex: HomeExercise, fields: CardFields): Promise<boolean> {
        const sets = parseInt(fields.sets) || ex.default_sets
        const reps = ex.exercise_type === 'sets_reps'
            ? ((parseInt(fields.reps) || ex.default_reps) ?? undefined)
            : undefined
        const duration_seconds = ex.exercise_type === 'sets_time'
            ? ((parseInt(fields.duration_seconds) || ex.default_duration_seconds) ?? undefined)
            : undefined

        const result = await onLogExerciseAction({
            exercise_id: ex.id,
            sets,
            reps,
            duration_seconds,
        })

        if (result.error) {
            console.error('Failed to log home exercise:', result.error)
            setError('Failed to save exercise. Please try again.')
            return false
        }

        setError(null)

        // Refresh the completed exercise's last-log data, drop it out of the
        // pool for the rest of the day, then redraw the cards from what's
        // left.
        const updatedPool = exercisePool.map((e) =>
            e.id === ex.id
                ? {
                    ...e,
                    last_completed_at: result.completed_at,
                    last_sets: sets,
                    last_reps: reps ?? null,
                    last_duration_seconds: duration_seconds ?? null,
                }
                : e,
        )
        const nextCompletedIds = new Set(completedIds).add(ex.id)
        const remainingAfter = updatedPool.filter((e) => !nextCompletedIds.has(e.id))
        setExercisePool(updatedPool)
        setCompletedIds(nextCompletedIds)
        setCards(pickRandomExercises(remainingAfter, VISIBLE_CARDS))
        setDrawId((d) => d + 1)
        return true
    }

    return (
        <div className="gym-page">
            {/* Header */}
            <header className="gym-header">
                <div>
                    <h1 className="gym-page-title">🏠 Home Workout</h1>
                    <p className="gym-page-sub">Bodyweight exercises — a fresh random three every round</p>
                </div>
                <div className="gym-queue-pill">
                    {completedIds.size} / {exercisePool.length} done today
                </div>
            </header>

            {error && (
                <div role="alert" className="home-error">
                    {error}
                </div>
            )}

            {/* Exercise cards */}
            {exercisePool.length === 0 ? (
                <p className="gym-page-sub">
                    No exercises available yet. Check back once the exercise list is set up.
                </p>
            ) : remaining.length === 0 ? (
                <p className="gym-page-sub">
                    All exercises completed for today 🎉 Come back tomorrow for a fresh round.
                </p>
            ) : (
                <section className="gym-cards-grid" aria-label="Exercise cards">
                    {cards.map((ex, i) => (
                        <HomeExerciseCard
                            key={`${drawId}-${ex.id}`}
                            exercise={ex}
                            index={i}
                            onComplete={handleComplete}
                        />
                    ))}
                </section>
            )}
        </div>
    )
}

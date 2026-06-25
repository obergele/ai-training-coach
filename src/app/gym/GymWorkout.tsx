'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { CheckCircle2, Play, Pause, RotateCcw, Dumbbell, Timer, ChevronRight } from 'lucide-react'
import { logGymExercise } from './actions'
import type { GymExercise } from './page'

// ─── Audio ────────────────────────────────────────────────────────────────────

function playDing() {
    try {
        const ctx = new (window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
        const times = [0, 0.3, 0.55]
        times.forEach((delay) => {
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.connect(gain)
            gain.connect(ctx.destination)
            osc.frequency.setValueAtTime(880, ctx.currentTime + delay)
            osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + delay + 0.2)
            gain.gain.setValueAtTime(0.6, ctx.currentTime + delay)
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + 0.5)
            osc.start(ctx.currentTime + delay)
            osc.stop(ctx.currentTime + delay + 0.6)
        })
    } catch {
        // audio not available
    }
}

// ─── Compact card timer (sets_time exercises) ────────────────────────────────

function CardTimer({ durationSeconds }: { durationSeconds: number }) {
    const [remaining, setRemaining] = useState(durationSeconds)
    const [running, setRunning] = useState(false)
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
    const dingFired = useRef(false)

    // Sync with external field value changes: intentionally re-sync timer state
    // when the duration prop changes (synchronizing with an external value).
    /* eslint-disable react-hooks/set-state-in-effect */
    useEffect(() => {
        if (intervalRef.current) clearInterval(intervalRef.current)
        setRunning(false)
        setRemaining(durationSeconds)
        dingFired.current = false
    }, [durationSeconds])
    /* eslint-enable react-hooks/set-state-in-effect */

    // Cleanup on unmount
    useEffect(() => () => { if (intervalRef.current) clearInterval(intervalRef.current) }, [])

    useEffect(() => {
        if (running) {
            intervalRef.current = setInterval(() => {
                setRemaining((r) => {
                    if (r <= 1) {
                        clearInterval(intervalRef.current!)
                        setRunning(false)
                        if (!dingFired.current) {
                            dingFired.current = true
                            playDing()
                        }
                        return 0
                    }
                    return r - 1
                })
            }, 1000)
        } else {
            if (intervalRef.current) clearInterval(intervalRef.current)
        }
        return () => { if (intervalRef.current) clearInterval(intervalRef.current) }
    }, [running])

    const reset = useCallback(() => {
        if (intervalRef.current) clearInterval(intervalRef.current)
        setRunning(false)
        setRemaining(durationSeconds)
        dingFired.current = false
    }, [durationSeconds])

    const mins = Math.floor(remaining / 60)
    const secs = remaining % 60
    const pct = durationSeconds > 0 ? ((durationSeconds - remaining) / durationSeconds) * 100 : 0
    const r = 16
    const circumference = 2 * Math.PI * r
    const done = remaining === 0

    return (
        <div className="gym-card-timer">
            {/* Mini arc progress */}
            <svg className="gym-card-timer-svg" viewBox="0 0 40 40">
                <circle cx="20" cy="20" r={r} fill="none" stroke="currentColor"
                    className="gym-card-timer-track" strokeWidth="3" />
                <circle
                    cx="20" cy="20" r={r} fill="none" stroke="currentColor"
                    className={done ? 'gym-card-timer-arc-done' : 'gym-card-timer-arc'}
                    strokeWidth="3" strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={circumference - (circumference * pct) / 100}
                    style={{ transition: 'stroke-dashoffset 0.6s ease', transform: 'rotate(-90deg)', transformOrigin: '50% 50%' }}
                />
            </svg>

            {/* Digit display */}
            <span className={`gym-card-timer-digits ${done ? 'gym-card-timer-digits-done' : ''}`}>
                {mins > 0 ? `${mins}:${secs.toString().padStart(2, '0')}` : `${secs}s`}
            </span>

            {/* Controls */}
            {!done ? (
                <>
                    <button
                        onClick={() => setRunning((r) => !r)}
                        className={`gym-card-timer-btn ${running ? 'gym-card-timer-btn-pause' : 'gym-card-timer-btn-play'}`}
                        aria-label={running ? 'Pause timer' : 'Start timer'}
                    >
                        {running ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    </button>
                    <button
                        onClick={reset}
                        className="gym-card-timer-btn gym-card-timer-btn-reset"
                        aria-label="Reset timer"
                    >
                        <RotateCcw className="w-3 h-3" />
                    </button>
                </>
            ) : (
                <button
                    onClick={reset}
                    className="gym-card-timer-btn gym-card-timer-btn-reset"
                    aria-label="Reset timer"
                >
                    <RotateCcw className="w-3 h-3" />
                </button>
            )}
        </div>
    )
}

// ─── Warmup Timer ─────────────────────────────────────────────────────────────

const WARMUP_SECS = 300 // 5 minutes

function WarmupBlock({ onComplete }: { onComplete: () => void }) {
    const [remaining, setRemaining] = useState(WARMUP_SECS)
    const [running, setRunning] = useState(false)
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
    const dingFired = useRef(false)
    const onCompleteRef = useRef(onComplete)
    useEffect(() => { onCompleteRef.current = onComplete }, [onComplete])

    const reset = useCallback(() => {
        if (intervalRef.current) clearInterval(intervalRef.current)
        setRunning(false)
        setRemaining(WARMUP_SECS)
        dingFired.current = false
    }, [])

    useEffect(() => {
        if (running) {
            intervalRef.current = setInterval(() => {
                setRemaining((r) => {
                    if (r <= 1) {
                        clearInterval(intervalRef.current!)
                        setRunning(false)
                        if (!dingFired.current) {
                            dingFired.current = true
                            playDing()
                        }
                        onCompleteRef.current()
                        return 0
                    }
                    return r - 1
                })
            }, 1000)
        } else {
            if (intervalRef.current) clearInterval(intervalRef.current)
        }
        return () => { if (intervalRef.current) clearInterval(intervalRef.current) }
    }, [running])

    const mins = Math.floor(remaining / 60)
    const secs = remaining % 60
    const pct = ((WARMUP_SECS - remaining) / WARMUP_SECS) * 100
    const circumference = 2 * Math.PI * 44
    const done = remaining === 0

    return (
        <div className="gym-warmup-block">
            <div className="gym-warmup-inner">
                <div className="gym-warmup-title">
                    <span className="gym-warmup-emoji">🔥</span>
                    <div>
                        <p className="gym-warmup-heading">Warmup</p>
                        <p className="gym-warmup-sub">5 minute general warmup</p>
                    </div>
                </div>

                {/* Circular timer */}
                <div className="gym-timer-ring-wrap">
                    <svg className="gym-timer-svg" viewBox="0 0 100 100">
                        <circle cx="50" cy="50" r="44" fill="none" stroke="currentColor"
                            className="gym-timer-track" strokeWidth="6" />
                        <circle
                            cx="50" cy="50" r="44" fill="none" stroke="currentColor"
                            className={done ? 'gym-timer-arc-done' : 'gym-timer-arc'}
                            strokeWidth="6" strokeLinecap="round"
                            strokeDasharray={circumference}
                            strokeDashoffset={circumference - (circumference * pct) / 100}
                            style={{ transition: 'stroke-dashoffset 0.8s ease', transform: 'rotate(-90deg)', transformOrigin: '50% 50%' }}
                        />
                    </svg>
                    <div className="gym-timer-center">
                        <span className={`gym-timer-digits ${done ? 'gym-timer-digits-done' : ''}`}>
                            {mins}:{secs.toString().padStart(2, '0')}
                        </span>
                    </div>
                </div>

                {/* Controls */}
                <div className="gym-warmup-controls">
                    {!done && (
                        <>
                            <button
                                id="warmup-timer-toggle"
                                onClick={() => setRunning((r) => !r)}
                                className={`gym-btn-primary ${running ? 'gym-btn-pause' : ''}`}
                            >
                                {running ? <><Pause className="w-4 h-4" /> Pause</> : <><Play className="w-4 h-4" /> {remaining === WARMUP_SECS ? 'Start' : 'Resume'}</>}
                            </button>
                            <button id="warmup-timer-reset" onClick={reset} className="gym-btn-ghost">
                                <RotateCcw className="w-3.5 h-3.5" /> Reset
                            </button>
                        </>
                    )}
                    {done && (
                        <div className="gym-warmup-done-msg">
                            <CheckCircle2 className="w-5 h-5 text-green-400" />
                            <span>Warmup complete — let&apos;s go! 💪</span>
                        </div>
                    )}
                </div>

                <button
                    id="warmup-skip"
                    onClick={onComplete}
                    className="gym-skip-btn"
                >
                    Skip warmup <ChevronRight className="w-3.5 h-3.5" />
                </button>
            </div>
        </div>
    )
}

// ─── Card field state ─────────────────────────────────────────────────────────

interface CardFields {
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

function ExerciseCard({ exercise: ex, index, onComplete }: ExerciseCardProps) {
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

// ─── Main Client Component ────────────────────────────────────────────────────

interface GymWorkoutProps {
    initialExercises: GymExercise[]
    hasLoggedToday: boolean
}

export function GymWorkout({ initialExercises, hasLoggedToday }: GymWorkoutProps) {
    const [queue, setQueue] = useState<GymExercise[]>(initialExercises)
    const [warmupVisible, setWarmupVisible] = useState(!hasLoggedToday)
    // We show 3 cards from the front of the queue
    const visibleCards = queue.slice(0, 3)

    const hideWarmup = useCallback(() => setWarmupVisible(false), [])

    async function handleComplete(ex: GymExercise, fields: CardFields) {
        // Optimistically hide warmup (exercise being logged)
        setWarmupVisible(false)

        // Parse fields
        const sets = parseInt(fields.sets) || ex.default_sets
        const reps = ex.exercise_type === 'sets_reps_kg' ? ((parseInt(fields.reps) || ex.default_reps) ?? undefined) : undefined
        const weight_kg = ex.exercise_type === 'sets_reps_kg' ? parseFloat(fields.weight_kg) : undefined
        const duration_seconds = ex.exercise_type === 'sets_time' ? ((parseInt(fields.duration_seconds) || ex.default_duration_seconds) ?? undefined) : undefined

        const result = await logGymExercise({
            exercise_id: ex.id,
            sets,
            reps,
            weight_kg,
            duration_seconds,
        })

        if (result.error) {
            console.error('Failed to log exercise:', result.error)
            return
        }

        // Update queue: move completed exercise to back with updated last log
        setQueue((prev) => {
            const rest = prev.filter((e) => e.id !== ex.id)
            const updated: GymExercise = {
                ...ex,
                last_completed_at: result.completed_at,
                last_sets: sets,
                last_reps: reps ?? null,
                last_weight_kg: weight_kg ?? null,
                last_duration_seconds: duration_seconds ?? null,
            }
            return [...rest, updated]
        })
    }

    return (
        <div className="gym-page">
            {/* Header */}
            <header className="gym-header">
                <div>
                    <h1 className="gym-page-title">💪 Gym Workout</h1>
                    <p className="gym-page-sub">Complete exercises below — cards rotate automatically</p>
                </div>
                <div className="gym-queue-pill">
                    {queue.length} exercises
                </div>
            </header>

            {/* Warmup block */}
            {warmupVisible && (
                <section aria-label="Warmup timer">
                    <WarmupBlock onComplete={hideWarmup} />
                </section>
            )}

            {/* Exercise cards */}
            <section className="gym-cards-grid" aria-label="Exercise cards">
                {visibleCards.map((ex, i) => (
                    <ExerciseCard
                        key={ex.id}
                        exercise={ex}
                        index={i}
                        onComplete={handleComplete}
                    />
                ))}
            </section>

            {/* Queue preview */}
            {queue.length > 3 && (
                <section className="gym-queue-preview" aria-label="Exercise queue">
                    <p className="gym-queue-label">Up next</p>
                    <div className="gym-queue-list">
                        {queue.slice(3, 7).map((ex) => (
                            <div key={ex.id} className="gym-queue-item">
                                <span className="gym-queue-name">{ex.name}</span>
                                {ex.last_completed_at && (
                                    <span className="gym-queue-date">
                                        {new Date(ex.last_completed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                                    </span>
                                )}
                            </div>
                        ))}
                        {queue.length > 7 && (
                            <p className="gym-queue-more">+{queue.length - 7} more</p>
                        )}
                    </div>
                </section>
            )}
        </div>
    )
}

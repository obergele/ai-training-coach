'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { CheckCircle2, Play, Pause, RotateCcw, ChevronRight } from 'lucide-react'
import { playDing } from '@/components/workout-card-timer'
import { logGymExercise } from './actions'
import { ExerciseCard, type CardFields } from './exercise-card'
import type { GymExercise } from './page'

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

// ─── Main Client Component ────────────────────────────────────────────────────

interface GymWorkoutProps {
    initialExercises: GymExercise[]
    hasLoggedToday: boolean
    daysSinceLastSession: number | null
}

function daysSinceLabel(days: number | null): string {
    if (days === null) return 'First session 🎉'
    if (days === 0) return 'Trained today ✅'
    if (days === 1) return '1 day since last session'
    return `${days} days since last session`
}

export function GymWorkout({ initialExercises, hasLoggedToday, daysSinceLastSession }: GymWorkoutProps) {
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
        // Plyometric drills log reps but never a weight (spec §3.7).
        const reps = ex.exercise_type !== 'sets_time' ? ((parseInt(fields.reps) || ex.default_reps) ?? undefined) : undefined
        const parsedKg = parseFloat(fields.weight_kg)
        // An empty kg field saves no weight. NaN would otherwise ride the
        // queue into the next prefill as "NaN".
        const weight_kg = ex.exercise_type === 'sets_reps_kg' && Number.isFinite(parsedKg) ? parsedKg : undefined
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
                <div className="gym-header-pills">
                    <div className="gym-days-pill">
                        {daysSinceLabel(daysSinceLastSession)}
                    </div>
                    <div className="gym-queue-pill">
                        {queue.length} exercises
                    </div>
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

        </div>
    )
}

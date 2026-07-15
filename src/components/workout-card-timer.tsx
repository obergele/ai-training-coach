'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { Play, Pause, RotateCcw } from 'lucide-react'

// ─── Audio ────────────────────────────────────────────────────────────────────

export function playDing() {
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

export function CardTimer({ durationSeconds }: { durationSeconds: number }) {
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

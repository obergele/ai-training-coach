'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { CheckCircle2, Circle, Timer, RotateCcw, Play, Pause, ChevronDown, ChevronRight } from 'lucide-react'

// ─── Audio ─────────────────────────────────────────────────────────────────────

function playDing() {
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()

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

// ─── Types ──────────────────────────────────────────────────────────────────────

type ItemKind =
  | { type: 'timer'; durationSecs: number }
  | { type: 'two-phase-timer'; durationSecs: number; restSecs: number }
  | { type: 'checkbox' }

interface WarmupItem {
  id: string
  label: string
  subtitle?: string
  kind: ItemKind
}

interface Section {
  title: string
  emoji: string
  color: string
  items: WarmupItem[]
}

// ─── Data ───────────────────────────────────────────────────────────────────────

const SECTIONS: Section[] = [
  {
    title: 'Warmup',
    emoji: '🔥',
    color: 'from-orange-500/20 to-red-500/10 border-orange-500/30',
    items: [
      {
        id: 'jump-rope',
        label: 'Jump Rope',
        subtitle: '3 minutes',
        kind: { type: 'timer', durationSecs: 180 },
      },
    ],
  },
  {
    title: 'Mobility',
    emoji: '🌀',
    color: 'from-sky-500/20 to-blue-500/10 border-sky-500/30',
    items: [
      {
        id: 'ankle-alphabet',
        label: 'Ankle Alphabet',
        kind: { type: 'checkbox' },
      },
      {
        id: 'cross-knees',
        label: 'The Cross — Knees Side to Side',
        subtitle: '10 reps',
        kind: { type: 'checkbox' },
      },
      {
        id: 'cross-toe-hand',
        label: 'The Cross — Toe-Hand Touch',
        subtitle: '10 reps',
        kind: { type: 'checkbox' },
      },
      {
        id: 'scorpion',
        label: 'Scorpion',
        subtitle: '10 reps',
        kind: { type: 'checkbox' },
      },
      {
        id: 'hip-circles',
        label: 'Hip Circles',
        subtitle: '5 reps per side',
        kind: { type: 'checkbox' },
      },
      {
        id: 'cat-cow',
        label: 'Cat-Cow',
        subtitle: '5 reps',
        kind: { type: 'checkbox' },
      },
      {
        id: 'kneeling-shoulder-drops',
        label: 'Kneeling Shoulder Drops',
        subtitle: '5 reps',
        kind: { type: 'checkbox' },
      },
      {
        id: 'kneeling-rotations',
        label: 'Kneeling Rotations',
        subtitle: '5 reps per side',
        kind: { type: 'checkbox' },
      },
    ],
  },
  {
    title: 'Dynamic',
    emoji: '⚡',
    color: 'from-yellow-500/20 to-amber-500/10 border-yellow-500/30',
    items: [
      {
        id: 'kneeling-superman',
        label: 'Kneeling Superman',
        subtitle: '5 reps per side',
        kind: { type: 'checkbox' },
      },
      {
        id: 'plank',
        label: 'Plank',
        subtitle: '20 seconds',
        kind: { type: 'timer', durationSecs: 20 },
      },
      {
        id: 'side-planks',
        label: 'Side Planks',
        subtitle: '20 sec right → rest → 20 sec left',
        kind: { type: 'two-phase-timer', durationSecs: 20, restSecs: 3 },
      },
    ],
  },
  {
    title: 'Band — Legs',
    emoji: '🦵',
    color: 'from-green-500/20 to-emerald-500/10 border-green-500/30',
    items: [
      {
        id: 'single-leg-hip',
        label: 'Single Leg — Hip Inwards',
        subtitle: '5 reps per side',
        kind: { type: 'checkbox' },
      },
      {
        id: 'lateral-walk',
        label: 'Lateral Walk',
        kind: { type: 'checkbox' },
      },
      {
        id: 'gate-opens',
        label: 'Gate Opens Forward',
        subtitle: '5 reps per side',
        kind: { type: 'checkbox' },
      },
    ],
  },
  {
    title: 'Band — Arms',
    emoji: '💪',
    color: 'from-purple-500/20 to-violet-500/10 border-purple-500/30',
    items: [
      {
        id: 'rows',
        label: 'Rows',
        subtitle: '5 reps',
        kind: { type: 'checkbox' },
      },
      {
        id: 'shoulders',
        label: 'Shoulders — Up / Down / In / Out',
        subtitle: '5 reps per side each',
        kind: { type: 'checkbox' },
      },
      {
        id: 'biceps',
        label: 'Biceps',
        subtitle: '5 reps',
        kind: { type: 'checkbox' },
      },
      {
        id: 'triceps',
        label: 'Triceps',
        subtitle: '5 reps per side',
        kind: { type: 'checkbox' },
      },
      {
        id: 'chest-flies',
        label: 'Chest Flies',
        subtitle: '5 reps',
        kind: { type: 'checkbox' },
      },
    ],
  },
]

const ALL_ITEMS = SECTIONS.flatMap((s) => s.items)
const TOTAL = ALL_ITEMS.length

// ─── Side-plank two-phase timer ───────────────────────────────────────────────

type Phase = 'right' | 'rest' | 'left' | 'done'

function SidePlankTimer({
  item,
  done,
  onDone,
}: {
  item: WarmupItem & { kind: { type: 'two-phase-timer'; durationSecs: number; restSecs: number } }
  done: boolean
  onDone: () => void
}) {
  const { durationSecs, restSecs } = item.kind
  const [phase, setPhase] = useState<Phase>('right')
  const [remaining, setRemaining] = useState(durationSecs)
  const [running, setRunning] = useState(false)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const countRef = useRef(durationSecs)   // imperative tick count – avoids stale closures
  const onDoneRef = useRef(onDone)
  useEffect(() => { onDoneRef.current = onDone }, [onDone])

  // runPhase lives in a ref so setTimeout callbacks always see the latest version.
  // Intentionally reassigned during render to capture the latest closure.
  const runPhaseRef = useRef<(p: Phase, dur: number) => void>(undefined)
  /* eslint-disable-next-line react-hooks/refs */
  runPhaseRef.current = (p: Phase, dur: number) => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
    countRef.current = dur
    setPhase(p)
    setRemaining(dur)
    setRunning(p !== 'done')

    intervalRef.current = setInterval(() => {
      countRef.current -= 1
      setRemaining(countRef.current)

      if (countRef.current <= 0) {
        clearInterval(intervalRef.current!)
        intervalRef.current = null
        setRunning(false)

        if (p === 'right') {
          playDing()
          // 800 ms so user sees 0:00 before rest label appears
          setTimeout(() => runPhaseRef.current!('rest', restSecs), 800)
        } else if (p === 'rest') {
          setTimeout(() => runPhaseRef.current!('left', durationSecs), 100)
        } else if (p === 'left') {
          playDing()
          setPhase('done')
          onDoneRef.current()
        }
      }
    }, 1000)
  }

  const handleReset = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
    countRef.current = durationSecs
    setPhase('right')
    setRemaining(durationSecs)
    setRunning(false)
  }, [durationSecs])

  // Cleanup on unmount
  useEffect(() => () => { if (intervalRef.current) clearInterval(intervalRef.current) }, [])

  const totalForPhase = phase === 'rest' ? restSecs : durationSecs
  const pct = ((totalForPhase - remaining) / totalForPhase) * 100
  const circumference = 2 * Math.PI * 38
  const mins = Math.floor(remaining / 60)
  const secs = remaining % 60

  const phaseLabel = phase === 'right' ? '🟢 Right Side' : phase === 'rest' ? '💤 Switch Sides' : phase === 'left' ? '🔵 Left Side' : '✅ Done'
  const phaseColor = phase === 'right' ? 'text-green-400' : phase === 'rest' ? 'text-amber-400' : phase === 'left' ? 'text-blue-400' : 'text-green-400'
  const ringColor = phase === 'right' ? 'text-green-400' : phase === 'rest' ? 'text-amber-400' : phase === 'left' ? 'text-blue-400' : 'text-green-400'

  return (
    <div className={`flex flex-col gap-3 items-center py-4 transition-opacity duration-300 ${done ? 'opacity-40' : ''}`}>
      {/* Phase indicator dots */}
      <div className="flex items-center gap-2 text-xs">
        <span className={`px-2 py-0.5 rounded-full font-medium ${phase === 'right' || phase === 'done' ? 'bg-green-500/20 text-green-400' : 'bg-white/5 text-muted-foreground'
          }`}>Right</span>
        <span className="text-muted-foreground">·</span>
        <span className={`px-2 py-0.5 rounded-full font-medium ${phase === 'rest' ? 'bg-amber-500/20 text-amber-400' : 'bg-white/5 text-muted-foreground'
          }`}>Rest</span>
        <span className="text-muted-foreground">·</span>
        <span className={`px-2 py-0.5 rounded-full font-medium ${phase === 'left' || phase === 'done' ? 'bg-blue-500/20 text-blue-400' : 'bg-white/5 text-muted-foreground'
          }`}>Left</span>
      </div>

      {/* Circular timer */}
      <div className="relative w-28 h-28">
        <svg className="w-full h-full -rotate-90" viewBox="0 0 88 88">
          <circle cx="44" cy="44" r="38" fill="none" stroke="currentColor" className="text-white/10" strokeWidth="6" />
          <circle
            cx="44" cy="44" r="38" fill="none" stroke="currentColor"
            className={done || phase === 'done' ? 'text-green-400' : ringColor}
            strokeWidth="6" strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference - (circumference * pct) / 100}
            style={{ transition: 'stroke-dashoffset 0.8s ease' }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={`text-2xl font-bold tabular-nums ${done || phase === 'done' ? 'text-green-400' : phaseColor}`}>
            {mins}:{secs.toString().padStart(2, '0')}
          </span>
        </div>
      </div>

      {/* Phase label */}
      <span className={`text-xs font-semibold ${phaseColor}`}>{phaseLabel}</span>

      {/* Controls */}
      {!done && phase !== 'done' && (
        <div className="flex gap-3">
          <button
            id={`timer-toggle-${item.id}`}
            onClick={() => {
              if (running) {
                if (intervalRef.current) {
                  clearInterval(intervalRef.current)
                  intervalRef.current = null
                }
                setRunning(false)
              } else {
                runPhaseRef.current!(phase as Exclude<Phase, 'done'>, countRef.current)
              }
            }}
            disabled={phase === 'rest'}
            className={`flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold transition-all
              ${phase === 'rest'
                ? 'bg-amber-500/20 text-amber-400 cursor-default'
                : running
                  ? 'bg-white/10 hover:bg-white/20 text-foreground'
                  : 'bg-blue-500 hover:bg-blue-400 text-white shadow-lg shadow-blue-500/30'
              }`}
          >
            {phase === 'rest' ? (
              <>💤 Switching…</>
            ) : running ? (
              <><Pause className="w-4 h-4" /> Pause</>
            ) : (
              <><Play className="w-4 h-4" /> {phase === 'right' && remaining === durationSecs ? 'Start' : 'Resume'}</>
            )}
          </button>
          <button
            id={`timer-reset-${item.id}`}
            onClick={handleReset}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full text-sm text-muted-foreground hover:text-foreground hover:bg-white/10 transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        </div>
      )}
    </div>
  )
}

// ─── Timer component ────────────────────────────────────────────────────────────

function TimerItem({
  item,
  done,
  onDone,
}: {
  item: WarmupItem & { kind: { type: 'timer'; durationSecs: number } }
  done: boolean
  onDone: () => void
}) {
  const { durationSecs } = item.kind
  const [remaining, setRemaining] = useState(durationSecs)
  const [running, setRunning] = useState(false)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const dingFired = useRef(false)

  const reset = useCallback(() => {
    if (intervalRef.current) clearInterval(intervalRef.current)
    setRunning(false)
    setRemaining(durationSecs)
    dingFired.current = false
  }, [durationSecs])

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
            onDone()
            return 0
          }
          return r - 1
        })
      }, 1000)
    } else {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [running, onDone])

  const mins = Math.floor(remaining / 60)
  const secs = remaining % 60
  const pct = ((durationSecs - remaining) / durationSecs) * 100

  const circumference = 2 * Math.PI * 38

  return (
    <div
      className={`flex flex-col gap-4 items-center py-4 transition-opacity duration-300 ${done ? 'opacity-40' : ''}`}
    >
      {/* Circular progress */}
      <div className="relative w-28 h-28">
        <svg className="w-full h-full -rotate-90" viewBox="0 0 88 88">
          <circle
            cx="44" cy="44" r="38"
            fill="none"
            stroke="currentColor"
            className="text-white/10"
            strokeWidth="6"
          />
          <circle
            cx="44" cy="44" r="38"
            fill="none"
            stroke="currentColor"
            className={done ? 'text-green-400' : remaining === 0 ? 'text-green-400' : 'text-blue-400'}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference - (circumference * pct) / 100}
            style={{ transition: 'stroke-dashoffset 0.8s ease' }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className={`text-2xl font-bold tabular-nums ${done ? 'text-green-400' : 'text-foreground'}`}>
            {mins}:{secs.toString().padStart(2, '0')}
          </span>
        </div>
      </div>

      {/* Controls */}
      {!done && (
        <div className="flex gap-3">
          <button
            id={`timer-toggle-${item.id}`}
            onClick={() => setRunning((r) => !r)}
            disabled={remaining === 0}
            className={`flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold transition-all
              ${remaining === 0
                ? 'bg-green-500/20 text-green-400 cursor-default'
                : running
                  ? 'bg-white/10 hover:bg-white/20 text-foreground'
                  : 'bg-blue-500 hover:bg-blue-400 text-white shadow-lg shadow-blue-500/30'
              }`}
          >
            {remaining === 0 ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : running ? (
              <><Pause className="w-4 h-4" /> Pause</>
            ) : (
              <><Play className="w-4 h-4" /> {remaining === durationSecs ? 'Start' : 'Resume'}</>
            )}
          </button>
          <button
            id={`timer-reset-${item.id}`}
            onClick={reset}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full text-sm text-muted-foreground hover:text-foreground hover:bg-white/10 transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        </div>
      )}
    </div>
  )
}

// ─── Main page ──────────────────────────────────────────────────────────────────

export default function WarmupPage() {
  // All sections except the first start collapsed
  const initialCollapsed = Object.fromEntries(
    SECTIONS.slice(1).map((s) => [s.title, true])
  )
  const [checked, setChecked] = useState<Record<string, boolean>>({})
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(initialCollapsed)

  const toggle = (id: string) =>
    setChecked((prev) => ({ ...prev, [id]: !prev[id] }))

  const toggleSection = (title: string) =>
    setCollapsed((prev) => ({ ...prev, [title]: !prev[title] }))

  const doneCount = Object.values(checked).filter(Boolean).length
  const progressPct = Math.round((doneCount / TOTAL) * 100)

  // Auto-open the next section when the current one is fully done: intentionally
  // derives collapsed state from the latest `checked` state.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    for (let i = 0; i < SECTIONS.length - 1; i++) {
      const section = SECTIONS[i]
      const next = SECTIONS[i + 1]
      const sectionDone = section.items.every((item) => checked[item.id])
      if (sectionDone) {
        setCollapsed((prev) => {
          // Only open if it was collapsed — don't flicker if already open
          if (prev[next.title] === false) return prev
          return { ...prev, [next.title]: false }
        })
      }
    }
  }, [checked])
  /* eslint-enable react-hooks/set-state-in-effect */

  const resetAll = () => {
    setChecked({})
    setCollapsed(initialCollapsed)
  }

  return (
    <div className="min-h-screen bg-background px-4 pt-6 pb-24 max-w-lg mx-auto">
      {/* Header */}
      <div className="mb-6">
        <div className="flex items-center justify-between mb-1">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">🎾 Tennis Warmup</h1>
            <p className="text-muted-foreground text-sm mt-0.5">Pre-match & practice routine</p>
          </div>
          <button
            id="warmup-reset-all"
            onClick={resetAll}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground px-3 py-1.5 rounded-full hover:bg-white/10 transition-all border border-border"
          >
            <RotateCcw className="w-3 h-3" /> Reset
          </button>
        </div>

        {/* Overall progress bar */}
        <div className="mt-4">
          <div className="flex justify-between text-xs text-muted-foreground mb-1.5">
            <span>{doneCount} / {TOTAL} complete</span>
            <span>{progressPct}%</span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-500 to-green-400 transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {progressPct === 100 && (
            <p className="text-center text-green-400 text-sm font-semibold mt-3 animate-pulse">
              ✅ All done — go crush it! 🎾
            </p>
          )}
        </div>
      </div>

      {/* Sections */}
      <div className="flex flex-col gap-4">
        {SECTIONS.map((section) => {
          const sectionDone = section.items.every((i) => checked[i.id])
          const isCollapsed = collapsed[section.title]

          return (
            <div
              key={section.title}
              className={`rounded-2xl border bg-gradient-to-br ${section.color} overflow-hidden transition-all duration-200`}
            >
              {/* Section header */}
              <button
                id={`section-toggle-${section.title.replace(/\s+/g, '-').toLowerCase()}`}
                className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-white/5 transition-colors"
                onClick={() => toggleSection(section.title)}
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-xl">{section.emoji}</span>
                  <span className="font-semibold text-base">{section.title}</span>
                  {sectionDone && (
                    <span className="text-xs bg-green-500/20 text-green-400 px-2 py-0.5 rounded-full font-medium">Done</span>
                  )}
                </div>
                {isCollapsed
                  ? <ChevronRight className="w-4 h-4 text-muted-foreground" />
                  : <ChevronDown className="w-4 h-4 text-muted-foreground" />
                }
              </button>

              {/* Section items */}
              {!isCollapsed && (
                <div className="px-4 pb-4 flex flex-col gap-0.5">
                  {section.items.map((item, idx) => {
                    const isDone = !!checked[item.id]
                    const isTimer = item.kind.type === 'timer' || item.kind.type === 'two-phase-timer'

                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl px-4 py-3 transition-all duration-200 ${isDone ? 'bg-white/5 opacity-60' : 'bg-white/5 hover:bg-white/8'
                          } ${idx > 0 ? 'mt-2' : ''}`}
                      >
                        <div className="flex items-start gap-3">
                          {/* Checkbox (only for checkbox-type) */}
                          {!isTimer && (
                            <button
                              id={`check-${item.id}`}
                              onClick={() => toggle(item.id)}
                              className="mt-0.5 flex-shrink-0 transition-transform active:scale-90"
                            >
                              {isDone
                                ? <CheckCircle2 className="w-5 h-5 text-green-400" />
                                : <Circle className="w-5 h-5 text-muted-foreground" />
                              }
                            </button>
                          )}
                          <div className="flex-1 min-w-0">
                            <p className={`text-sm font-medium leading-snug ${isDone ? 'line-through text-muted-foreground' : ''}`}>
                              {item.label}
                            </p>
                            {item.subtitle && (
                              <p className="text-xs text-muted-foreground mt-0.5">{item.subtitle}</p>
                            )}
                          </div>
                          {/* Timer icon badge */}
                          {isTimer && !isDone && (
                            <Timer className="w-4 h-4 text-muted-foreground flex-shrink-0 mt-0.5" />
                          )}
                          {isTimer && isDone && (
                            <CheckCircle2 className="w-5 h-5 text-green-400 flex-shrink-0 mt-0.5" />
                          )}
                        </div>

                        {/* Timer UI */}
                        {item.kind.type === 'timer' && (
                          <TimerItem
                            item={item as WarmupItem & { kind: { type: 'timer'; durationSecs: number } }}
                            done={isDone}
                            onDone={() => setChecked((prev) => ({ ...prev, [item.id]: true }))}
                          />
                        )}
                        {item.kind.type === 'two-phase-timer' && (
                          <SidePlankTimer
                            item={item as WarmupItem & { kind: { type: 'two-phase-timer'; durationSecs: number; restSecs: number } }}
                            done={isDone}
                            onDone={() => setChecked((prev) => ({ ...prev, [item.id]: true }))}
                          />
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

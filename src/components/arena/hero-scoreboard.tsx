import type { CSSProperties } from 'react'
import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import type { PlayerAccent, PlayerSide } from '@/utils/competition/types'

export type HeroScoreboardProps = {
    leftPoints: number
    rightPoints: number
    leftAccent: PlayerAccent
    rightAccent: PlayerAccent
    leftName: string
    rightName: string
    /** Last Week only: which side drops to 50% opacity. */
    loser?: PlayerSide | null
    /**
     * Feature 10's dopamine hook: count the left (viewer) side up from one
     * below on mount. Never the right side — the opponent's score did not
     * just change, so animating it would be counting up a number that never
     * moved.
     */
    animate?: boolean
    className?: string
}

function accentVars(accent: PlayerAccent): CSSProperties {
    return { '--arena-accent': `var(--arena-${accent})` } as CSSProperties
}

/**
 * The digits tick; the accessible name does not. A screen-reader user hears
 * the final score once, immediately — hearing "1, 2, 3, 4" would be worse
 * than useless. Hence aria-hidden on the animating digits and a visually
 * hidden live region (on the wrapper) carrying the real value.
 */
function Points({ side, value, animate }: { side: PlayerSide; value: number; animate: boolean }) {
    const [shown, setShown] = useState(animate ? Math.max(0, value - 1) : value)

    useEffect(() => {
        if (!animate) return
        const timer = window.setTimeout(() => setShown(value), 80)
        return () => window.clearTimeout(timer)
    }, [animate, value])

    return (
        <span
            data-testid={`hero-${side}-points`}
            data-counting={animate ? 'true' : undefined}
            aria-hidden="true"
            className={cn(
                'text-6xl leading-none font-black tracking-tighter text-[var(--arena-accent)] tabular-nums',
                animate && 'transition-transform duration-500 motion-reduce:transition-none',
            )}
        >
            {shown}
        </span>
    )
}

export function HeroScoreboard({
    leftPoints,
    rightPoints,
    leftAccent,
    rightAccent,
    leftName,
    rightName,
    loser = null,
    animate = false,
    className,
}: HeroScoreboardProps) {
    const sides = [
        { side: 'left' as PlayerSide, points: leftPoints, accent: leftAccent, name: leftName },
        { side: 'right' as PlayerSide, points: rightPoints, accent: rightAccent, name: rightName },
    ]
    const finalLabel = `${leftName} ${leftPoints}, ${rightName} ${rightPoints}`

    return (
        <div
            role="status"
            aria-label={finalLabel}
            className={cn('flex items-start justify-center gap-4', className)}
        >
            {/* Real text, not just the aria-label above: a live region's
                announced content comes from what's actually in the DOM, and
                it has to read the final score from the very first frame even
                though the digits below start one below it and count up. */}
            <span className="sr-only">{finalLabel}</span>
            {sides.map(({ side, points, accent, name }, index) => (
                <div key={side} className="contents">
                    {index === 1 && (
                        <span aria-hidden="true" className="pt-3 text-3xl font-extrabold text-muted-foreground">
                            &ndash;
                        </span>
                    )}
                    <div
                        data-testid={`hero-${side}`}
                        data-accent={accent}
                        data-desaturated={loser === side ? 'true' : undefined}
                        style={accentVars(accent)}
                        className={cn(
                            'flex min-w-20 flex-col items-center',
                            loser === side && 'opacity-50',
                        )}
                    >
                        <Points side={side} value={points} animate={side === 'left' && animate} />
                        <span
                            aria-hidden="true"
                            className="mt-2 max-w-24 truncate text-[0.625rem] font-bold tracking-widest text-muted-foreground uppercase"
                        >
                            {name}
                        </span>
                    </div>
                </div>
            ))}
        </div>
    )
}

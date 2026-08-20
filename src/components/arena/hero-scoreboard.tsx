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

/** How far below its resting place the digit sits while the count-up runs. */
const COUNT_UP_OFFSET = 'translateY(0.35em)'

/** Short enough that the whole celebration, slide included, stays under 1.2s. */
const COUNT_UP_DELAY_MS = 80

function accentVars(accent: PlayerAccent): CSSProperties {
    return { '--arena-accent': `var(--arena-${accent})` } as CSSProperties
}

/**
 * The digits tick; the accessible name does not. A screen-reader user hears
 * the final score once, immediately — hearing "1, 2, 3, 4" would be worse
 * than useless. Hence aria-hidden on the animating digits and a visually
 * hidden live region (on the wrapper) carrying the real value.
 *
 * The digit genuinely moves. An earlier draft carried `transition-transform`
 * while never setting a transform, so the class was inert and the count-up was
 * a bare digit swap 80ms in with the 500ms never spent. The incoming number
 * now slides up into place over that duration, which is what the class was
 * always promising.
 */
function Points({ side, value, animate }: { side: PlayerSide; value: number; animate: boolean }) {
    /**
     * State holds the animation PHASE, never a copy of `value`.
     *
     * A copy is what froze this component: `useState(value)` re-synced only
     * inside the `animate` branch, so every non-celebrating render returned
     * early and the digits stayed pinned at their mount value — permanently
     * on the right (opponent) side, which is never passed `animate`. New
     * points reach this component as a PROP change and never as a remount,
     * because arena-tabs keeps all three panels mounted and feeds This Week
     * from the realtime hook. `shown` is derived on every render instead, so
     * the prop is always the source of truth and the animation only chooses
     * how to get there.
     */
    const [counting, setCounting] = useState(animate)

    useEffect(() => {
        if (!animate) return
        const timer = window.setTimeout(() => setCounting(false), COUNT_UP_DELAY_MS)

        return () => window.clearTimeout(timer)
    }, [animate])

    const rising = animate && counting
    const shown = rising ? Math.max(0, value - 1) : value

    return (
        <span
            data-testid={`hero-${side}-points`}
            data-counting={animate ? 'true' : undefined}
            aria-hidden="true"
            // Transform only, and only while animating: a static board must not
            // carry an inline transform it never changes.
            style={animate ? { transform: rising ? COUNT_UP_OFFSET : 'translateY(0)' } : undefined}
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

    /**
     * A live region only while something is actually moving. Last Week shares
     * this component (last-week-panel.tsx) to render a finished, historical
     * score; an unconditional `role="status"` turned that static board into a
     * polite live region too, so a screen reader would announce a week that
     * ended days ago as if it had just changed. The static case keeps the
     * `role="img"` and label it has always had.
     */
    const live = animate

    return (
        <div
            role={live ? 'status' : 'img'}
            // Only the static case is named by a label. In the live case the
            // sr-only span below already names the region, and carrying both
            // makes several screen readers announce the score twice.
            aria-label={live ? undefined : finalLabel}
            className={cn('flex items-start justify-center gap-4', className)}
        >
            {/* Real text, not just an aria-label: a live region's announced
                content comes from what's actually in the DOM, and it has to
                read the final score from the very first frame even though the
                digits below start one below it and count up. */}
            {live && <span className="sr-only">{finalLabel}</span>}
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

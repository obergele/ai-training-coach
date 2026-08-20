import type { CSSProperties } from 'react'
import { useEffect, useState } from 'react'
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion'
import { cn } from '@/lib/utils'
import type { PlayerAccent } from '@/utils/competition/types'

export type TugOfWarBarProps = {
    /** Viewer-relative: -1 = left player dominant, 0 even, 1 = right dominant. */
    position: number
    leftAccent: PlayerAccent
    rightAccent: PlayerAccent
    /** Last Week: no transition, and show the starting centre line. */
    frozen?: boolean
    /** Tie condition secured: freeze at centre regardless of points. */
    tieSecured?: boolean
    desaturated?: boolean
    /**
     * Feature 10's dopamine hook: the position the bar held a moment ago —
     * the pre-log position, score minus the point just scored. When present,
     * the bar paints there for one frame and then transitions to `position`,
     * showing exactly the push this workout caused. Absent (the normal
     * case), the bar just paints at `position` with nothing to animate from.
     * Ignored under prefers-reduced-motion, which paints the final position
     * immediately.
     */
    animateFrom?: number
    className?: string
}

export function TugOfWarBar({
    position,
    leftAccent,
    rightAccent,
    frozen = false,
    tieSecured = false,
    desaturated = false,
    animateFrom,
    className,
}: TugOfWarBarProps) {
    const reducedMotion = usePrefersReducedMotion()

    /**
     * State holds the animation PHASE, never a copy of `position`.
     *
     * A copy is what froze this bar: `useState(animateFrom ?? position)`
     * re-synced only inside the animating branch, and `animateFrom` is
     * undefined on every ordinary render while `reducedMotion` is true for
     * those users always — so in both cases later `position` props never
     * reached the DOM. Points arrive here as a prop change and never as a
     * remount, because arena-tabs keeps all three panels mounted and feeds
     * This Week from the realtime hook, so a frozen copy meant an opponent's
     * workout moved the toast and not the bar.
     *
     * `pending` is true only for the single frame the bar spends painting the
     * pre-log position it is about to leave. Everything rendered below derives
     * from `position` otherwise.
     */
    const animating = animateFrom !== undefined && !reducedMotion
    const [pending, setPending] = useState(animating)

    useEffect(() => {
        if (!pending) return
        // Next frame, not this one: setting both values in the same paint gives
        // the browser no start state to interpolate from and the transition is
        // dropped silently.
        const frame = window.requestAnimationFrame(() => setPending(false))

        return () => window.cancelAnimationFrame(frame)
    }, [pending])

    const target = pending && animating ? animateFrom : position
    const safe = Number.isFinite(target) ? target : 0
    const clamped = Math.min(1, Math.max(-1, safe))
    const effective = tieSecured ? 0 : clamped

    /**
     * The fill is one permanently-mounted span covering the whole bar, scaled
     * down about its centre. Two things follow from that, and both are fixes.
     *
     * It animates `transform`, never `width`. Width is a layout property, and
     * this is the wave's headline 500ms animation on a 360px phone one frame
     * after a navigation — exactly what the "transform and opacity only"
     * constraint exists to keep off the layout path.
     *
     * And it is never conditionally rendered. The span used to appear only
     * when it had width, so the two most emotional celebrations — the week's
     * first workout (0-0 → 1-0) and any tie-break (2-2 → 3-2) — started from a
     * position of 0 with no span in the DOM at all. A freshly inserted element
     * has no previous computed value to interpolate from, so the bar popped
     * instead of sliding, and making a tie (2-3 → 3-3) removed the span
     * outright rather than shrinking it back to centre.
     *
     * The bar is symmetric about the centre, so a full 1.0 covers half of it:
     * `scale` is the fraction of the FULL width the fill occupies. Scaling
     * about the centre leaves the fill straddling the centre line, so the
     * translate — half the scaled width, in the dominant player's direction —
     * pushes its inner edge back onto that line and it reads as growing
     * outward from centre.
     */
    const scale = Math.abs(effective) / 2
    const side = effective < 0 ? 'left' : 'right'
    const accent = side === 'left' ? leftAccent : rightAccent
    const offsetPercent = (side === 'left' ? -scale : scale) * 50

    // Custom properties are not part of CSSProperties, hence the cast. Setting
    // the accent this way, like the other three components, keeps the theming
    // pattern shared across the kit instead of hardcoding the colour here.
    const fillStyle = {
        transform: `translateX(${offsetPercent}%) scaleX(${scale})`,
        '--arena-accent': `var(--arena-${accent})`,
    } as CSSProperties

    return (
        <div
            data-testid="tug-bar"
            data-frozen={frozen ? 'true' : undefined}
            data-tie-secured={tieSecured ? 'true' : undefined}
            data-desaturated={desaturated ? 'true' : undefined}
            className={cn(
                'relative h-3 w-full overflow-hidden rounded-sm bg-secondary',
                desaturated && 'opacity-50',
                className,
            )}
        >
            <span
                data-testid="tug-fill"
                data-side={side}
                data-accent={accent}
                style={fillStyle}
                className={cn(
                    'absolute inset-0 block origin-center rounded-sm bg-[var(--arena-accent)]',
                    !frozen && 'transition-transform duration-500 motion-reduce:transition-none',
                )}
            />

            {frozen && (
                <span
                    data-testid="tug-centre-line"
                    className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-foreground/60"
                />
            )}
        </div>
    )
}

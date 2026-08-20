import type { CSSProperties } from 'react'
import { useEffect, useState } from 'react'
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
    const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches

    /**
     * The bar animates by transitioning `width`, which it has always done. What
     * it never had was a previous value: `position` arrives on the server prop,
     * so on a fresh page load the fill paints at its final width and there is
     * nothing to move from. `animateFrom` supplies that previous value for one
     * frame — skipped under reduced motion, which paints `position` straight away.
     */
    const [shown, setShown] = useState(reducedMotion ? position : (animateFrom ?? position))

    useEffect(() => {
        if (animateFrom === undefined || reducedMotion) return
        // Next frame, not this one: setting both values in the same paint gives
        // the browser no start state to interpolate from and the transition is
        // dropped silently.
        const frame = window.requestAnimationFrame(() => setShown(position))
        return () => window.cancelAnimationFrame(frame)
    }, [animateFrom, position, reducedMotion])

    const safe = Number.isFinite(shown) ? shown : 0
    const clamped = Math.min(1, Math.max(-1, safe))
    const effective = tieSecured ? 0 : clamped

    // The bar is symmetric about the centre, so a full 1.0 fills half its width.
    const widthPercent = Math.abs(effective) * 50
    const side = effective < 0 ? 'left' : 'right'
    const accent = side === 'left' ? leftAccent : rightAccent

    // Custom properties are not part of CSSProperties, hence the cast. Setting
    // the accent this way, like the other three components, keeps the theming
    // pattern shared across the kit instead of hardcoding the colour here.
    // (A conditional spread here would infer a union type that `as
    // CSSProperties` cannot reconcile, so both keys are always present and
    // the inactive one is left undefined, which renders nothing.)
    const fillStyle = {
        width: `${widthPercent}%`,
        '--arena-accent': `var(--arena-${accent})`,
        right: side === 'left' ? '50%' : undefined,
        left: side === 'right' ? '50%' : undefined,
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
            {widthPercent > 0 && (
                <span
                    data-testid="tug-fill"
                    data-side={side}
                    data-accent={accent}
                    style={fillStyle}
                    className={cn(
                        'absolute inset-y-0 block rounded-sm bg-[var(--arena-accent)]',
                        !frozen && 'transition-[width] duration-500 motion-reduce:transition-none',
                    )}
                />
            )}

            {frozen && (
                <span
                    data-testid="tug-centre-line"
                    className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-foreground/60"
                />
            )}
        </div>
    )
}

import type { CSSProperties } from 'react'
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
    className?: string
}

export function TugOfWarBar({
    position,
    leftAccent,
    rightAccent,
    frozen = false,
    tieSecured = false,
    desaturated = false,
    className,
}: TugOfWarBarProps) {
    const safe = Number.isFinite(position) ? position : 0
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

import type { CSSProperties } from 'react'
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
    className?: string
}

function accentVars(accent: PlayerAccent): CSSProperties {
    return { '--arena-accent': `var(--arena-${accent})` } as CSSProperties
}

export function HeroScoreboard({
    leftPoints,
    rightPoints,
    leftAccent,
    rightAccent,
    leftName,
    rightName,
    loser = null,
    className,
}: HeroScoreboardProps) {
    const sides = [
        { side: 'left' as PlayerSide, points: leftPoints, accent: leftAccent, name: leftName },
        { side: 'right' as PlayerSide, points: rightPoints, accent: rightAccent, name: rightName },
    ]

    return (
        <div
            role="img"
            aria-label={`${leftName} ${leftPoints}, ${rightName} ${rightPoints}`}
            className={cn('flex items-start justify-center gap-4', className)}
        >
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
                        <span
                            data-testid={`hero-${side}-points`}
                            aria-hidden="true"
                            className="text-6xl leading-none font-black tracking-tighter text-[var(--arena-accent)] tabular-nums"
                        >
                            {points}
                        </span>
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

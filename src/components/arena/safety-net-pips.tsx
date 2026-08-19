import type { CSSProperties } from 'react'
import { ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PlayerAccent } from '@/utils/competition/types'

export type SafetyNetPipsProps = {
    runCount: number
    gymCount: number
    runTarget: number
    gymTarget: number
    /** The tie condition is a floor: >= runTarget runs AND >= gymTarget gyms. */
    secured: boolean
    accent: PlayerAccent
    desaturated?: boolean
    className?: string
}

export function SafetyNetPips({
    runCount,
    gymCount,
    runTarget,
    gymTarget,
    secured,
    accent,
    desaturated = false,
    className,
}: SafetyNetPipsProps) {
    const accentVars = { '--arena-accent': `var(--arena-${accent})` } as CSSProperties

    const wrapperClass = cn('flex items-center gap-2', desaturated && 'opacity-50', className)

    if (secured) {
        return (
            <div
                data-testid="safety-net"
                data-secured="true"
                data-accent={accent}
                data-desaturated={desaturated ? 'true' : undefined}
                style={accentVars}
                className={wrapperClass}
            >
                <span
                    data-testid="safety-shield"
                    role="img"
                    aria-label="Tie secured"
                    className="text-[var(--arena-accent)] drop-shadow-[0_0_6px_var(--arena-accent)]"
                >
                    <ShieldCheck className="h-6 w-6" aria-hidden="true" />
                </span>
            </div>
        )
    }

    const pips = [
        ...Array.from({ length: runTarget }, (_, i) => ({ key: `run-${i}`, filled: i < runCount })),
        ...Array.from({ length: gymTarget }, (_, i) => ({ key: `gym-${i}`, filled: i < gymCount })),
    ]

    const label =
        `${Math.min(runCount, runTarget)} of ${runTarget} runs, ` +
        `${Math.min(gymCount, gymTarget)} of ${gymTarget} gym`

    return (
        <div
            data-testid="safety-net"
            data-secured="false"
            data-accent={accent}
            data-desaturated={desaturated ? 'true' : undefined}
            style={accentVars}
            className={wrapperClass}
            role="img"
            aria-label={label}
        >
            {pips.map(({ key, filled }) => (
                <span
                    key={key}
                    data-testid="safety-pip"
                    data-filled={filled ? 'true' : 'false'}
                    className={cn(
                        'h-3 w-3 rounded-full border-2 border-[var(--arena-accent)]',
                        filled && 'bg-[var(--arena-accent)]',
                    )}
                />
            ))}
        </div>
    )
}

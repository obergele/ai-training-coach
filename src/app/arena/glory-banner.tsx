import type { WeekOutcome } from '@/utils/competition/types'

/**
 * Spec §4.B: replaces the countdown with a verdict. It is the loudest element
 * on the screen and it is also the panel's accessible heading — desaturation
 * is a colour-only signal, so the words here are the only thing that tells a
 * screen-reader user who won.
 */

export type GloryBannerProps = {
    outcome: WeekOutcome
    isoWeek: number
    /** Null unless the outcome is p1 or p2. Never derived from an email. */
    winnerName: string | null
}

export function bannerText(
    outcome: WeekOutcome,
    isoWeek: number,
    winnerName: string | null,
): string {
    switch (outcome) {
        case 'p1':
        case 'p2':
            // Truthiness, not `??`: an empty display name is as unusable as a
            // missing one, and `??` would let it through as a blank line.
            return `${winnerName || 'WINNER'} WINS WEEK ${isoWeek}`.toUpperCase()
        case 'draw':
            return 'DRAW'
        case 'tie-condition':
            return 'WEEK TIED'
        // Nobody trained. Not a draw: resolveOutcome() maps 0-0 here before it
        // can reach the draw branch, and the year grid blacks the same week
        // out rather than showing a contested result.
        case 'empty':
            return 'NO CONTEST'
        // Unreachable for a finished week; a defensive branch so the switch is
        // exhaustive and TypeScript can prove the return type.
        case 'in-progress':
            return `WEEK ${isoWeek}`
    }
}

export function GloryBanner({ outcome, isoWeek, winnerName }: GloryBannerProps) {
    const text = bannerText(outcome, isoWeek, winnerName)
    // Same test bannerText applies, so the two cannot disagree and render a
    // visible-but-blank name line.
    const hasWinner = (outcome === 'p1' || outcome === 'p2') && Boolean(winnerName)

    return (
        <h2 data-testid="glory-banner" aria-label={text} className="text-center">
            {hasWinner ? (
                <>
                    <span
                        data-testid="glory-name"
                        className="block truncate text-3xl leading-none font-black tracking-tight uppercase"
                    >
                        {winnerName}
                    </span>
                    <span className="mt-1 block text-lg font-black tracking-widest uppercase">
                        WINS WEEK {isoWeek}
                    </span>
                </>
            ) : (
                <span className="block text-3xl leading-none font-black tracking-tight uppercase">
                    {text}
                </span>
            )}
        </h2>
    )
}

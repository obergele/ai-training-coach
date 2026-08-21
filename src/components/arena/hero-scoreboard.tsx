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
     * Which side counts up from one below on mount, or null for a static
     * board.
     *
     * Wave 5 wrote this as a boolean meaning "animate the left side",
     * because the only celebration then was the viewer's own workout and
     * the viewer is always on the left. Feature 12 added a second one —
     * tapping a push notification, which is only ever about the OPPONENT.
     * Animating the viewer's own digit for a point they did not score is a
     * false statement about who trained, not a cosmetic mismatch. So the
     * prop names a side rather than assuming one.
     *
     * See src/app/arena/celebrate-mode.ts for what chooses it.
     */
    animate?: PlayerSide | null
    className?: string
}

/** How far below its resting place the digit sits while the count-up runs. */
const COUNT_UP_OFFSET = 'translateY(0.35em)'

/** Short enough that the whole celebration, slide included, stays under 1.2s. */
const COUNT_UP_DELAY_MS = 80

/**
 * The digit's `duration-500`, as a number. Tailwind needs the class name
 * literal, so the value lives in two places and they move together.
 */
const COUNT_UP_DURATION_MS = 500

/**
 * How long the board stays a live region.
 *
 * Deliberately longer than the count-up, which is over at 580ms: a polite
 * region whose content is removed a couple of hundred ms after it was queued
 * is dropped outright by some screen readers. Held instead to the end of the
 * ~1.2s the whole celebration choreography runs to — one extra beat before the
 * board reverts to a static image costs nothing. The floor keeps that ordering
 * true if either count-up constant is ever raised past it.
 */
const LIVE_REGION_MS = Math.max(1_200, COUNT_UP_DELAY_MS + COUNT_UP_DURATION_MS)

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
     * on whichever side was not celebrating, which before Wave 6 was always
     * the right one, since `animate` was hardcoded to the left. New
     * points reach this component as a PROP change and never as a remount,
     * because arena-tabs keeps all three panels mounted and feeds This Week
     * from the realtime hook. `shown` is derived on every render instead, so
     * the prop is always the source of truth and the animation only chooses
     * how to get there.
     */
    const [counting, setCounting] = useState(animate)

    useEffect(() => {
        if (!animate) return

        /**
         * START the count-up here, not only end it.
         *
         * On a server-rendered load `animate` arrives false — the panel above
         * cannot know the motion preference until after hydration — and flips
         * true a render later. A `counting` that only ever initialised from
         * useState had already settled on false by then, so the digit sat at
         * its final value and the count-up never ran. That is precisely how
         * feature 12's push deep link shipped animating nothing.
         *
         * On the client-side-navigation path this is a no-op: `counting` is
         * already true from the initialiser and React bails out of the
         * identical update.
         */
        /* eslint-disable-next-line react-hooks/set-state-in-effect */
        setCounting(true)

        const timer = window.setTimeout(() => setCounting(false), COUNT_UP_DELAY_MS)

        return () => window.clearTimeout(timer)
    }, [animate])

    const rising = animate && counting
    const shown = rising ? Math.max(0, value - 1) : value

    return (
        <span
            data-testid={`hero-${side}-points`}
            // Marks the side the celebration is playing on, for as long as
            // this-week-panel's latch holds `animate` true — which is the
            // panel's whole lifetime. Named for the side, not the phase: the
            // ~580ms rising phase is `rising` above and is not exposed.
            data-celebrating={animate ? 'true' : undefined}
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
    animate = null,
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
     *
     * `animate` cannot answer "is something moving" on its own, which is what
     * this used to be: this-week-panel latches `celebrating` into state on
     * mount and never clears it — deliberately, see its comment — so the prop
     * stays true for the panel's whole lifetime. The hero therefore stayed
     * `role="status"` with an sr-only score for the rest of the session, and
     * every later change to it, an opponent's realtime event above all, was
     * announced twice: once here and once by ArenaToastStack's "The score is
     * now 3-2". So the window is timed here rather than inherited.
     *
     * Started from the prop and only ever cleared, exactly like `counting`
     * above: a board that mounts static never becomes live, and one that
     * mounts celebrating goes static once and stays there.
     */
    const [live, setLive] = useState(animate !== null)

    useEffect(() => {
        if (!animate) return

        // Opened here as well as closed, for the same reason `counting` is
        // above: on a server-rendered load `animate` turns on a render after
        // mount, and a board that could only ever go live at mount would
        // announce nothing for a celebration arriving by deep link.
        /* eslint-disable-next-line react-hooks/set-state-in-effect */
        setLive(true)

        const timer = window.setTimeout(() => setLive(false), LIVE_REGION_MS)

        return () => window.clearTimeout(timer)
    }, [animate])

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
                        <Points side={side} value={points} animate={animate === side} />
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

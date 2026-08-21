/**
 * The Arena's celebration vocabulary, mirroring arena-tab.ts: both the server
 * page and the client panels read it, so it lives beside them rather than
 * inside page.tsx where it started.
 *
 * Two modes, because a celebration is a claim about WHO scored:
 *
 *   'self'     - the viewer just logged a workout. src/app/log/actions.ts
 *                appends `?celebrate=1` for exactly this case, and
 *                this-week-panel reconstructs the previous score by removing a
 *                point from the VIEWER's slot.
 *   'opponent' - the viewer tapped a push notification about the other player.
 *                Feature 12's deep link. The point comes off the OTHER slot,
 *                and the count-up plays on the opponent's side.
 *
 * `'1'` is preserved as the wire value for 'self' so no existing redirect has
 * to change. The wire value for 'opponent' is the word, because nothing was
 * already sending it and `celebrate=2` would be unreadable.
 */
export const CELEBRATE_MODES = ['self', 'opponent'] as const

export type CelebrateMode = (typeof CELEBRATE_MODES)[number]

/**
 * Validates the `?celebrate=` query parameter. Compared, never rendered, so no
 * value a stranger puts in the URL reaches the DOM. Accepts `string[]` because
 * Next hands back an array when a query key repeats; the first entry wins.
 */
export function parseCelebrate(value: string | string[] | undefined): CelebrateMode | null {
    const first = Array.isArray(value) ? value[0] : value

    if (first === '1') return 'self'
    if (first === 'opponent') return 'opponent'

    return null
}

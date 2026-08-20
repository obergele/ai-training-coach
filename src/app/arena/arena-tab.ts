/**
 * The Arena's tab vocabulary. Owned by neither Wave 3 track: both the server
 * page and the client tab container read it, so it is frozen in the seed
 * commit and neither track edits it.
 */
export const ARENA_TABS = ['last-week', 'this-week', 'all-time'] as const

export type ArenaTab = (typeof ARENA_TABS)[number]

export const DEFAULT_ARENA_TAB: ArenaTab = 'this-week'

/**
 * Validates the `?tab=` query parameter. Accepts `string[]` because Next
 * hands back an array when a query key repeats — never a valid tab, so it
 * falls back like any other bad input.
 */
export function parseArenaTab(value: string | string[] | undefined): ArenaTab {
    return ARENA_TABS.find((tab) => tab === value) ?? DEFAULT_ARENA_TAB
}

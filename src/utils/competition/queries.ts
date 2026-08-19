import { createClient } from '@/utils/supabase/server'
import {
    buildWeekScore,
    buildYearGrid,
    toContext,
    type MemberRow,
    type WeekCountRow,
    type YearCountRow,
} from './compose'
import type { CompetitionContext, WeekScore, YearGrid } from './types'
import { getCompetitionWeek } from './week'

/** What `createClient()` resolves to — one client, reused for both RPC calls a loader makes. */
type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>

/**
 * Server-only. Every Arena screen reaches its opponent's data through these
 * four functions and through nothing else.
 *
 * Each returns null on any failure rather than throwing: a screen that cannot
 * read the competition renders an empty state, it does not crash. Every RPC
 * result is checked for `error` before its `data` is used.
 *
 * Two round trips per screen is deliberate. The context RPC is what supplies
 * the competition id, and passing that id explicitly is what makes the
 * membership check in each aggregate function the authorization boundary.
 * Both round trips share the one Supabase client `createClient()` builds for
 * the loader — a second client would be redundant, not safer.
 *
 * Each exported loader reads the clock exactly once, into a `now` that is
 * then threaded down as a parameter rather than re-read. `compose.ts` takes
 * `now` as a parameter for the same reason: a loader that read the clock
 * twice (once to resolve "the current week", once inside `isWeekComplete`)
 * could straddle a clock boundary — most concretely Sunday midnight — and
 * have its two reads disagree about which week is current, scoring the
 * just-requested week as finished when it was still in progress when asked.
 */
async function loadMembers(supabase: SupabaseServerClient): Promise<MemberRow[] | null> {
    const { data, error } = await supabase.rpc('get_my_competition')

    if (error) {
        console.error('Failed to load competition:', error.message)
        return null
    }

    return (data ?? []) as MemberRow[]
}

async function loadContext(
    supabase: SupabaseServerClient,
): Promise<{ members: MemberRow[]; context: CompetitionContext } | null> {
    const members = await loadMembers(supabase)
    if (!members) return null

    const context = toContext(members)
    if (!context) return null

    return { members, context }
}

export async function loadMyCompetition(): Promise<CompetitionContext | null> {
    const supabase = await createClient()

    return (await loadContext(supabase))?.context ?? null
}

async function weekScoreFor(
    supabase: SupabaseServerClient,
    members: MemberRow[],
    context: CompetitionContext,
    isoYear: number,
    isoWeek: number,
    now: Date,
): Promise<WeekScore | null> {
    const { data, error } = await supabase.rpc('get_competition_week', {
        p_competition_id: context.competitionId,
        p_iso_year: isoYear,
        p_iso_week: isoWeek,
    })

    if (error) {
        console.error('Failed to load competition week:', error.message)
        return null
    }

    return buildWeekScore(members, (data ?? []) as WeekCountRow[], isoYear, isoWeek, now)
}

export async function loadWeekScore(isoYear: number, isoWeek: number): Promise<WeekScore | null> {
    const supabase = await createClient()
    const now = new Date()

    const loaded = await loadContext(supabase)
    if (!loaded) return null

    return weekScoreFor(supabase, loaded.members, loaded.context, isoYear, isoWeek, now)
}

export async function loadCurrentWeekScore(): Promise<WeekScore | null> {
    const supabase = await createClient()
    const now = new Date()

    const loaded = await loadContext(supabase)
    if (!loaded) return null

    const { isoYear, isoWeek } = getCompetitionWeek(now, loaded.context.timezone)

    return weekScoreFor(supabase, loaded.members, loaded.context, isoYear, isoWeek, now)
}

export async function loadYearGrid(isoYear: number): Promise<YearGrid | null> {
    const supabase = await createClient()
    const now = new Date()

    const loaded = await loadContext(supabase)
    if (!loaded) return null

    const { data, error } = await supabase.rpc('get_competition_year', {
        p_competition_id: loaded.context.competitionId,
        p_iso_year: isoYear,
    })

    if (error) {
        console.error('Failed to load competition year:', error.message)
        return null
    }

    return buildYearGrid(loaded.members, (data ?? []) as YearCountRow[], isoYear, now)
}

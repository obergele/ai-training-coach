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
 */
async function loadMembers(): Promise<MemberRow[] | null> {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('get_my_competition')

    if (error) {
        console.error('Failed to load competition:', error.message)
        return null
    }

    return (data ?? []) as MemberRow[]
}

async function loadContext(): Promise<{ members: MemberRow[]; context: CompetitionContext } | null> {
    const members = await loadMembers()
    if (!members) return null

    const context = toContext(members)
    if (!context) return null

    return { members, context }
}

export async function loadMyCompetition(): Promise<CompetitionContext | null> {
    return (await loadContext())?.context ?? null
}

async function weekScoreFor(
    members: MemberRow[],
    context: CompetitionContext,
    isoYear: number,
    isoWeek: number,
): Promise<WeekScore | null> {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('get_competition_week', {
        p_competition_id: context.competitionId,
        p_iso_year: isoYear,
        p_iso_week: isoWeek,
    })

    if (error) {
        console.error('Failed to load competition week:', error.message)
        return null
    }

    return buildWeekScore(members, (data ?? []) as WeekCountRow[], isoYear, isoWeek, new Date())
}

export async function loadWeekScore(isoYear: number, isoWeek: number): Promise<WeekScore | null> {
    const loaded = await loadContext()
    if (!loaded) return null

    return weekScoreFor(loaded.members, loaded.context, isoYear, isoWeek)
}

export async function loadCurrentWeekScore(): Promise<WeekScore | null> {
    const loaded = await loadContext()
    if (!loaded) return null

    const { isoYear, isoWeek } = getCompetitionWeek(new Date(), loaded.context.timezone)

    return weekScoreFor(loaded.members, loaded.context, isoYear, isoWeek)
}

export async function loadYearGrid(isoYear: number): Promise<YearGrid | null> {
    const loaded = await loadContext()
    if (!loaded) return null

    const supabase = await createClient()
    const { data, error } = await supabase.rpc('get_competition_year', {
        p_competition_id: loaded.context.competitionId,
        p_iso_year: isoYear,
    })

    if (error) {
        console.error('Failed to load competition year:', error.message)
        return null
    }

    return buildYearGrid(loaded.members, (data ?? []) as YearCountRow[], isoYear, new Date())
}

'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { getMyTier } from '@/utils/profile/get-tier'
import { parseISO, getISOWeek, getISOWeekYear } from 'date-fns'
import { loadMyCompetition } from '@/utils/competition/queries'
import { getCompetitionWeek } from '@/utils/competition/week'

type SessionInput = {
    activity_type_id: string
    date: string
    time?: string
    duration_minutes?: number
    distance_km?: number | null
    aerobic_te?: number | null
    anaerobic_te?: number | null
    load?: number
}

type WeightLogInput = {
    date: string
    weight_kg: number
    muscle_mass_kg?: number | null
    body_fat_mass_kg?: number | null
}

const ARENA_THIS_WEEK = '/arena?tab=this-week'

/**
 * Where to send the user after a successful log, or undefined to leave the
 * existing /history behaviour alone.
 *
 * A session that did not change This Week opens the Arena WITHOUT the
 * celebration: nothing on that screen moved, and an animation over an
 * unchanged screen reads as a bug. Suppressing the redirect entirely instead
 * would make the destination depend on the form's contents, which nobody could
 * predict. Three ways a session fails to change it:
 *
 * - It is dated outside the current week, which is the week This Week renders.
 * - It is dated before the competition's `started_on`. That floor can fall
 *   mid-week, so this is a separate question from the one above, and it is the
 *   question every scoring path actually asks: the event trigger and all three
 *   week/year RPCs join on `s.date >= c.started_on`. A session below the
 *   floor is not part of the competition and scores nothing.
 * - Its activity type does not score. `scores_points = false` — "Sick" is the
 *   documented case — makes buildDayEntries skip the row entirely, so the
 *   points total does not move. Without this check a Sick day celebrated a
 *   point that was never scored: the hero counted up from `points - 1` and the
 *   bar swept in from a position that had never existed.
 *
 * The last two are the same failure by different routes, which is why the floor
 * is checked here and not left to the week gate to approximate.
 *
 * `parseISO` and not `new Date(date)`: the bare 'yyyy-MM-dd' form parses as
 * UTC midnight, which is the previous day in any negative-offset zone.
 *
 * Every failure to answer degrades to "no celebration", deliberately.
 * `loadMyCompetition` returns null for a real query error as well as for a
 * non-competing user, and the scores_points lookup below treats an error or a
 * missing row the same way, so a blip sends a competitor to /history or to a
 * quiet Arena rather than showing them a celebration that might be a lie. The
 * alternative — surfacing the error — would fail a log that actually
 * succeeded.
 */
async function arenaRedirectFor(
    supabase: Awaited<ReturnType<typeof createClient>>,
    activityTypeId: string,
    date: string,
): Promise<string | undefined> {
    const competition = await loadMyCompetition()
    if (!competition) return undefined

    const current = getCompetitionWeek(new Date(), competition.timezone)
    const logged = parseISO(date)
    const isCurrentWeek =
        getISOWeekYear(logged) === current.isoYear && getISOWeek(logged) === current.isoWeek

    if (!isCurrentWeek) return ARENA_THIS_WEEK

    // Both sides are 'yyyy-MM-dd', so a plain string compare IS the calendar
    // compare — the same one queries.ts:224 makes against this field, and the
    // same `>=` the SQL floors use, so the opening day itself still celebrates.
    if (date < competition.startedOn) return ARENA_THIS_WEEK

    const { data } = await supabase
        .from('activity_types')
        .select('scores_points')
        .eq('id', activityTypeId)
        .maybeSingle()

    return data?.scores_points ? `${ARENA_THIS_WEEK}&celebrate=1` : ARENA_THIS_WEEK
}

export async function addSession(data: SessionInput) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const { error } = await supabase.from('sessions').insert({
        user_id: userData.user.id,
        activity_type_id: data.activity_type_id,
        date: data.date,
        time: data.time,
        duration_minutes: data.duration_minutes,
        distance_km: data.distance_km ?? null,
        aerobic_te: data.aerobic_te ?? null,
        anaerobic_te: data.anaerobic_te ?? null,
        load: data.load,
    })

    if (error) return { error: error.message }

    revalidatePath('/history')
    revalidatePath('/goals')
    revalidatePath('/arena')

    return {
        success: true,
        redirectTo: await arenaRedirectFor(supabase, data.activity_type_id, data.date),
    }
}

export async function addWeightLog(data: WeightLogInput) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    // A Server Action POSTs to its own page path — /log — which is on the
    // competitor allow-list, so the middleware gate never sees it. Hiding the
    // form in page.tsx is presentation; this is the enforcement.
    if ((await getMyTier()) !== 'full') return { error: 'Weight logging is not available for your account' }

    const { error } = await supabase.from('weight_logs').insert({
        user_id: userData.user.id,
        date: data.date,
        weight_kg: data.weight_kg,
        muscle_mass_kg: data.muscle_mass_kg,
        body_fat_mass_kg: data.body_fat_mass_kg,
    })

    if (error) return { error: error.message }

    revalidatePath('/goals')
    return { success: true }
}

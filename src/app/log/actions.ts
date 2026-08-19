'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { getMyTier } from '@/utils/profile/get-tier'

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
    revalidatePath('/stats')
    return { success: true }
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

'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'

export async function addSession(data: any) {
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

export async function addWeightLog(data: any) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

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

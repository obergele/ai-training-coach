'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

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

export async function updateSession(id: string, data: SessionInput) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const { error } = await supabase
        .from('sessions')
        .update({
            activity_type_id: data.activity_type_id,
            date: data.date,
            time: data.time,
            duration_minutes: data.duration_minutes,
            distance_km: data.distance_km ?? null,
            aerobic_te: data.aerobic_te ?? null,
            anaerobic_te: data.anaerobic_te ?? null,
            load: data.load,
        })
        .eq('id', id)
        .eq('user_id', userData.user.id)

    if (error) return { error: error.message }

    revalidatePath('/history')
    revalidatePath('/goals')
    return {}
}

export async function deleteSession(id: string) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const { error } = await supabase
        .from('sessions')
        .delete()
        .eq('id', id)
        .eq('user_id', userData.user.id)

    if (error) return { error: error.message }

    revalidatePath('/history')
    revalidatePath('/goals')
    redirect('/history')
}

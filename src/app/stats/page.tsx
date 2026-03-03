import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { StatsDashboard } from './stats-dashboard'

export default async function StatsPage() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        redirect('/login')
    }

    // Fetch all sessions and join activity types
    const { data: sessions } = await supabase
        .from('sessions')
        .select(`
      *,
      activity_type:activity_types(name)
    `)
        .eq('user_id', userData.user.id)
        .order('date', { ascending: true }) // chronological for charts

    return (
        <div className="p-4 max-w-lg mx-auto pb-24 space-y-6">
            <h1 className="text-2xl font-bold tracking-tight">Analytics</h1>
            <StatsDashboard sessions={sessions || []} />
        </div>
    )
}

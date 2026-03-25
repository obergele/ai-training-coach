import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { HistoryList } from './history-list'

export default async function HistoryPage() {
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
        .order('date', { ascending: false })
        .order('time', { ascending: false })

    // Fetch weekly goals
    const { data: weeklyGoals } = await supabase
        .from('weekly_goals')
        .select('*')
        .eq('user_id', userData.user.id)

    return (
        <div className="p-4 max-w-lg mx-auto pb-24">
            <h1 className="text-2xl font-bold mb-6 tracking-tight">History</h1>
            <HistoryList sessions={sessions || []} weeklyGoals={weeklyGoals || []} />
        </div>
    )
}

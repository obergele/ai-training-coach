import { createClient } from '@/utils/supabase/server'
import { ActivityForm } from '@/components/activity-form'
import { addSession } from './actions'
import { redirect } from 'next/navigation'

export default async function LogPage() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        redirect('/login')
    }

    const { data: activityTypes } = await supabase
        .from('activity_types')
        .select('*')
        .eq('user_id', userData.user.id)
        .order('name')

    return (
        <div className="p-4 max-w-lg mx-auto pb-24">
            <h1 className="text-2xl font-bold mb-6 tracking-tight">Log Session</h1>
            <ActivityForm activityTypes={activityTypes || []} onSubmitAction={addSession} />
        </div>
    )
}

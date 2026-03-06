import { createClient } from '@/utils/supabase/server'
import { ActivityForm } from '@/components/activity-form'
import { WeightForm } from '@/components/weight-form'
import { addSession, addWeightLog } from './actions'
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
        <div className="p-4 max-w-lg mx-auto pb-24 space-y-8">
            <div className="space-y-6">
                <h1 className="text-2xl font-bold tracking-tight">Log Session</h1>
                <ActivityForm activityTypes={activityTypes || []} onSubmitAction={addSession} />
            </div>

            <div className="space-y-6 border-t pt-8">
                <WeightForm onSubmitAction={addWeightLog} />
            </div>
        </div>
    )
}

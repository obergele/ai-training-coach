import { createClient } from '@/utils/supabase/server'
import { ActivityForm } from '@/components/activity-form'
import { WeightForm } from '@/components/weight-form'
import { addSession, addWeightLog } from './actions'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Settings } from 'lucide-react'
import { getMyTier } from '@/utils/profile/get-tier'

export default async function LogPage() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        redirect('/login')
    }

    const tier = await getMyTier()

    const { data: activityTypes } = await supabase
        .from('activity_types')
        .select('*')
        .eq('user_id', userData.user.id)
        .order('name')

    return (
        <div className="p-4 max-w-lg mx-auto pb-24 space-y-8">
            <div className="space-y-6">
                <div className="flex items-center justify-between gap-2">
                    <h1 className="text-2xl font-bold tracking-tight">Log Session</h1>
                    <Link
                        href="/settings"
                        aria-label="Settings"
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                        <Settings className="h-5 w-5" />
                    </Link>
                </div>
                <ActivityForm activityTypes={activityTypes || []} onSubmitAction={addSession} />
            </div>

            {tier === 'full' && (
                <div className="space-y-6 border-t pt-8">
                    <WeightForm onSubmitAction={addWeightLog} />
                </div>
            )}
        </div>
    )
}

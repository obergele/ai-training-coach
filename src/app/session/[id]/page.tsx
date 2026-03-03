import { createClient } from '@/utils/supabase/server'
import { ActivityForm } from '@/components/activity-form'
import { updateSession, deleteSession } from '../actions'
import { redirect, notFound } from 'next/navigation'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { DeleteSessionButton } from './delete-button'

export default async function EditSessionPage({ params }: { params: { id: string } }) {
    const { id } = await params
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        redirect('/login')
    }

    // Fetch session
    const { data: session } = await supabase
        .from('sessions')
        .select('*')
        .eq('id', id)
        .single()

    if (!session) {
        notFound()
    }

    // Fetch activity types
    const { data: activityTypes } = await supabase
        .from('activity_types')
        .select('*')
        .eq('user_id', userData.user.id)
        .order('name')

    return (
        <div className="p-4 max-w-lg mx-auto pb-24">
            <div className="flex justify-between items-center mb-6">
                <h1 className="text-2xl font-bold tracking-tight">Edit Session</h1>
                <DeleteSessionButton id={id} />
            </div>

            <Card>
                <CardContent className="pt-6">
                    <ActivityForm
                        activityTypes={activityTypes || []}
                        initialData={session}
                        onSubmitAction={async (data) => {
                            'use server';
                            return await updateSession(id, data);
                        }}
                    />
                </CardContent>
            </Card>
        </div>
    )
}

import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getMyProfile } from '@/utils/profile/get-profile'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DisplayNameForm } from './display-name-form'
import { updateDisplayName } from './actions'

export const metadata = {
    title: 'Settings | Sports Tracker',
    description: 'Set the display name your opponent sees',
}

export default async function SettingsPage() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
        redirect('/login')
    }

    const profile = await getMyProfile()

    return (
        <div className="mx-auto w-full max-w-md px-4 pt-8 pb-24">
            <h1 className="text-2xl font-bold tracking-tight">Settings</h1>

            <Card className="mt-6">
                <CardHeader>
                    <CardTitle>Identity</CardTitle>
                    <CardDescription>How you appear in the Arena.</CardDescription>
                </CardHeader>
                <CardContent>
                    <DisplayNameForm
                        initialDisplayName={profile?.display_name ?? ''}
                        onSubmitAction={updateDisplayName}
                    />
                </CardContent>
            </Card>
        </div>
    )
}

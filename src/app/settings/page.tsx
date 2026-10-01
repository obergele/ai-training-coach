import { redirect } from 'next/navigation'
import { formatInTimeZone } from 'date-fns-tz'
import { createClient } from '@/utils/supabase/server'
import { getMyProfile } from '@/utils/profile/get-profile'
import { getMyTier } from '@/utils/profile/get-tier'
import { parseTrainingProfile } from '@/utils/planner/profile'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DisplayNameForm } from './display-name-form'
import { PushToggle } from './push-toggle'
import { TrainingProfileForm } from './training-profile-form'
import { GarminCard, type GarminConnection } from './garmin-card'
import { GoogleCalendarCard } from './google-calendar-card'
import { updateDisplayName, saveTrainingProfile, disconnectGarmin } from './actions'
import { saveTimeframe } from '@/app/plan/actions'
import { disconnectGoogle } from '@/app/plan/google-actions'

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
    const tier = await getMyTier()

    const { data: activityTypes } = tier === 'full'
        ? await supabase.from('activity_types').select('id, name').eq('user_id', user.id).order('name')
        : { data: [] }

    const { data: settingsRow } = tier === 'full'
        ? await supabase.from('planner_settings')
            .select('timezone, coach_notes, weekly_targets, commitments, timeframe_start, timeframe_end')
            .eq('user_id', user.id).maybeSingle()
        : { data: null }
    const { profile: trainingProfile } = parseTrainingProfile(settingsRow)

    const { data: googleCredentials } = tier === 'full'
        ? await supabase.from('google_calendar_credentials')
            .select('user_id').eq('user_id', user.id).maybeSingle()
        : { data: null }

    const { data: garminRow } = tier === 'full'
        ? await supabase.from('garmin_credentials')
            .select('status, connected_at, last_synced_at, last_error')
            .eq('user_id', user.id).maybeSingle()
        : { data: null }
    // Formatted here, server-side, in the owner's own timezone: GarminCard is
    // a Client Component, and toLocaleString() there would run once on the
    // server (UTC) and again on the phone (the profile's timezone), which is
    // a hydration mismatch. Passing ready strings avoids formatting twice.
    const stamp = (iso: string | null) =>
        iso ? formatInTimeZone(iso, trainingProfile.timezone, 'd MMM yyyy, HH:mm') : 'never'
    const garmin: GarminConnection = garminRow
        ? {
            status: garminRow.status === 'connected' ? 'connected' : 'invalid',
            connectedLabel: stamp(garminRow.connected_at),
            lastSyncLabel: stamp(garminRow.last_synced_at),
            lastError: garminRow.last_error,
        }
        : { status: 'not_connected', connectedLabel: 'never', lastSyncLabel: 'never', lastError: null }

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

            <Card className="mt-6">
                <CardHeader>
                    <CardTitle>Notifications</CardTitle>
                    <CardDescription>Hear about it when your opponent trains.</CardDescription>
                </CardHeader>
                <CardContent>
                    {/* Public by design -- it is the key the browser hands to the
                        push service to identify this application server. Passed as
                        a prop rather than exposed as NEXT_PUBLIC_, so every VAPID
                        variable stays server-only. An empty key renders the toggle
                        and fails visibly at subscribe(), which is the right
                        behaviour for a misconfigured deploy. */}
                    <PushToggle vapidPublicKey={process.env.VAPID_PUBLIC_KEY ?? ''} />
                </CardContent>
            </Card>

            {tier === 'full' && (
                <Card className="mt-6">
                    <CardHeader>
                        <CardTitle>Training profile</CardTitle>
                        <CardDescription>What the Morning Coach plans toward.</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <TrainingProfileForm
                            activityTypes={activityTypes ?? []}
                            initial={trainingProfile}
                            onSubmitAction={saveTrainingProfile}
                        />
                    </CardContent>
                </Card>
            )}

            {tier === 'full' && (
                <Card className="mt-6">
                    <CardHeader>
                        <CardTitle>Garmin</CardTitle>
                        <CardDescription>Where the Morning Coach reads your readiness.</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <GarminCard connection={garmin} onDisconnectAction={disconnectGarmin} />
                    </CardContent>
                </Card>
            )}

            {tier === 'full' && (
                <Card className="mt-6">
                    <CardHeader>
                        <CardTitle>Google Calendar</CardTitle>
                        <CardDescription>The Morning Coach plans around your events, inside these hours.</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <GoogleCalendarCard
                            googleConnected={Boolean(googleCredentials)}
                            timeframe={{
                                startTime: String(settingsRow?.timeframe_start ?? '09:00:00').slice(0, 5),
                                endTime: String(settingsRow?.timeframe_end ?? '22:00:00').slice(0, 5),
                            }}
                            onSaveTimeframeAction={saveTimeframe}
                            onDisconnectGoogleAction={disconnectGoogle}
                        />
                    </CardContent>
                </Card>
            )}
        </div>
    )
}

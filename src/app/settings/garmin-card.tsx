'use client'

import { useState, useTransition } from 'react'
import { Watch } from 'lucide-react'
import { Button } from '@/components/ui/button'

export type GarminConnection = {
    status: 'not_connected' | 'connected' | 'invalid'
    connectedAt: string | null
    lastSyncedAt: string | null
    lastError: string | null
}

interface GarminCardProps {
    connection: GarminConnection
    onDisconnectAction: () => Promise<{ success: true } | { error: string }>
}

function stamp(iso: string | null): string {
    if (!iso) return 'never'
    return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
}

const SCRIPT_HINT = 'On your own computer, from the repository: python scripts/garmin-login.py'

export function GarminCard({ connection, onDisconnectAction }: GarminCardProps) {
    const [isPending, startTransition] = useTransition()
    const [error, setError] = useState<string | null>(null)

    function handleDisconnect() {
        setError(null)
        startTransition(async () => {
            const result = await onDisconnectAction()
            if ('error' in result) setError(result.error)
        })
    }

    if (connection.status === 'not_connected') {
        return (
            <div className="space-y-2">
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Watch className="h-4 w-4 shrink-0" /> Garmin is not connected.
                </p>
                <p className="text-sm">{SCRIPT_HINT}</p>
            </div>
        )
    }

    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm font-medium">
                    <Watch className="h-4 w-4 shrink-0 text-primary" />
                    {connection.status === 'connected' ? 'Garmin connected' : 'Garmin connection expired'}
                </p>
                <Button type="button" variant="ghost" className="h-11 text-muted-foreground" onClick={handleDisconnect} disabled={isPending}>
                    Disconnect
                </Button>
            </div>
            {connection.status === 'invalid' && <p className="text-sm">{SCRIPT_HINT}</p>}
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Connected</dt>
                <dd>{stamp(connection.connectedAt)}</dd>
                <dt className="text-muted-foreground">Last sync</dt>
                <dd>{stamp(connection.lastSyncedAt)}</dd>
                {connection.lastError && (
                    <>
                        <dt className="text-muted-foreground">Last error</dt>
                        <dd className="break-words">{connection.lastError}</dd>
                    </>
                )}
            </dl>
            {error && <p className="text-sm font-medium text-destructive">{error}</p>}
        </div>
    )
}

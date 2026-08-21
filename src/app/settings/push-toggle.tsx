'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { urlBase64ToUint8Array } from '@/utils/push/vapid'

/**
 * The whole user-facing surface of feature 12: one control, on /settings.
 *
 * Four states, and the two that are NOT buttons matter most. A browser that
 * cannot do push gets a sentence; a permission the user already denied gets
 * instructions, because Chrome will not re-prompt programmatically and a button
 * that silently does nothing is worse than none at all.
 */
type ToggleState = 'checking' | 'unsupported' | 'denied' | 'off' | 'on'

function browserSupportsPush(): boolean {
    return (
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator &&
        typeof globalThis.PushManager !== 'undefined' &&
        typeof globalThis.Notification !== 'undefined'
    )
}

export function PushToggle({ vapidPublicKey }: { vapidPublicKey: string }) {
    /**
     * Starts at 'checking' and renders a stable placeholder, because none of
     * the questions this component asks can be answered on the server. Reading
     * `navigator` during render would be a hydration mismatch -- the same class
     * of bug use-celebration.ts documents at length for matchMedia.
     */
    const [state, setState] = useState<ToggleState>('checking')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false

        async function resolveState() {
            if (!browserSupportsPush()) {
                if (!cancelled) setState('unsupported')
                return
            }

            if (Notification.permission === 'denied') {
                if (!cancelled) setState('denied')
                return
            }

            try {
                // Registering on every mount is deliberate and idempotent: it
                // is what gets an updated worker onto a device that never
                // reinstalls the app. A subscription survives a worker update,
                // so nothing re-subscribes as a side effect.
                await navigator.serviceWorker.register('/sw.js')
                const registration = await navigator.serviceWorker.ready
                const existing = await registration.pushManager.getSubscription()

                if (!cancelled) setState(existing ? 'on' : 'off')
            } catch {
                if (!cancelled) setState('off')
            }
        }

        void resolveState()

        return () => {
            cancelled = true
        }
    }, [])

    const enable = useCallback(async () => {
        setError(null)

        /**
         * FIRST, before any await. Chrome requires requestPermission() to run
         * inside the user gesture, and the gesture does not survive an
         * intervening await -- the prompt simply never appears, with no error.
         */
        const permission = await Notification.requestPermission()

        if (permission !== 'granted') {
            setState(permission === 'denied' ? 'denied' : 'off')
            return
        }

        setBusy(true)

        try {
            await navigator.serviceWorker.register('/sw.js')
            const registration = await navigator.serviceWorker.ready
            const subscription = await registration.pushManager.subscribe({
                // Required by Chrome: every push must result in a visible
                // notification. Silent pushes are not what this feature is for.
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
            })

            const response = await fetch('/api/push/subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(subscription.toJSON()),
            })

            if (!response.ok) {
                // Roll the browser subscription back, so the button and the
                // browser do not disagree about whether this device is on --
                // a disagreement the user can neither see nor fix.
                await subscription.unsubscribe().catch(() => {})
                setError(
                    response.status === 409
                        ? 'This browser is already registered to another account.'
                        : 'Could not turn notifications on. Try again.',
                )
                setState('off')
                return
            }

            setState('on')
        } catch {
            setError('Could not turn notifications on. Try again.')
            setState('off')
        } finally {
            setBusy(false)
        }
    }, [vapidPublicKey])

    const disable = useCallback(async () => {
        setError(null)
        setBusy(true)

        try {
            const registration = await navigator.serviceWorker.ready
            const subscription = await registration.pushManager.getSubscription()

            if (subscription) {
                const { endpoint } = subscription
                await subscription.unsubscribe()
                await fetch('/api/push/subscribe', {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ endpoint }),
                })
            }

            setState('off')
        } catch {
            setError('Could not turn notifications off. Try again.')
        } finally {
            setBusy(false)
        }
    }, [])

    if (state === 'checking') {
        return <p className="text-sm text-muted-foreground">Checking this device...</p>
    }

    if (state === 'unsupported') {
        return (
            <p className="text-sm text-muted-foreground">
                This browser does not support notifications. Open the app in Chrome on Android.
            </p>
        )
    }

    if (state === 'denied') {
        return (
            <p className="text-sm text-muted-foreground">
                Notifications are blocked for this site. Turn them back on in Chrome&apos;s site
                settings, then reload this page.
            </p>
        )
    }

    return (
        <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">
                {state === 'on'
                    ? 'Notifications are on for this device.'
                    : 'Get a notification when your opponent logs a workout.'}
            </p>

            <Button
                type="button"
                className="h-11 w-full"
                variant={state === 'on' ? 'outline' : 'default'}
                disabled={busy}
                onClick={state === 'on' ? disable : enable}
            >
                {state === 'on' ? 'Turn off on this device' : 'Enable notifications'}
            </Button>

            {error && (
                <p role="alert" className="text-sm font-medium text-red-500">
                    {error}
                </p>
            )}
        </div>
    )
}

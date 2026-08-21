import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PushToggle } from './push-toggle'

const VAPID =
    'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'

const SUBSCRIPTION = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    unsubscribe: vi.fn().mockResolvedValue(true),
    toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        keys: { p256dh: 'p', auth: 'a' },
    }),
}

/**
 * jsdom has neither a service worker nor a PushManager, so every state has to
 * be built by hand. Defining the globals per test -- rather than once -- is
 * what lets the unsupported case be tested at all: it IS their absence.
 */
function stubBrowser({
    permission = 'default',
    existing = null,
    supported = true,
}: {
    permission?: string
    existing?: typeof SUBSCRIPTION | null
    supported?: boolean
} = {}) {
    const subscribe = vi.fn().mockResolvedValue(SUBSCRIPTION)
    const requestPermission = vi.fn().mockResolvedValue('granted')
    const register = vi.fn().mockResolvedValue(undefined)

    if (!supported) {
        Reflect.deleteProperty(globalThis.navigator, 'serviceWorker')
        Reflect.deleteProperty(globalThis, 'PushManager')
        Reflect.deleteProperty(globalThis, 'Notification')

        return { subscribe, requestPermission, register }
    }

    Object.defineProperty(globalThis.navigator, 'serviceWorker', {
        configurable: true,
        value: {
            register,
            ready: Promise.resolve({
                pushManager: { subscribe, getSubscription: vi.fn().mockResolvedValue(existing) },
            }),
        },
    })
    Object.defineProperty(globalThis, 'PushManager', { configurable: true, value: function () {} })
    Object.defineProperty(globalThis, 'Notification', {
        configurable: true,
        value: Object.assign(function () {}, { permission, requestPermission }),
    })

    return { subscribe, requestPermission, register }
}

beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) }))
})

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('PushToggle states', () => {
    it('explains itself and offers no button when the browser cannot do push', async () => {
        stubBrowser({ supported: false })
        render(<PushToggle vapidPublicKey={VAPID} />)

        expect(await screen.findByText(/does not support/i)).toBeInTheDocument()
        expect(screen.queryByRole('button')).not.toBeInTheDocument()
    })

    /**
     * A denied permission cannot be re-prompted programmatically. A button that
     * silently does nothing is worse than no button, so this state shows
     * instructions instead -- the feature request is explicit about it.
     */
    it('shows instructions and no button when permission is denied', async () => {
        stubBrowser({ permission: 'denied' })
        render(<PushToggle vapidPublicKey={VAPID} />)

        expect(await screen.findByText(/site settings/i)).toBeInTheDocument()
        expect(screen.queryByRole('button')).not.toBeInTheDocument()
    })

    it('offers to enable when permission has not been asked for', async () => {
        stubBrowser({ permission: 'default' })
        render(<PushToggle vapidPublicKey={VAPID} />)

        expect(
            await screen.findByRole('button', { name: /enable notifications/i }),
        ).toBeInTheDocument()
    })

    it('reports this device as on when a subscription already exists', async () => {
        stubBrowser({ permission: 'granted', existing: SUBSCRIPTION })
        render(<PushToggle vapidPublicKey={VAPID} />)

        expect(await screen.findByRole('button', { name: /turn off/i })).toBeInTheDocument()
        expect(screen.getByText(/on for this device/i)).toBeInTheDocument()
    })

    // AGENTS.md: touch targets at least 44x44 px. h-11 is 44px.
    it('gives the control a 44px touch target', async () => {
        stubBrowser({ permission: 'default' })
        render(<PushToggle vapidPublicKey={VAPID} />)

        expect((await screen.findByRole('button')).className).toContain('h-11')
    })
})

describe('PushToggle enabling and disabling', () => {
    it('subscribes and posts the subscription when enabled', async () => {
        const { subscribe, requestPermission } = stubBrowser({ permission: 'default' })
        render(<PushToggle vapidPublicKey={VAPID} />)

        await userEvent.click(await screen.findByRole('button', { name: /enable notifications/i }))

        await waitFor(() => expect(requestPermission).toHaveBeenCalled())
        await waitFor(() =>
            expect(subscribe).toHaveBeenCalledWith(
                expect.objectContaining({ userVisibleOnly: true }),
            ),
        )
        await waitFor(() =>
            expect(globalThis.fetch).toHaveBeenCalledWith(
                '/api/push/subscribe',
                expect.objectContaining({ method: 'POST' }),
            ),
        )
    })

    /**
     * The gesture rule: requestPermission() must be called before the handler
     * awaits anything, or Chrome treats the gesture as spent and the prompt
     * never appears -- with no error at all. Asserted by call ORDER, which is
     * the only observable the rule has in jsdom.
     */
    it('asks for permission before awaiting anything else', async () => {
        const order: string[] = []
        const { subscribe, requestPermission } = stubBrowser({ permission: 'default' })
        requestPermission.mockImplementation(async () => {
            order.push('permission')
            return 'granted'
        })
        subscribe.mockImplementation(async () => {
            order.push('subscribe')
            return SUBSCRIPTION
        })

        render(<PushToggle vapidPublicKey={VAPID} />)
        await userEvent.click(await screen.findByRole('button', { name: /enable notifications/i }))

        await waitFor(() => expect(order).toEqual(['permission', 'subscribe']))
    })

    it('does not subscribe when the user declines the prompt', async () => {
        const { subscribe, requestPermission } = stubBrowser({ permission: 'default' })
        requestPermission.mockResolvedValue('denied')

        render(<PushToggle vapidPublicKey={VAPID} />)
        await userEvent.click(await screen.findByRole('button', { name: /enable notifications/i }))

        expect(await screen.findByText(/site settings/i)).toBeInTheDocument()
        expect(subscribe).not.toHaveBeenCalled()
        expect(globalThis.fetch).not.toHaveBeenCalled()
    })

    it('unsubscribes and calls DELETE when turned off', async () => {
        stubBrowser({ permission: 'granted', existing: SUBSCRIPTION })
        render(<PushToggle vapidPublicKey={VAPID} />)

        await userEvent.click(await screen.findByRole('button', { name: /turn off/i }))

        await waitFor(() => expect(SUBSCRIPTION.unsubscribe).toHaveBeenCalled())
        await waitFor(() =>
            expect(globalThis.fetch).toHaveBeenCalledWith(
                '/api/push/subscribe',
                expect.objectContaining({ method: 'DELETE' }),
            ),
        )
    })

    /**
     * The 409 case: this browser already belongs to another account. The
     * browser-side subscription is rolled back, so the button and the browser
     * do not disagree about whether this device is on -- a disagreement the
     * user cannot see and cannot fix.
     */
    it('shows an error and rolls back when the server refuses to store it', async () => {
        const { subscribe } = stubBrowser({ permission: 'default' })
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({}) }),
        )

        render(<PushToggle vapidPublicKey={VAPID} />)
        await userEvent.click(await screen.findByRole('button', { name: /enable notifications/i }))

        expect(await screen.findByRole('alert')).toBeInTheDocument()
        expect(subscribe).toHaveBeenCalled()
        await waitFor(() => expect(SUBSCRIPTION.unsubscribe).toHaveBeenCalled())
        expect(
            await screen.findByRole('button', { name: /enable notifications/i }),
        ).toBeInTheDocument()
    })
})

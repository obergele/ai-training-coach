// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * public/sw.js is plain JavaScript served straight to the browser -- no
 * bundler, no imports, no TypeScript. So it is loaded here the way a browser
 * loads it: as source, evaluated against an injected `self`.
 *
 * That is why the worker addresses `self.registration` and `self.clients`
 * rather than the bare globals. They are the same objects in a real worker, and
 * the explicit form is what makes one fake object enough to drive both handlers.
 */
const SW_PATH = resolve(process.cwd(), 'public/sw.js')

type Listener = (event: unknown) => void

function loadWorker() {
    const source = readFileSync(SW_PATH, 'utf8')
    const listeners: Record<string, Listener> = {}

    const self = {
        addEventListener: (type: string, handler: Listener) => {
            listeners[type] = handler
        },
        location: { origin: 'https://app.test' },
        registration: { showNotification: vi.fn().mockResolvedValue(undefined) },
        clients: {
            matchAll: vi.fn().mockResolvedValue([]),
            openWindow: vi.fn().mockResolvedValue(undefined),
            claim: vi.fn().mockResolvedValue(undefined),
        },
        skipWaiting: vi.fn(),
    }

    new Function('self', source)(self)

    return { self, listeners }
}

/** A minimal ExtendableEvent: waitUntil keeps the promise so a test can await it. */
function collector() {
    const promises: Promise<unknown>[] = []

    return {
        waitUntil: (p: Promise<unknown>) => promises.push(p),
        settled: () => Promise.all(promises),
    }
}

const PAYLOAD = {
    title: 'Johtoasema vaihtunut',
    body: 'Linus kävi treenaamassa, kun sä vaan laiskottelet (2-3).',
    url: '/arena?tab=this-week&celebrate=opponent',
    tag: 'arena-competition',
}

describe('push handler', () => {
    it('shows the notification with the title and body from the payload', async () => {
        const { self, listeners } = loadWorker()
        const c = collector()

        listeners.push({ data: { json: () => PAYLOAD }, waitUntil: c.waitUntil })
        await c.settled()

        expect(self.registration.showNotification).toHaveBeenCalledWith(
            'Johtoasema vaihtunut',
            expect.objectContaining({ body: PAYLOAD.body, tag: 'arena-competition' }),
        )
    })

    /**
     * The acceptance criterion "the copy exists in exactly one place". If this
     * file ever composes a sentence of its own, that is broken and this fails.
     */
    it('contains no notification copy of its own', () => {
        const source = readFileSync(SW_PATH, 'utf8')

        expect(source).not.toMatch(/Johtoasema vaihtunut|Viikkotavoite suoritettu|Tuplapäivä|Tilanne on nyt/)
    })

    it('carries the deep link through to the notification data', async () => {
        const { self, listeners } = loadWorker()
        const c = collector()

        listeners.push({ data: { json: () => PAYLOAD }, waitUntil: c.waitUntil })
        await c.settled()

        const options = self.registration.showNotification.mock.calls[0][1]
        expect(options.data.url).toBe('/arena?tab=this-week&celebrate=opponent')
    })

    it('shows nothing for a push with no data', async () => {
        const { self, listeners } = loadWorker()
        const c = collector()

        listeners.push({ data: null, waitUntil: c.waitUntil })
        await c.settled()

        expect(self.registration.showNotification).not.toHaveBeenCalled()
    })

    // An uncaught throw in a worker handler kills it with nothing watching.
    it('survives a payload that is not JSON', async () => {
        const { self, listeners } = loadWorker()
        const c = collector()

        listeners.push({
            data: {
                json: () => {
                    throw new SyntaxError('bad')
                },
            },
            waitUntil: c.waitUntil,
        })
        await c.settled()

        expect(self.registration.showNotification).not.toHaveBeenCalled()
    })

    it('shows nothing for a payload missing its copy', async () => {
        const { self, listeners } = loadWorker()
        const c = collector()

        listeners.push({ data: { json: () => ({ url: '/arena' }) }, waitUntil: c.waitUntil })
        await c.settled()

        expect(self.registration.showNotification).not.toHaveBeenCalled()
    })
})

describe('notificationclick handler', () => {
    function clickEvent(url: string | null) {
        const close = vi.fn()
        const c = collector()

        return {
            close,
            settled: c.settled,
            event: {
                notification: { close, data: url === null ? null : { url } },
                waitUntil: c.waitUntil,
            },
        }
    }

    it('closes the notification', async () => {
        const { listeners } = loadWorker()
        const { event, close, settled } = clickEvent('/arena?tab=this-week&celebrate=opponent')

        listeners.notificationclick(event)
        await settled()

        expect(close).toHaveBeenCalled()
    })

    // The acceptance criterion: tapping when the app is already open focuses
    // the existing tab rather than opening a second one.
    it('focuses and navigates an existing window instead of opening a new one', async () => {
        const { self, listeners } = loadWorker()
        const client = {
            url: 'https://app.test/log',
            focus: vi.fn().mockResolvedValue(undefined),
            navigate: vi.fn().mockResolvedValue(undefined),
        }
        self.clients.matchAll.mockResolvedValue([client])

        const { event, settled } = clickEvent('/arena?tab=this-week&celebrate=opponent')
        listeners.notificationclick(event)
        await settled()

        expect(client.focus).toHaveBeenCalled()
        expect(client.navigate).toHaveBeenCalledWith('/arena?tab=this-week&celebrate=opponent')
        expect(self.clients.openWindow).not.toHaveBeenCalled()
    })

    // includeUncontrolled, because a tab opened before this worker activated is
    // not controlled by it and is still the tab the player is looking at.
    it('asks for uncontrolled windows too', async () => {
        const { self, listeners } = loadWorker()
        const { event, settled } = clickEvent('/arena')

        listeners.notificationclick(event)
        await settled()

        expect(self.clients.matchAll).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'window', includeUncontrolled: true }),
        )
    })

    it('opens a window when the app is not already open', async () => {
        const { self, listeners } = loadWorker()
        self.clients.matchAll.mockResolvedValue([])

        const { event, settled } = clickEvent('/arena?tab=this-week&celebrate=opponent')
        listeners.notificationclick(event)
        await settled()

        expect(self.clients.openWindow).toHaveBeenCalledWith(
            '/arena?tab=this-week&celebrate=opponent',
        )
    })

    // A window on another origin is somebody else's page and must not be
    // navigated.
    it('ignores a window from another origin', async () => {
        const { self, listeners } = loadWorker()
        const stranger = { url: 'https://elsewhere.test/', focus: vi.fn(), navigate: vi.fn() }
        self.clients.matchAll.mockResolvedValue([stranger])

        const { event, settled } = clickEvent('/arena?tab=this-week')
        listeners.notificationclick(event)
        await settled()

        expect(stranger.focus).not.toHaveBeenCalled()
        expect(self.clients.openWindow).toHaveBeenCalled()
    })

    it('falls back to the Arena when the notification carries no url', async () => {
        const { self, listeners } = loadWorker()
        const { event, settled } = clickEvent(null)

        listeners.notificationclick(event)
        await settled()

        expect(self.clients.openWindow).toHaveBeenCalledWith(expect.stringContaining('/arena'))
    })
})

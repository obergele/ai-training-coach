/**
 * Feature 12's service worker. Plain JavaScript, served as-is from /public --
 * no bundler touches this file, so it can use no imports and no TypeScript.
 *
 * It deliberately contains NO COPY. Every sentence a player reads was produced
 * by buildNotificationCopy() on the server and arrives in the payload, which is
 * what keeps spec section 6's wording in exactly one file. If you ever find
 * yourself composing a string here, the acceptance criterion is broken.
 *
 * Everything is addressed through `self.` rather than the bare globals. They
 * are the same objects in a real worker, and the explicit form is what lets
 * src/app/sw.test.ts drive both handlers by injecting one fake `self`.
 */

/** Where a notification points when its payload carries no url. */
const FALLBACK_URL = '/arena?tab=this-week'

/**
 * Take over immediately rather than waiting for every tab to close. An updated
 * worker sitting in `waiting` while the old one keeps handling pushes is a
 * genuinely confusing state to debug, and there is no cross-version data here
 * to be careful about. Push subscriptions are unaffected by a worker update --
 * they survive it, so nothing re-subscribes as a side effect.
 */
self.addEventListener('install', function () {
    self.skipWaiting()
})

self.addEventListener('activate', function (event) {
    event.waitUntil(self.clients.claim())
})

self.addEventListener('push', function (event) {
    // A push with no body. Chrome can deliver one; there is nothing to show.
    if (!event.data) return

    var payload = null

    try {
        payload = event.data.json()
    } catch {
        // Not JSON. Nothing to show, and throwing here would kill the handler
        // with nobody watching.
        return
    }

    if (!payload || !payload.title || !payload.body) return

    event.waitUntil(
        self.registration.showNotification(payload.title, {
            body: payload.body,
            /**
             * One tag for every competition notification, with renotify, so a
             * newer event REPLACES the older one on the lock screen and still
             * buzzes. Only the newest score is true; three stale sentences
             * stacked under it are noise.
             */
            tag: payload.tag || 'arena-competition',
            renotify: true,
            icon: '/icon-192.png',
            badge: '/icon-192.png',
            data: { url: payload.url || FALLBACK_URL },
        }),
    )
})

self.addEventListener('notificationclick', function (event) {
    event.notification.close()

    var url = (event.notification.data && event.notification.data.url) || FALLBACK_URL

    event.waitUntil(
        (async function () {
            /**
             * includeUncontrolled, because a tab opened before this worker
             * activated is not controlled by it and is still the tab the player
             * is looking at. Without it, tapping a notification with the app
             * already open would open a second copy -- which is exactly the
             * acceptance criterion this satisfies.
             */
            var windows = await self.clients.matchAll({
                type: 'window',
                includeUncontrolled: true,
            })

            for (var i = 0; i < windows.length; i += 1) {
                var client = windows[i]

                // Only this app's own windows. A window on another origin is
                // somebody else's page and must not be navigated.
                if (new URL(client.url).origin !== self.location.origin) continue

                await client.focus()

                if (typeof client.navigate === 'function') await client.navigate(url)

                return
            }

            await self.clients.openWindow(url)
        })(),
    )
})

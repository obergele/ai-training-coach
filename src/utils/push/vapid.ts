/**
 * VAPID keys travel as base64url -- the URL-safe alphabet, with padding
 * stripped -- and `pushManager.subscribe` wants bytes.
 *
 * Worth its own file and its own test because the failure mode is invisible:
 * decode with the wrong alphabet and the browser still hands back a perfectly
 * valid-looking PushSubscription, which then never receives a single message.
 * Nothing throws, nothing logs, and the bug presents as "push doesn't work".
 */
/**
 * The return type is Uint8Array<ArrayBuffer>, not a bare Uint8Array.
 * TypeScript 5.7 made the view generic over its backing buffer, and
 * `new Uint8Array(length)` infers ArrayBufferLike -- which includes
 * SharedArrayBuffer and so does not satisfy `applicationServerKey`'s
 * BufferSource. Allocating the ArrayBuffer explicitly pins it.
 */
export function urlBase64ToUint8Array(base64UrlKey: string): Uint8Array<ArrayBuffer> {
    // atob needs the padding back, and the standard alphabet.
    const padding = '='.repeat((4 - (base64UrlKey.length % 4)) % 4)
    const base64 = (base64UrlKey + padding).replace(/-/g, '+').replace(/_/g, '/')
    const raw = atob(base64)
    const bytes = new Uint8Array(new ArrayBuffer(raw.length))

    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)

    return bytes
}

import { describe, it, expect } from 'vitest'
import { urlBase64ToUint8Array } from './vapid'

describe('urlBase64ToUint8Array', () => {
    it('decodes a padded base64 string', () => {
        expect(Array.from(urlBase64ToUint8Array('AAEC'))).toEqual([0, 1, 2])
    })

    // base64url replaces + with - and / with _. Decoding it as plain base64
    // yields different bytes, and a subscription made with those bytes is
    // accepted by the browser and then never delivers anything.
    it('translates the base64url alphabet back to base64', () => {
        expect(Array.from(urlBase64ToUint8Array('-_8='))).toEqual([251, 255])
    })

    it('restores stripped padding', () => {
        // 'AAE' is 'AAE=' unpadded. Without re-padding, atob throws.
        expect(Array.from(urlBase64ToUint8Array('AAE'))).toEqual([0, 1])
    })

    // A real VAPID public key is a 65-byte uncompressed P-256 point, which
    // always begins with the 0x04 tag.
    it('decodes a real-length VAPID key to 65 bytes', () => {
        const key =
            'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'

        expect(urlBase64ToUint8Array(key)).toHaveLength(65)
        expect(urlBase64ToUint8Array(key)[0]).toBe(4)
    })
})

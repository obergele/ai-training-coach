import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { encryptToken, decryptToken } from '@/utils/google/token-crypto'

const ORIGINAL_ENV = { ...process.env }

// A valid 32-byte key, base64-encoded (as `openssl rand -base64 32` would produce).
const TEST_KEY = Buffer.alloc(32, 7).toString('base64')

beforeEach(() => {
    process.env.TOKEN_ENCRYPTION_KEY = TEST_KEY
})

afterEach(() => {
    process.env = { ...ORIGINAL_ENV }
})

describe('encryptToken / decryptToken', () => {
    it('round-trips a plaintext value', () => {
        const plaintext = 'ya29.a0AfH6SMC-example-refresh-token'
        expect(decryptToken(encryptToken(plaintext))).toBe(plaintext)
    })

    it('produces different ciphertext for the same plaintext on each call (random IV)', () => {
        const plaintext = 'same-input'
        expect(encryptToken(plaintext)).not.toBe(encryptToken(plaintext))
    })

    it('throws when the ciphertext has been tampered with', () => {
        const encrypted = encryptToken('sensitive-value')
        const bytes = Buffer.from(encrypted, 'base64')
        bytes[bytes.length - 1] ^= 0xff // flip the last ciphertext byte
        expect(() => decryptToken(bytes.toString('base64'))).toThrow()
    })

    it('throws when TOKEN_ENCRYPTION_KEY is not set', () => {
        delete process.env.TOKEN_ENCRYPTION_KEY
        expect(() => encryptToken('x')).toThrow(/TOKEN_ENCRYPTION_KEY/)
    })

    it('throws when TOKEN_ENCRYPTION_KEY is not 32 bytes', () => {
        process.env.TOKEN_ENCRYPTION_KEY = Buffer.from('too-short').toString('base64')
        expect(() => encryptToken('x')).toThrow(/32 bytes/)
    })

    it('fails to decrypt with a different key than it was encrypted with', () => {
        const encrypted = encryptToken('secret')
        process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64')
        expect(() => decryptToken(encrypted)).toThrow()
    })
})

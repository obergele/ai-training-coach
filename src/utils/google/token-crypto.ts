import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'

/**
 * At-rest encryption for Google OAuth tokens (AES-256-GCM). Google refresh
 * tokens are long-lived credentials; storing them as plain text would let
 * anyone with read access to the database impersonate the user's Google
 * Calendar. Server-only — never import from a Client Component.
 */

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12
const AUTH_TAG_LENGTH = 16

function getKey(): Buffer {
    const encoded = process.env.TOKEN_ENCRYPTION_KEY
    if (!encoded) {
        throw new Error('TOKEN_ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32')
    }
    const key = Buffer.from(encoded, 'base64')
    if (key.length !== 32) {
        throw new Error('TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (openssl rand -base64 32).')
    }
    return key
}

/** Encrypts `plaintext` for storage. Output is a single base64 string: iv + authTag + ciphertext. */
export function encryptToken(plaintext: string): string {
    const iv = randomBytes(IV_LENGTH)
    const cipher = createCipheriv(ALGORITHM, getKey(), iv)
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const authTag = cipher.getAuthTag()
    return Buffer.concat([iv, authTag, ciphertext]).toString('base64')
}

/** Decrypts a value produced by `encryptToken`. Throws if the key is wrong or the value was tampered with. */
export function decryptToken(encoded: string): string {
    const raw = Buffer.from(encoded, 'base64')
    const iv = raw.subarray(0, IV_LENGTH)
    const authTag = raw.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH)
    const ciphertext = raw.subarray(IV_LENGTH + AUTH_TAG_LENGTH)

    const decipher = createDecipheriv(ALGORITHM, getKey(), iv)
    decipher.setAuthTag(authTag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

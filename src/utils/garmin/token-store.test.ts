import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SupabaseTokenStore } from './token-store'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('SupabaseTokenStore', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `garmin-store-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient
    const tokens = { di_token: 'access-1', di_refresh_token: 'refresh-1', di_client_id: 'client-1' }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('load() is null before any login', async () => {
        const store = new SupabaseTokenStore(user, userId)
        expect(await store.load()).toBeNull()
    })

    it('connect() stores the tokens encrypted and load() returns them decrypted', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.connect(tokens)

        const { data } = await admin.from('garmin_credentials').select('*').eq('user_id', userId).single()
        expect(data.status).toBe('connected')
        expect(data.tokens_encrypted).not.toContain('access-1')
        expect(data.tokens_encrypted).not.toContain('refresh-1')

        expect(JSON.parse((await store.load())!)).toEqual(tokens)
    })

    it('save() replaces the tokens without resetting connected_at', async () => {
        const store = new SupabaseTokenStore(user, userId)
        const before = await admin.from('garmin_credentials').select('connected_at').eq('user_id', userId).single()
        await store.save(JSON.stringify({ ...tokens, di_token: 'access-2' }))
        const after = await admin.from('garmin_credentials').select('connected_at').eq('user_id', userId).single()
        expect(after.data!.connected_at).toBe(before.data!.connected_at)
        expect(JSON.parse((await store.load())!).di_token).toBe('access-2')
    })

    it('recordSync() stamps last_synced_at on success and last_error on failure', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.recordSync({ error: null })
        let row = await admin.from('garmin_credentials').select('last_synced_at, last_error').eq('user_id', userId).single()
        expect(row.data!.last_synced_at).not.toBeNull()
        expect(row.data!.last_error).toBeNull()

        await store.recordSync({ error: 'sleep_data: 500' })
        row = await admin.from('garmin_credentials').select('last_error').eq('user_id', userId).single()
        expect(row.data!.last_error).toBe('sleep_data: 500')
    })

    it('load() throws on a decrypt failure instead of looking like "never connected", and the row is not wiped', async () => {
        const store = new SupabaseTokenStore(user, userId)
        const before = await store.load()
        expect(before).not.toBeNull()

        const originalKey = process.env.TOKEN_ENCRYPTION_KEY
        process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64')
        try {
            await expect(store.load()).rejects.toThrow('garmin_credentials decrypt failed')
        } finally {
            process.env.TOKEN_ENCRYPTION_KEY = originalKey
        }

        expect(await store.load()).toEqual(before)
    })

    it('delete() marks the row invalid, clears the tokens, and load() is null again', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.delete()
        const { data } = await admin.from('garmin_credentials').select('status, tokens_encrypted').eq('user_id', userId).single()
        expect(data).toEqual({ status: 'invalid', tokens_encrypted: null })
        expect(await store.load()).toBeNull()
    })

    it('invalidateIf() invalidates only while the row still holds the tokens it names (S5)', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.connect(tokens)
        const first = (await store.loadVersioned())!
        expect(JSON.parse(first.tokens)).toEqual(tokens)
        await new Promise(resolve => setTimeout(resolve, 5))
        await store.save({ ...tokens, di_token: 'access-2' })

        expect(await store.invalidateIf(first.version)).toBe(false)
        expect(JSON.parse((await store.load())!)).toEqual({ ...tokens, di_token: 'access-2' })

        const second = (await store.loadVersioned())!
        expect(await store.invalidateIf(second.version)).toBe(true)
        const { data } = await admin.from('garmin_credentials').select('status, tokens_encrypted').eq('user_id', userId).single()
        expect(data).toEqual({ status: 'invalid', tokens_encrypted: null })
        expect(await store.loadVersioned()).toBeNull()
    })

    it('save() rejects a payload missing a DI field', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await expect(store.save({ di_token: 'x' })).rejects.toThrow()
    })
})

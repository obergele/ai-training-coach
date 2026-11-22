import { describe, it, expect, vi } from 'vitest'
import { GarminClient } from 'garmin-auth/client'
import type { SupabaseTokenStore } from './token-store'
import { clientFromStored, saveIfRefreshed } from './token-persist'

const STORED = JSON.stringify({ di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' })
const storeOf = () => ({ save: vi.fn<SupabaseTokenStore['save']>().mockResolvedValue(undefined) })

describe('saveIfRefreshed (T5)', () => {
    it('writes nothing back for a client that never refreshed', async () => {
        const store = storeOf()
        expect(await saveIfRefreshed(store, clientFromStored(STORED))).toBe(false)
        expect(store.save).not.toHaveBeenCalled()
    })

    it('saves once after a refresh, then not again until the next one', async () => {
        const store = storeOf()
        const client = clientFromStored(STORED)
        client.di_token = 'access-2'
        client.di_refresh_token = 'refresh-2'
        expect(await saveIfRefreshed(store, client)).toBe(true)
        expect(store.save).toHaveBeenCalledWith(client.dumps())

        expect(await saveIfRefreshed(store, client)).toBe(false)
        client.di_token = 'access-3'
        expect(await saveIfRefreshed(store, client)).toBe(true)
        expect(store.save).toHaveBeenCalledTimes(2)
    })

    it('saves a client it did not create, as before, then only what changes', async () => {
        const store = storeOf()
        const client = new GarminClient()
        client.loads(STORED)
        expect(await saveIfRefreshed(store, client)).toBe(true)
        expect(await saveIfRefreshed(store, client)).toBe(false)
    })

    it('throws what the store throws, and tries again next time', async () => {
        const store = storeOf()
        store.save.mockRejectedValueOnce(new Error('garmin_credentials write failed: XX000'))
        const client = clientFromStored(STORED)
        client.di_token = 'access-2'
        await expect(saveIfRefreshed(store, client)).rejects.toThrow('garmin_credentials write failed: XX000')
        expect(await saveIfRefreshed(store, client)).toBe(true)
    })
})

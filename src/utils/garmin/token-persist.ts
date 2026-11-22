import { GarminClient } from 'garmin-auth/client'
import type { SupabaseTokenStore } from './token-store'

/**
 * Garmin tokens go back to the database only when a refresh has changed them (running plan spec §10.5;
 * Wave 7 T5). A refresh can rotate the refresh token, and the morning job, the lap sync, the Running Coach
 * stage, the switch, Re-plan and a manual plan change each hold a client. One that writes back tokens it
 * never refreshed can overwrite a set another process has just rotated, and leave a dead refresh token
 * stored. So each client remembers the tokens it last read from or wrote to the database, and only a
 * change since then is written. Nothing here logs a token.
 */

const persisted = new WeakMap<GarminClient, string>()
const tokensOf = (client: GarminClient) => `${client.di_token ?? ''}\n${client.di_refresh_token ?? ''}`

/** A client for the stored tokens, remembering them as already in the database. */
export function clientFromStored(tokens: string): GarminClient {
    const client = new GarminClient()
    client.loads(tokens)
    persisted.set(client, tokensOf(client))
    return client
}

/**
 * Saves the client's tokens when they differ from what it last read or wrote, and resolves to whether it
 * saved. A client this module did not create has no record and is saved, as before T5. Throws what the
 * store throws; the record is then left as it was, so the next call tries again.
 */
export async function saveIfRefreshed(store: Pick<SupabaseTokenStore, 'save'>, client: GarminClient): Promise<boolean> {
    const current = tokensOf(client)
    if (persisted.get(client) === current) return false
    await store.save(client.dumps())
    persisted.set(client, current)
    return true
}

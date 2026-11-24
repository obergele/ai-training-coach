import type { SupabaseClient } from '@supabase/supabase-js'
import type { TokenStore } from 'garmin-auth/storage'
import { decryptToken, encryptToken } from '@/utils/google/token-crypto'
import { diTokensSchema, type DiTokens } from './types'

/** The stored tokens and their version: the row's updated_at, which every write of the row moves (running plan Wave 8 S5). */
export type StoredTokens = { tokens: string; version: string }

/**
 * garmin-auth's TokenStore over the user's own garmin_credentials row.
 *
 * Every method runs under the caller's session, so RLS scopes it to one user
 * and the `.eq('user_id', ...)` filters state the intent at the call site
 * (AGENTS.md multi-user rule 3). Tokens are encrypted with the same key and
 * helper as Google's, so rotating TOKEN_ENCRYPTION_KEY invalidates both.
 *
 * `delete()` does not remove the row: it marks it invalid and clears the
 * tokens, so the Settings card can say "connection expired" instead of
 * "never connected". garmin-auth calls delete() when Garmin rejects a
 * refresh, which is exactly that situation.
 *
 * Nothing here logs a token. Errors carry a Postgres code, never a payload.
 */
export class SupabaseTokenStore implements TokenStore {
    constructor(
        private readonly supabase: SupabaseClient,
        private readonly userId: string,
    ) {}

    async load(): Promise<string | null> {
        return (await this.loadVersioned())?.tokens ?? null
    }

    /**
     * load(), with the version of what it read (S5). save, connect, delete and recordSync all move updated_at, so a
     * caller comparing on it can tell whether anything has written the row since.
     */
    async loadVersioned(): Promise<StoredTokens | null> {
        const { data, error } = await this.supabase
            .from('garmin_credentials')
            .select('tokens_encrypted, status, updated_at')
            .eq('user_id', this.userId)
            .maybeSingle()

        if (error) throw new Error(`garmin_credentials read failed: ${error.code}`)
        if (!data || data.status !== 'connected' || !data.tokens_encrypted) return null

        let json: string
        try {
            json = decryptToken(data.tokens_encrypted)
        } catch {
            // Wrong or rotated TOKEN_ENCRYPTION_KEY. This is not "never
            // connected" — the row and its tokens are still there, just
            // unreadable with the key this process has — so it must not
            // return null and look like a normal disconnect. Throw and let
            // the caller (syncGarmin -> the route) surface it as an error
            // instead of silently doing nothing every morning.
            throw new Error('garmin_credentials decrypt failed')
        }

        try {
            const parsed = diTokensSchema.safeParse(JSON.parse(json))
            return parsed.success ? { tokens: JSON.stringify(parsed.data), version: data.updated_at as string } : null
        } catch {
            return null
        }
    }

    /** Persist refreshed tokens. Keeps connected_at; a storage failure throws. */
    async save(tokens: string | Record<string, unknown>): Promise<void> {
        const parsed = diTokensSchema.parse(typeof tokens === 'string' ? JSON.parse(tokens) : tokens)
        const { error } = await this.supabase.from('garmin_credentials').upsert(
            {
                user_id: this.userId,
                tokens_encrypted: encryptToken(JSON.stringify(parsed)),
                status: 'connected',
                updated_at: new Date().toISOString(),
            },
            { onConflict: 'user_id' },
        )
        if (error) throw new Error(`garmin_credentials write failed: ${error.code}`)
    }

    /** A fresh login from the local script: resets the connection's clock and clears any old error. */
    async connect(tokens: DiTokens): Promise<void> {
        const parsed = diTokensSchema.parse(tokens)
        const now = new Date().toISOString()
        const { error } = await this.supabase.from('garmin_credentials').upsert(
            {
                user_id: this.userId,
                tokens_encrypted: encryptToken(JSON.stringify(parsed)),
                status: 'connected',
                connected_at: now,
                last_error: null,
                updated_at: now,
            },
            { onConflict: 'user_id' },
        )
        if (error) throw new Error(`garmin_credentials connect failed: ${error.code}`)
    }

    /** Stamp the outcome of a sync. `error` is a step name and status code, never a payload. */
    async recordSync(result: { error: string | null }): Promise<void> {
        const now = new Date().toISOString()
        const patch = result.error === null
            ? { last_synced_at: now, last_error: null, updated_at: now }
            : { last_error: result.error, updated_at: now }
        const { error } = await this.supabase
            .from('garmin_credentials')
            .update(patch)
            .eq('user_id', this.userId)
        if (error) throw new Error(`garmin_credentials sync stamp failed: ${error.code}`)
    }

    /** Invalidate: Garmin rejected the tokens, or the owner disconnected. */
    async delete(): Promise<void> {
        const { error } = await this.supabase
            .from('garmin_credentials')
            .update({ tokens_encrypted: null, status: 'invalid', updated_at: new Date().toISOString() })
            .eq('user_id', this.userId)
        if (error) throw new Error(`garmin_credentials invalidate failed: ${error.code}`)
    }

    /**
     * S5: invalidate as delete() does, but only while the row is still at `version`. Resolves to false when anything
     * has written the row since: another process may have refreshed and saved, and Garmin may have refused this
     * caller's refresh token only because that refresh spent it, so the stored tokens are not proven dead.
     */
    async invalidateIf(version: string): Promise<boolean> {
        const { data, error } = await this.supabase
            .from('garmin_credentials')
            .update({ tokens_encrypted: null, status: 'invalid', updated_at: new Date().toISOString() })
            .eq('user_id', this.userId)
            .eq('updated_at', version)
            .select('user_id')
        if (error) throw new Error(`garmin_credentials invalidate failed: ${error.code}`)
        return (data ?? []).length > 0
    }
}

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Local development values, published by the CLI — never production credentials.
const API_URL = process.env.SUPABASE_LOCAL_URL ?? 'http://127.0.0.1:55321'
const ANON_KEY =
    process.env.SUPABASE_LOCAL_ANON_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE_ROLE_KEY =
    process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

const PASSWORD = 'password123!'

const stackIsUp = await fetch(`${API_URL}/rest/v1/`, {
    headers: { apikey: ANON_KEY },
    signal: AbortSignal.timeout(2000),
})
    .then(() => true)
    .catch(() => false)

describe.skipIf(!stackIsUp)('competition membership boundary', () => {
    const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const stamp = Date.now()

    let memberAId = ''
    let memberBId = ''
    let outsiderId = ''
    let competitionId = ''
    let memberA: SupabaseClient
    let outsider: SupabaseClient

    async function signIn(email: string): Promise<SupabaseClient> {
        const client = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD })
        expect(error).toBeNull()
        return client
    }

    beforeAll(async () => {
        const emails = [`comp-a-${stamp}@example.test`, `comp-b-${stamp}@example.test`, `comp-c-${stamp}@example.test`]
        const ids: string[] = []
        for (const email of emails) {
            const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
            expect(created.error).toBeNull()
            ids.push(created.data.user!.id)
        }
        ;[memberAId, memberBId, outsiderId] = ids

        const competition = await admin.from('competitions').insert({ name: 'Test Arena' }).select('id').single()
        expect(competition.error).toBeNull()
        competitionId = competition.data!.id

        const members = await admin.from('competition_members').insert([
            { competition_id: competitionId, user_id: memberAId, slot: 'p1', accent: 'cyan' },
            { competition_id: competitionId, user_id: memberBId, slot: 'p2', accent: 'lime' },
        ])
        expect(members.error).toBeNull()

        memberA = await signIn(emails[0])
        outsider = await signIn(emails[2])
    })

    afterAll(async () => {
        await admin.from('competitions').delete().eq('id', competitionId)
        for (const id of [memberAId, memberBId, outsiderId]) {
            if (id) await admin.auth.admin.deleteUser(id)
        }
    })

    it('lets a member read their own competition', async () => {
        const { data, error } = await memberA.from('competitions').select('id, timezone').eq('id', competitionId)

        expect(error).toBeNull()
        expect(data).toHaveLength(1)
        expect(data![0].timezone).toBe('Europe/Helsinki')
    })

    it('lets a member see both membership rows', async () => {
        const { data, error } = await memberA
            .from('competition_members')
            .select('user_id, slot, accent')
            .eq('competition_id', competitionId)

        expect(error).toBeNull()
        expect(data).toHaveLength(2)
    })

    it('exposes no name or email through the membership rows', async () => {
        const { data } = await memberA.from('competition_members').select('*')

        expect(JSON.stringify(data)).not.toContain('@')
        expect(Object.keys(data![0])).not.toContain('display_name')
    })

    it('hides the competition from a non-member', async () => {
        const competitions = await outsider.from('competitions').select('*')
        const members = await outsider.from('competition_members').select('*')

        expect(competitions.data).toEqual([])
        expect(members.data).toEqual([])
    })

    it('denies the anon role any access', async () => {
        const anon = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })

        const { data, error } = await anon.from('competition_members').select('*')

        expect(data).toBeNull()
        expect(error).not.toBeNull()
    })

    it('does not let a member write membership rows', async () => {
        const insert = await memberA.from('competition_members').insert({
            competition_id: competitionId,
            user_id: memberAId,
            slot: 'p2',
            accent: 'lime',
        })
        const update = await memberA.from('competition_members').update({ accent: 'cyan' }).eq('competition_id', competitionId)
        const remove = await memberA.from('competition_members').delete().eq('competition_id', competitionId)

        expect(insert.error).not.toBeNull()
        expect(update.error).not.toBeNull()
        expect(remove.error).not.toBeNull()

        const { data } = await admin.from('competition_members').select('id').eq('competition_id', competitionId)
        expect(data).toHaveLength(2)
    })

    it('rejects a third member', async () => {
        const { error } = await admin.from('competition_members').insert({
            competition_id: competitionId,
            user_id: outsiderId,
            slot: 'p1',
            accent: 'cyan',
        })

        expect(error).not.toBeNull()
    })

    it('defaults a new activity type to OTHER and scoring', async () => {
        const { data, error } = await admin
            .from('activity_types')
            .insert({ user_id: memberAId, name: `Padel ${stamp}`, has_distance: false })
            .select('category, scores_points')
            .single()

        expect(error).toBeNull()
        expect(data).toEqual({ category: 'OTHER', scores_points: true })
    })

    it('rejects a category outside the allowed set', async () => {
        const { error } = await admin
            .from('activity_types')
            .insert({ user_id: memberAId, name: `Bad ${stamp}`, has_distance: false, category: 'SICK' })

        expect(error).not.toBeNull()
    })
})

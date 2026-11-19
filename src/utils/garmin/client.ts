import { GarminAuthenticationError, type GarminClient } from 'garmin-auth/client'
import { buildRequest, type RequestCtx } from 'garmin-auth/endpoints'

/**
 * Two helpers over garmin-auth's GarminClient, whose connectapi() takes a
 * bare path: the endpoint table hands back {url, params}, so the query string
 * is assembled here, once.
 */

export type EndpointSpec = Parameters<typeof buildRequest>[0]

export async function garminGet<T>(client: GarminClient, spec: EndpointSpec, ctx: RequestCtx): Promise<T> {
    const { url, params } = buildRequest(spec, ctx)
    const query = params
        ? '?' + new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString()
        : ''
    return client.connectapi<T>(`${url}${query}`)
}

/**
 * The HTTP status at the end of a GarminClient error message
 * ("connectapi <path> → <status>"), or 'error' when there is none. Used for
 * warnings, which name an endpoint and a status and never a payload.
 */
export function errorStatus(err: unknown): string {
    const match = err instanceof Error ? /(\d{3})$/.exec(err.message.trim()) : null
    return match ? match[1] : 'error'
}

/** The activity list over a date range; the endpoint table's spec is single-day and capped at 20. */
export function activitiesRangePath(startDate: string, endDate: string): string {
    const query = new URLSearchParams({ startDate, endDate, start: '0', limit: '100' })
    return `/activitylist-service/activities/search/activities?${query.toString()}`
}

/**
 * The display name the wellness endpoints key on. Also the lightweight call
 * garmin-auth uses to validate cached tokens: a 401 here refreshes once, and
 * a failure after that is a dead credential.
 */
export async function fetchDisplayName(client: GarminClient): Promise<string> {
    const profile = await client.connectapi<{ displayName?: string }>('/userprofile-service/socialProfile')
    if (!profile?.displayName) throw new GarminAuthenticationError('socialProfile returned no displayName')
    return profile.displayName
}

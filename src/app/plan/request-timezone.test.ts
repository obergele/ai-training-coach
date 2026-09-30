import { describe, it, expect, vi, beforeEach } from 'vitest'

const cookieValue = vi.fn<() => string | undefined>()
vi.mock('next/headers', () => ({
    cookies: async () => ({ get: (name: string) => (name === 'tz' && cookieValue() !== undefined ? { value: cookieValue() } : undefined) }),
}))

import { getRequestTimeZone } from './request-timezone'

beforeEach(() => cookieValue.mockReset())

describe('getRequestTimeZone', () => {
    it('reads the tz cookie', async () => {
        cookieValue.mockReturnValue('Europe/Helsinki')
        expect(await getRequestTimeZone()).toBe('Europe/Helsinki')
    })

    it('falls back to UTC with no cookie, or a zone the runtime does not know', async () => {
        cookieValue.mockReturnValue(undefined)
        expect(await getRequestTimeZone()).toBe('UTC')
        cookieValue.mockReturnValue('Mars/Olympus')
        expect(await getRequestTimeZone()).toBe('UTC')
    })
})

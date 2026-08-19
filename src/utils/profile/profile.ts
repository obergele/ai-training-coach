import * as z from 'zod'

export type Profile = {
    id: string
    display_name: string
    created_at: string
}

/**
 * Shown wherever a user has not set a display name.
 * Never fall back to an email address — see AGENTS.md § Sensitive Data.
 */
export const FALLBACK_DISPLAY_NAME = 'PLAYER'

/** Trims first, then validates, so a whitespace-only name is rejected. */
export const displayNameSchema = z
    .string()
    .trim()
    .min(1, 'Enter a display name')
    .max(40, 'Display name must be 40 characters or fewer')

export function resolveDisplayName(profile: Profile | null): string {
    const name = profile?.display_name.trim() ?? ''
    return name.length > 0 ? name : FALLBACK_DISPLAY_NAME
}

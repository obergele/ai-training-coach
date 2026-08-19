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

/**
 * The fallback rule for a bare name string. `profiles.display_name` is
 * NOT NULL DEFAULT '', so the empty string — not null — is the common case.
 * Never fall back to an email address (AGENTS.md § Sensitive Data).
 */
export function displayNameOrFallback(name: string | null | undefined): string {
    const trimmed = name?.trim() ?? ''
    return trimmed.length > 0 ? trimmed : FALLBACK_DISPLAY_NAME
}

export function resolveDisplayName(profile: Profile | null): string {
    return displayNameOrFallback(profile?.display_name)
}

'use client'

import type { PlayerAccent } from '@/utils/competition/types'

/**
 * One toast. Carries finished copy, not an event: `buildNotificationCopy()`
 * has already run by the time a toast exists, so this component never learns
 * what an event type is.
 */
export type ArenaToast = {
    id: string
    title: string
    body: string
    /** The ACTOR's accent, so the pill is the colour of whoever scored. */
    accent: PlayerAccent
}

export type ArenaToastStackProps = {
    toasts: ArenaToast[]
    onDismiss: (id: string) => void
}

/**
 * Stub. Feature 11 (Wave 5, Track B) replaces this body with the neon pill
 * stack. It renders nothing today so the seed commit changes no output.
 */
export function ArenaToastStack({ toasts, onDismiss }: ArenaToastStackProps) {
    void toasts
    void onDismiss

    return null
}

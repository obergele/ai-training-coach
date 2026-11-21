'use client'

import { useState, useTransition } from 'react'
import type { ReplanResult } from './action-types'

export const REPLAN_THREW = 'Could not reach the coach. Check your connection and try again.'

/**
 * Re-plan now and Review my run (running plan spec §9.2 item 3; Wave 3 R21):
 * one pending state and one outcome. A thrown action (a dropped connection, a
 * stale action after a deploy) is a failed outcome, never Next's error screen.
 */
export function useReplan(onReplanAction: () => Promise<ReplanResult>) {
    const [isPending, startTransition] = useTransition()
    const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null)

    function replan() {
        setOutcome(null)
        startTransition(async () => {
            try {
                const result = await onReplanAction()
                setOutcome('error' in result ? { text: result.error, ok: false } : { text: result.message, ok: result.status === 'done' })
            } catch {
                setOutcome({ text: REPLAN_THREW, ok: false })
            }
        })
    }

    return { isPending, outcome, replan }
}

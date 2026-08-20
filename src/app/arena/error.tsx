'use client'

import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { ArenaErrorState } from './arena-error-state'

/**
 * Route-level error boundary for `/arena`. Next's App Router mounts this
 * (client-only, hence `'use client'`) in place of the route whenever a
 * Server or Client Component under `/arena` throws during render, which is a
 * path `ArenaErrorState` alone cannot cover: that card is rendered *by*
 * `page.tsx`, so it cannot survive `page.tsx` itself throwing.
 *
 * Known trigger: `competitions.timezone` is a bare TEXT column with no check
 * constraint, and `getCompetitionWeek` (via `toZonedTime`) throws a
 * RangeError on a value that is not a valid IANA zone. Without this file,
 * that RangeError took the whole route to Next's raw error page instead of
 * the designed error card.
 *
 * Reuses `ArenaErrorState` rather than duplicating its markup, so the two
 * failure paths — a loader returning a failure status, and a render actually
 * throwing — read as the same card to the user.
 */
export default function ArenaError({
    error,
    reset,
}: {
    error: Error & { digest?: string }
    reset: () => void
}) {
    useEffect(() => {
        console.error('Arena route error boundary caught:', error)
    }, [error])

    return (
        <div className="mx-auto flex max-w-lg flex-col items-center gap-4 p-4 pb-24">
            <ArenaErrorState />
            <Button onClick={reset}>Try again</Button>
        </div>
    )
}

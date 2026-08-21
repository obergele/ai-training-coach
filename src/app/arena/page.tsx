import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { createClient } from '@/utils/supabase/server'
import { loadArenaScreen } from '@/utils/competition/queries'
import { ArenaEmptyState } from './arena-empty-state'
import { ArenaErrorState } from './arena-error-state'
import { parseArenaTab } from './arena-tab'
import { ArenaTabs } from './arena-tabs'

/**
 * `pb-24` keeps a state card clear of the fixed bottom nav.
 *
 * `ArenaTabs` deliberately does NOT get it: it owns the full height below the
 * tab control and carries the same clearance inside its own swipe container,
 * so that strip of screen is part of the gesture surface instead of dead space
 * belonging to this wrapper.
 */
function ArenaLayout({ children, padBottom = true }: { children: ReactNode; padBottom?: boolean }) {
    return <div className={cn('mx-auto max-w-lg p-4', padBottom && 'pb-24')}>{children}</div>
}

/**
 * A boolean flag and nothing else. It is compared, never rendered, so no
 * value a stranger can put in the URL reaches the DOM. `?celebrate=1&celebrate=0`
 * is a real shape Next hands over as an array; the first entry wins.
 */
export function parseCelebrate(value: string | string[] | undefined): boolean {
    return (Array.isArray(value) ? value[0] : value) === '1'
}

/**
 * The user is verified here as well as in middleware. Defence in depth: the
 * middleware matcher is a regex that a future edit could narrow.
 *
 * Every dataset arrives pre-filtered from the Wave 2 RPCs, which aggregate
 * inside the database and never return the opponent's raw rows.
 */
export default async function ArenaPage({
    searchParams,
}: {
    searchParams: Promise<{ tab?: string | string[]; celebrate?: string | string[] }>
}) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) redirect('/login')

    const [screen, { tab, celebrate }] = await Promise.all([loadArenaScreen(new Date()), searchParams])

    // 'no-competition' is a normal state — a designed empty screen with no
    // tab control. 'error' is a failure — the context RPC itself broke, which
    // must render the error card, not tell a real competitor they are not in
    // a competition (F2).
    if (screen.status === 'error') {
        return (
            <ArenaLayout>
                <ArenaErrorState />
            </ArenaLayout>
        )
    }

    if (screen.status === 'no-competition') {
        return (
            <ArenaLayout>
                <ArenaEmptyState />
            </ArenaLayout>
        )
    }

    if (!screen.data.thisWeek) {
        return (
            <ArenaLayout>
                <ArenaErrorState />
            </ArenaLayout>
        )
    }

    return (
        <ArenaLayout padBottom={false}>
            <ArenaTabs
                initialTab={parseArenaTab(tab)}
                celebrate={parseCelebrate(celebrate)}
                competition={screen.data.competition}
                thisWeek={screen.data.thisWeek}
                lastWeek={screen.data.lastWeek}
                yearGrid={screen.data.yearGrid}
            />
        </ArenaLayout>
    )
}

import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { createClient } from '@/utils/supabase/server'
import { loadArenaScreen } from '@/utils/competition/queries'
import { ArenaEmptyState } from './arena-empty-state'
import { ArenaErrorState } from './arena-error-state'
import { parseArenaTab } from './arena-tab'
import { ArenaTabs } from './arena-tabs'

function ArenaLayout({ children }: { children: ReactNode }) {
    return <div className="mx-auto max-w-lg p-4 pb-24">{children}</div>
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
    searchParams: Promise<{ tab?: string | string[] }>
}) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) redirect('/login')

    const [screen, { tab }] = await Promise.all([loadArenaScreen(new Date()), searchParams])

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
        <ArenaLayout>
            <ArenaTabs
                initialTab={parseArenaTab(tab)}
                competition={screen.data.competition}
                thisWeek={screen.data.thisWeek}
                lastWeek={screen.data.lastWeek}
                yearGrid={screen.data.yearGrid}
            />
        </ArenaLayout>
    )
}

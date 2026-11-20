'use client'

import { useState, type ReactNode } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { parsePlanTab, type PlanTab } from './plan-tab'

const TRIGGER = 'h-auto min-h-11 rounded-full px-4 text-sm font-medium'

/**
 * The plan page's two views (running plan spec §9.1, decision 12; Wave 2b
 * B14): Radix tabs, styled as the Arena's pill in theme tokens. A change
 * rewrites ?tab= with replaceState, keeping every other parameter and the
 * #hash, so it is never a navigation. Both panels stay mounted (forceMount,
 * hidden by class), so the WeeklyPlanner's unsaved edits survive a look at
 * the Running tab.
 */
export function PlanTabs({ initialTab, overall, running }: { initialTab: PlanTab; overall: ReactNode; running: ReactNode }) {
    const [tab, setTab] = useState<PlanTab>(initialTab)

    function change(value: string) {
        const next = parsePlanTab(value)
        setTab(next)
        const params = new URLSearchParams(window.location.search)
        params.set('tab', next)
        window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}${window.location.hash}`)
    }

    return (
        <Tabs value={tab} onValueChange={change} className="gap-4">
            <TabsList aria-label="Plan view" className="w-full rounded-full p-1 group-data-[orientation=horizontal]/tabs:h-auto">
                <TabsTrigger value="overall" className={TRIGGER}>Overall</TabsTrigger>
                <TabsTrigger value="running" className={TRIGGER}>Running</TabsTrigger>
            </TabsList>
            <TabsContent value="overall" forceMount className="space-y-6 data-[state=inactive]:hidden">
                {overall}
            </TabsContent>
            <TabsContent value="running" forceMount className="data-[state=inactive]:hidden">
                {running}
            </TabsContent>
        </Tabs>
    )
}

'use client'

import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import type { CoachSummary } from '@/utils/planner/agent/summary'
import type { ReplanResult } from './action-types'
import { useReplan } from './use-replan'

interface CoachCardProps {
    summary: CoachSummary | null
    onReplanAction: () => Promise<ReplanResult>
}

/** The Morning Coach's card on /plan (spec §9.2): today's focus, the status, and Re-plan now. */
export function CoachCard({ summary, onReplanAction }: CoachCardProps) {
    const { isPending, outcome, replan } = useReplan(onReplanAction)

    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-lg">Coach</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {summary?.headline && <p className="font-semibold leading-snug">{summary.headline}</p>}
                {summary?.guidance && <p className="text-sm">{summary.guidance}</p>}
                {summary?.changes && <p className="text-sm text-muted-foreground">{summary.changes}</p>}
                {summary?.rationale && (
                    <details className="text-sm">
                        <summary className="flex min-h-11 cursor-pointer items-center font-medium">Why this plan</summary>
                        <p className="pb-2 text-muted-foreground">{summary.rationale}</p>
                    </details>
                )}
                <p className={cn('text-xs', summary?.tone === 'problem' ? 'text-destructive' : 'text-muted-foreground')}>
                    {summary?.statusLine ?? 'No plan from the coach yet today.'}
                </p>
                <Button type="button" variant="outline" className="h-11 w-full" onClick={replan} disabled={isPending}>
                    <RefreshCw className={cn('h-4 w-4', isPending && 'animate-spin')} />
                    {isPending ? 'Re-planning…' : 'Re-plan now'}
                </Button>
                {outcome && (
                    <p role="status" className={cn('text-sm', outcome.ok ? 'text-muted-foreground' : 'font-medium text-destructive')}>
                        {outcome.text}
                    </p>
                )}
            </CardContent>
        </Card>
    )
}

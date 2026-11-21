'use client'

import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import type { ReviewView } from '@/utils/running/tab/review'
import type { ReplanResult } from '../action-types'
import { useReplan } from '../use-replan'

export const NO_REVIEW_YET = 'No review yet. Your runs are reviewed each morning once they sync.'

type ReviewCardProps = {
    review: ReviewView
    onReplanAction: () => Promise<ReplanResult>
}

/**
 * The latest review (running plan spec §9.2 item 3; Wave 3 R21): when it ran,
 * its summary, what it changed, and a status line when a later run was
 * skipped or failed. Review my run is the page's Re-plan, which runs the
 * review first.
 */
export function ReviewCard({ review, onReplanAction }: ReviewCardProps) {
    const { isPending, outcome, replan } = useReplan(onReplanAction)
    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-lg">Latest review</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {review?.when && <p className="text-xs text-muted-foreground">{review.when}</p>}
                {review?.summary && <p className="text-sm leading-relaxed">{review.summary}</p>}
                {!review?.summary && !review?.status && <p className="text-sm text-muted-foreground">{NO_REVIEW_YET}</p>}
                {review && review.changes.length > 0 && (
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        {review.changes.map(change => <li key={change}>{change}</li>)}
                    </ul>
                )}
                {review?.status && <p className="text-xs text-destructive">{review.status}</p>}
                <Button type="button" variant="outline" className="h-11 w-full" onClick={replan} disabled={isPending}>
                    <RefreshCw className={cn('h-4 w-4', isPending && 'animate-spin')} />
                    {isPending ? 'Reviewing…' : 'Review my run'}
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

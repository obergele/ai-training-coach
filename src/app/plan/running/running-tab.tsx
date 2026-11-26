import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import type { RunningView } from '@/utils/running/tab/view'
import type { ReplanResult } from '../action-types'
import type { BeltActionResult, RunningActionResult } from './action-types'
import { GoalBar } from './goal-bar'
import { PlanOverview } from './plan-overview'
import { ReviewCard } from './review-card'
import type { BeltPayload, FitnessPayload, GoalPayload, MaintenancePayload, WatchPayload } from './schemas'
import { StatusCard } from './status-card'
import { ThisWeek } from './this-week'

type RunningTabProps = {
    /** Null when the tab's data could not be read (B18). */
    view: RunningView | null
    onSaveGoalAction: (payload: GoalPayload) => Promise<RunningActionResult>
    onStartMaintenanceAction: (payload: MaintenancePayload) => Promise<RunningActionResult>
    onSaveFitnessAction: (payload: FitnessPayload) => Promise<RunningActionResult>
    onSetSendToWatchAction: (payload: WatchPayload) => Promise<RunningActionResult>
    onReplanAction: () => Promise<ReplanResult>
    onSaveBeltSpeedsAction: (payload: BeltPayload) => Promise<BeltActionResult>
}

/**
 * The Running tab (running plan spec §9.2), top to bottom: the goal bar, the
 * status card, the latest review, this week and the plan overview.
 */
export function RunningTab({ view, onSaveGoalAction, onStartMaintenanceAction, onSaveFitnessAction, onSetSendToWatchAction, onReplanAction, onSaveBeltSpeedsAction }: RunningTabProps) {
    if (!view) {
        return (
            <Alert variant="destructive">
                <AlertTitle>Could not load your running plan</AlertTitle>
                <AlertDescription>Refresh the page to try again.</AlertDescription>
            </Alert>
        )
    }
    return (
        <div className="space-y-6">
            <GoalBar
                key={view.plan?.kind ?? 'none'}
                today={view.today}
                plan={view.plan}
                needsResult={view.form.needsResult}
                onSaveGoalAction={onSaveGoalAction}
                onStartMaintenanceAction={onStartMaintenanceAction}
            />
            {view.plan && view.status ? (
                <>
                    <StatusCard status={view.status} form={view.form} today={view.today} onSaveFitnessAction={onSaveFitnessAction} onSetSendToWatchAction={onSetSendToWatchAction} />
                    <ReviewCard review={view.review} onReplanAction={onReplanAction} />
                    <ThisWeek workouts={view.thisWeek} startsOn={view.startsOn} onSaveBeltSpeedsAction={onSaveBeltSpeedsAction} />
                    <PlanOverview weeks={view.weeks} chart={view.chart} />
                </>
            ) : (
                <p className="text-sm text-muted-foreground">
                    No running plan yet. Save a goal for a 5K, 10K or half marathon, or start a maintenance plan to keep your base and build on it.
                </p>
            )}
        </div>
    )
}

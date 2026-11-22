import { AlertTriangle, CheckCircle2, CircleAlert, TrendingUp, type LucideIcon } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { GoalStatus } from '@/utils/running/plan/goal-check'
import type { FormView, StatusView } from '@/utils/running/tab/view'
import type { RunningActionResult } from './action-types'
import { FitnessDialog } from './fitness-dialog'
import type { FitnessPayload, WatchPayload } from './schemas'
import { WatchSwitch } from './watch-switch'

const BADGE_ICON: Record<GoalStatus, LucideIcon> = { on_track: CheckCircle2, stretch: TrendingUp, unrealistic: CircleAlert }

/**
 * The status card (running plan spec §9.2 item 2): the goal check with its
 * badge (a label and an icon, never colour alone), the fitness source, the
 * phase, weeks to race and season, the warnings, Edit fitness inputs, and
 * Send runs to my watch (Wave 4).
 */
export function StatusCard({ status, form, today, onSaveFitnessAction, onSetSendToWatchAction }: {
    status: StatusView
    form: FormView
    today: string
    onSaveFitnessAction: (payload: FitnessPayload) => Promise<RunningActionResult>
    onSetSendToWatchAction: (payload: WatchPayload) => Promise<RunningActionResult>
}) {
    const goal = status.goal
    const Icon = goal ? BADGE_ICON[goal.status] : null
    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-lg">{status.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {goal && Icon && (
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                            <dt className="text-muted-foreground">Goal</dt>
                            <dd className="tabular-nums">{goal.goal}</dd>
                            <dt className="text-muted-foreground">Predicted today</dt>
                            <dd className="tabular-nums">{goal.predicted_now}</dd>
                            <dt className="text-muted-foreground">Predicted on race day</dt>
                            <dd className="tabular-nums">{goal.predicted_race}</dd>
                        </dl>
                        <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium">
                            <Icon className="h-3.5 w-3.5" aria-hidden />
                            {goal.label}
                        </span>
                    </div>
                )}
                <p className="text-sm">{status.fitness}</p>
                <p className="text-sm text-muted-foreground">{status.timeline}</p>
                {status.warnings.length > 0 && (
                    <ul aria-label="Warnings" className="space-y-2">
                        {status.warnings.map(warning => (
                            <li key={warning} className="flex gap-2 text-sm">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                                <span>{warning}</span>
                            </li>
                        ))}
                    </ul>
                )}
                <FitnessDialog today={today} form={form} onSaveFitnessAction={onSaveFitnessAction} />
                <WatchSwitch on={status.sendToWatch} onSetAction={onSetSendToWatchAction} />
            </CardContent>
        </Card>
    )
}

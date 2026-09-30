import type { RunResult } from './types'

/** Every coach-owned sentence a person reads, in one place (AGENTS.md: user-facing text is English). */

export const PUSH_COPY = {
    noData: { title: 'No Garmin sync this morning', body: "Yesterday's plan stands. Tap Re-plan after syncing." },
    planningFailed: { title: 'No plan update today', body: "The coach's plan broke the app's rules twice. Yesterday's plan stands." },
    garminDisconnected: { title: 'Garmin connection expired', body: "Run scripts/garmin-login.py to reconnect. Yesterday's plan stands." },
} as const

/** Appended to the day's push when the calendar did not follow the plan (spec §8). */
export const CALENDAR_LINE = {
    reconnect: 'Calendar not updated — reconnect Google.',
    retry: 'Calendar not updated — will retry.',
} as const

/** The inline outcome under Re-plan now. */
export function replanMessage(result: RunResult): string {
    switch (result.status) {
        case 'done':
            return 'Plan updated.'
        case 'waiting_sync':
            return "Your watch hasn't synced last night's sleep yet. Sync it in Garmin Connect, then try again."
        case 'busy':
            return 'A plan is being made right now. Check back in a minute.'
        case 'garmin_disconnected':
            return 'Garmin connection expired. Run the login script, then try again.'
        case 'failed_final':
            return "The coach's plan broke the app's rules twice. Your plan is unchanged."
        case 'failed_retryable':
            return 'The coach could not finish. Your plan is unchanged; try again in a few minutes.'
        default:
            return 'Nothing to do right now.'
    }
}

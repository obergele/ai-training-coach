/** What the Running tab's Server Actions return to its forms. */
export type RunningActionResult = { ok: true; warning?: string } | { error: string }

export const RUNNING_SAVE_FAILED = 'Could not update your running plan. Try again.'

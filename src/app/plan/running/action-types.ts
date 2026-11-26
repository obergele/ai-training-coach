import type { BeltStatus } from '@/utils/running/belt/types'

/** What the Running tab's Server Actions return to its forms. */
export type RunningActionResult = { ok: true; warning?: string } | { error: string }

export const RUNNING_SAVE_FAILED = 'Could not update your running plan. Try again.'

/** Treadmill belt speeds §6.5: what saving belt speeds returns to its dialog. */
export type BeltActionResult = { ok: true; status: BeltStatus; message: string | null } | { error: string }

export const BELT_SAVE_FAILED = 'Could not save the belt speeds. Try again.'

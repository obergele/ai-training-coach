import type { RunStatus } from '@/utils/planner/agent/types'

export type ActionResult = { error?: string; success?: boolean }

/** What Re-plan now returns to the Coach card. */
export type ReplanResult = { status: RunStatus; message: string } | { error: string }

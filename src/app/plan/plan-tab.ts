/** The plan page's tab vocabulary (running plan spec §9.1). Read by the server page and the client tabs. */
export const PLAN_TABS = ['overall', 'running'] as const

export type PlanTab = (typeof PLAN_TABS)[number]

export const DEFAULT_PLAN_TAB: PlanTab = 'overall'

/** Validates ?tab=. Next hands back an array when the key repeats: never a valid tab. */
export function parsePlanTab(value: string | string[] | undefined): PlanTab {
    return PLAN_TABS.find(tab => tab === value) ?? DEFAULT_PLAN_TAB
}

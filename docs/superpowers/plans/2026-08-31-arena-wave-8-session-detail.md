# Arena Wave 8 — Session Detail Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show each day's total duration and distance on every Arena workout box, and open a bottom sheet with every session's full stats when a box is tapped — both visible to both players.

**Architecture:** One new `SECURITY DEFINER` RPC returns one row per scoring session for both players in a week. `compose.ts` turns those rows into the existing seven-day `DayEntry` structure, now carrying a session list and two derived totals. The box face renders the totals; a Radix dialog renders the sessions. No RLS policy changes and no new dependency.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4, shadcn-ui over the `radix-ui` package, Supabase (Postgres + RLS), vitest + @testing-library/react, date-fns.

**Spec:** `docs/superpowers/specs/2026-08-31-arena-session-detail-design.md` — read it before Task 1. §2 is the security boundary and is not optional context.

## Global Constraints

- Branch `arena-wave-8`, based on `main` at `1cd9637`. Serial, one worker, tasks in order.
- Mobile-first. 360 px is the binding viewport. Touch targets ≥ 44 px. No horizontal overflow.
- TypeScript strict. No `any` without a comment explaining a third-party type issue.
- All user-facing text in English.
- No new dependencies. `radix-ui` is already in `package.json`; use it.
- Migrations are idempotent and go in `supabase/migrations/`. **Never edit an applied migration** — the repo is linked to a live project and an in-place edit silently never re-runs.
- Local Supabase ports are remapped: API `55321`, database `55322`.
- Every new `SECURITY DEFINER` function needs `REVOKE EXECUTE ... FROM PUBLIC, anon` — Postgres grants EXECUTE to PUBLIC on creation.
- **Never deploy to production.** This plan prepares a migration; applying it is a separate human-approved action.
- Commit after every task. roborev reviews every commit.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `src/utils/competition/format.ts` (new) | Pure presentation formatters. No React, no I/O. | 1 |
| `src/utils/competition/types.ts` | `SessionDetail`, extended `DayEntry`. | 2 |
| `src/utils/competition/compose.ts` | `WeekSessionRow`, `daysFromSessions`. Derivation lives here. | 2 |
| `src/utils/competition/score.ts` | `buildDayEntries` fills the new `DayEntry` fields. | 2 |
| `src/test/arena-fixtures.ts` | `makeDays`/`makeSessions` build complete `DayEntry`s. | 2 |
| `supabase/migrations/20260831000000_competition_week_detail.sql` (new) | The new authorization boundary. One function, nothing else. | 3 |
| `src/test/competition-fixtures.ts` | Seeded sessions gain distance and training effects. | 3 |
| `src/utils/competition/competition-rpc.test.ts` | Boundary proof for the new RPC; split `FORBIDDEN` sweep. | 3 |
| `src/utils/competition/queries.ts` | Calls the new RPC. | 4 |
| `src/utils/competition/contract.test.ts` | Real payload → `buildWeekScore`, proving column names match. | 4 |
| `supabase/seed.sql` | Distances and training effects, so a browser can see the feature. | 5 |
| `src/components/arena/workout-box.tsx` | Renders the totals line. | 6 |
| `src/app/arena/daily-showdown.tsx` | Passes totals through; later, the tap and sheet state. | 6, 8 |
| `src/components/ui/dialog.tsx` (new) | shadcn dialog primitive. | 7 |
| `src/app/arena/session-detail-sheet.tsx` (new) | The sheet's content. | 7 |

---

### Task 1: Presentation formatters

**Files:**
- Create: `src/utils/competition/format.ts`
- Test: `src/utils/competition/format.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `formatDuration(minutes: number | null): string`, `formatDistance(km: number | null, decimals: 1 | 2): string`, `formatTe(value: number | null): string`, `formatLoad(value: number | null): string`, `formatSessionDate(iso: string): string`. Every numeric formatter returns the em dash `—` for `null`.

- [ ] **Step 1: Write the failing test**

Create `src/utils/competition/format.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
    formatDistance,
    formatDuration,
    formatLoad,
    formatSessionDate,
    formatTe,
} from './format'

describe('formatDuration', () => {
    it('renders minutes under an hour', () => {
        expect(formatDuration(45)).toBe('45m')
        expect(formatDuration(1)).toBe('1m')
    })

    it('renders whole hours without a stray zero', () => {
        expect(formatDuration(60)).toBe('1h')
        expect(formatDuration(180)).toBe('3h')
    })

    it('renders hours and minutes', () => {
        expect(formatDuration(105)).toBe('1h 45m')
        expect(formatDuration(62)).toBe('1h 2m')
    })

    // Production has duration_minutes nullable even though init.sql does not.
    it('renders an em dash for null', () => {
        expect(formatDuration(null)).toBe('—')
    })

    // A zero-minute session is data, not absence. It must not read as a dash.
    it('renders zero as zero', () => {
        expect(formatDuration(0)).toBe('0m')
    })
})

describe('formatDistance', () => {
    it('renders one decimal for the box face', () => {
        expect(formatDistance(8.2, 1)).toBe('8.2 km')
        expect(formatDistance(11, 1)).toBe('11.0 km')
    })

    it('renders two decimals for the sheet', () => {
        expect(formatDistance(8.2, 2)).toBe('8.20 km')
        expect(formatDistance(18.44, 2)).toBe('18.44 km')
    })

    it('renders an em dash for null', () => {
        expect(formatDistance(null, 1)).toBe('—')
        expect(formatDistance(null, 2)).toBe('—')
    })
})

describe('formatTe', () => {
    it('renders one decimal', () => {
        expect(formatTe(3.4)).toBe('3.4')
        expect(formatTe(0)).toBe('0.0')
        expect(formatTe(5)).toBe('5.0')
    })

    it('renders an em dash for null', () => {
        expect(formatTe(null)).toBe('—')
    })
})

describe('formatLoad', () => {
    it('renders the integer', () => {
        expect(formatLoad(212)).toBe('212')
        expect(formatLoad(0)).toBe('0')
    })

    it('renders an em dash for null', () => {
        expect(formatLoad(null)).toBe('—')
    })
})

describe('formatSessionDate', () => {
    // 2026-08-25 is a Tuesday. A bare 'yyyy-MM-dd' is read at face value, the
    // same rule the RPCs use for sessions.date — no timezone shifting, so the
    // weekday cannot drift by one across a boundary.
    it('renders a short weekday, day, month and year', () => {
        expect(formatSessionDate('2026-08-25')).toBe('Tue 25 Aug 2026')
    })

    it('does not shift the day across a month boundary', () => {
        expect(formatSessionDate('2026-09-01')).toBe('Tue 1 Sep 2026')
    })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/utils/competition/format.test.ts`
Expected: FAIL — `Failed to resolve import "./format"`.

- [ ] **Step 3: Write the implementation**

Create `src/utils/competition/format.ts`:

```ts
import { format, parseISO } from 'date-fns'

/**
 * Presentation formatters for session detail. Pure, no React, no I/O — the
 * Arena's components never format inline, so a change to how a duration reads
 * lands in one place.
 *
 * Every numeric formatter takes `number | null` and renders an em dash for
 * null. That nullability is not theoretical: production has `duration_minutes`,
 * `load`, `distance_km` and `time` nullable while `20260303000000_init.sql`
 * declares three of them NOT NULL, because production's early migrations were
 * applied by hand. A local stack cannot reproduce it, so the types carry it.
 */

/** Em dash, not a hyphen. One place, so the tests and the UI cannot disagree. */
const MISSING = '—'

export function formatDuration(minutes: number | null): string {
    if (minutes === null) return MISSING

    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60

    if (hours === 0) return `${rest}m`
    if (rest === 0) return `${hours}h`

    return `${hours}h ${rest}m`
}

/** 1 decimal on a box face, 2 in the detail sheet. Callers pass which. */
export function formatDistance(km: number | null, decimals: 1 | 2): string {
    if (km === null) return MISSING

    return `${km.toFixed(decimals)} km`
}

export function formatTe(value: number | null): string {
    return value === null ? MISSING : value.toFixed(1)
}

export function formatLoad(value: number | null): string {
    return value === null ? MISSING : String(value)
}

/**
 * A bare 'yyyy-MM-dd' read at face value — the same rule the RPCs apply to
 * sessions.date. parseISO on a date-only string builds a local midnight, so no
 * timezone conversion happens and the day cannot shift.
 */
export function formatSessionDate(iso: string): string {
    return format(parseISO(iso), 'EEE d MMM yyyy')
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/utils/competition/format.test.ts`
Expected: PASS, 13 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/competition/format.ts src/utils/competition/format.test.ts
git commit -m "feat(arena): add session detail presentation formatters"
```

---

### Task 2: Types and composition

**Files:**
- Modify: `src/utils/competition/types.ts`
- Modify: `src/utils/competition/compose.ts`
- Modify: `src/utils/competition/score.ts` (`buildDayEntries` only)
- Modify: `src/test/arena-fixtures.ts`
- Test: `src/utils/competition/compose.test.ts`

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: `SessionDetail`, the extended `DayEntry`, `WeekSessionRow`, and `daysFromSessions(rows: WeekSessionRow[], slot: PlayerSlot): DayEntry[]`. Also `makeSessionDetail(overrides?: Partial<SessionDetail>): SessionDetail` and an extended `makeDays` in `arena-fixtures.ts`, which Tasks 6 and 8 use.

**Why `categories` survives:** `variantFor`, `countPoints`, `countCategory`, `isSafetyNetSecured` and `cellLabel` all read `DayEntry.categories`. Scoring, the safety net and the ghost-box rules are out of this feature's scope and must not be reopened. `categories` is now *derived* from `sessions` inside `daysFromSessions`, so the two cannot drift.

- [ ] **Step 1: Add the types**

In `src/utils/competition/types.ts`, replace the `DayEntry` line:

```ts
export type DayEntry = { day: DayIndex; categories: WorkoutCategory[] }
```

with:

```ts
/**
 * One session, as it crosses the competition boundary. Every numeric field is
 * nullable — see the note in format.ts for why duration and load are too.
 *
 * There is deliberately no session id and no user id here. Nothing in the UI
 * needs one: (slot, date, time) orders the list and keys the elements, and
 * returning an identifier with no consumer only enlarges the surface a future
 * reviewer has to reason about. See the design doc §2.2.
 */
export type SessionDetail = {
    category: WorkoutCategory
    /** The activity type's own name, e.g. 'Morning Run'. Free text, unvalidated. */
    activityName: string
    date: string // 'yyyy-MM-dd', face value
    time: string // 'HH:mm'
    durationMinutes: number | null
    distanceKm: number | null
    aerobicTe: number | null
    anaerobicTe: number | null
    load: number | null
}

export type DayEntry = {
    day: DayIndex
    /**
     * One entry per session, so a double day carries two. Derived from
     * `sessions` and never set independently — scoring and the safety net read
     * this, and a `categories` that disagreed with `sessions` would make the
     * score disagree with the detail behind it.
     */
    categories: WorkoutCategory[]
    /** Chronological within the day. */
    sessions: SessionDetail[]
    /** Sum of the non-null durations, or null when the day has none. */
    totalDurationMinutes: number | null
    /** Sum of the non-null distances, or null when no session recorded one. */
    totalDistanceKm: number | null
}
```

- [ ] **Step 2: Run typecheck to see every site that must change**

Run: `npm run typecheck`
Expected: FAIL. Errors in `compose.ts` (`daysFromCounts`), `score.ts` (`buildDayEntries`) and `src/test/arena-fixtures.ts` (`makeDays`) — each builds a `DayEntry` literal missing the three new fields. This list is the task's work.

- [ ] **Step 3: Write the failing tests for `daysFromSessions`**

In `src/utils/competition/compose.test.ts`, replace the whole `describe('daysFromCounts', ...)` block with:

```ts
describe('daysFromSessions', () => {
    const rows: WeekSessionRow[] = [
        {
            slot: 'p1', day_index: 0, category: 'RUN', activity_name: 'Morning Run',
            session_date: '2026-06-08', session_time: '07:15:00', duration_minutes: 45,
            distance_km: 8.2, aerobic_te: 3.4, anaerobic_te: 0.8, load: 212,
        },
        {
            slot: 'p1', day_index: 0, category: 'GYM', activity_name: 'Evening Gym',
            session_date: '2026-06-08', session_time: '18:40:00', duration_minutes: 60,
            distance_km: null, aerobic_te: 1.2, anaerobic_te: 2.1, load: 148,
        },
        {
            slot: 'p2', day_index: 1, category: 'RUN', activity_name: 'Juoksu',
            session_date: '2026-06-09', session_time: '06:45:00', duration_minutes: 38,
            distance_km: 6.4, aerobic_te: 2.9, anaerobic_te: 1.1, load: 130,
        },
    ]

    it('always returns seven days, Monday first', () => {
        const days = daysFromSessions(rows, 'p1')

        expect(days).toHaveLength(7)
        expect(days.map((day) => day.day)).toEqual([0, 1, 2, 3, 4, 5, 6])
    })

    it('derives categories from the sessions, one per session', () => {
        expect(daysFromSessions(rows, 'p1')[0].categories).toEqual(['RUN', 'GYM'])
    })

    it('ignores the other player rows', () => {
        expect(daysFromSessions(rows, 'p1')[1].sessions).toEqual([])
        expect(daysFromSessions(rows, 'p2')[1].sessions).toHaveLength(1)
    })

    it('carries every session field through, trimming the seconds off time', () => {
        expect(daysFromSessions(rows, 'p1')[0].sessions[0]).toEqual({
            category: 'RUN',
            activityName: 'Morning Run',
            date: '2026-06-08',
            time: '07:15',
            durationMinutes: 45,
            distanceKm: 8.2,
            aerobicTe: 3.4,
            anaerobicTe: 0.8,
            load: 212,
        })
    })

    it('sums the day duration across sessions', () => {
        expect(daysFromSessions(rows, 'p1')[0].totalDurationMinutes).toBe(105)
    })

    // A gym session has no distance. The day's total is the run's alone, and
    // must not be dragged to 0 by the null.
    it('sums only the sessions that recorded a distance', () => {
        expect(daysFromSessions(rows, 'p1')[0].totalDistanceKm).toBe(8.2)
    })

    it('leaves the distance null when no session recorded one', () => {
        const gymOnly = [rows[1]]

        expect(daysFromSessions(gymOnly, 'p1')[0].totalDistanceKm).toBeNull()
        expect(daysFromSessions(gymOnly, 'p1')[0].totalDurationMinutes).toBe(60)
    })

    // Floating point: 8.2 + 3.1 is 11.299999999999999 unrounded, which would
    // render as '11.30 km' in the sheet by luck and could render otherwise.
    it('rounds a summed distance to two decimals', () => {
        const two: WeekSessionRow[] = [
            { ...rows[0], distance_km: 8.2 },
            { ...rows[0], session_time: '19:00:00', distance_km: 3.1 },
        ]

        expect(daysFromSessions(two, 'p1')[0].totalDistanceKm).toBe(11.3)
    })

    // Production nullability drift: duration can be null even though
    // init.sql says otherwise. A day of only such sessions has no total.
    it('leaves the duration null when every session has a null duration', () => {
        const nullDuration = [{ ...rows[0], duration_minutes: null, distance_km: null }]

        expect(daysFromSessions(nullDuration, 'p1')[0].totalDurationMinutes).toBeNull()
    })

    it('leaves untrained days empty with null totals', () => {
        const days = daysFromSessions(rows, 'p1')

        expect(days[2].sessions).toEqual([])
        expect(days[2].categories).toEqual([])
        expect(days[2].totalDurationMinutes).toBeNull()
        expect(days[2].totalDistanceKm).toBeNull()
    })

    it('returns seven empty days for a player with no rows', () => {
        expect(daysFromSessions([], 'p1').every((day) => day.sessions.length === 0)).toBe(true)
    })

    // Unreachable from the RPC, which derives day_index from ISODOW, but the
    // guard exists so a malformed payload cannot write past the array.
    it('drops a row with an out-of-range day index', () => {
        const bad = [{ ...rows[0], day_index: 9 }]

        expect(daysFromSessions(bad, 'p1').every((day) => day.sessions.length === 0)).toBe(true)
    })
})
```

Update the import block at the top of `compose.test.ts`: replace `daysFromCounts` with `daysFromSessions` and `type WeekCountRow` with `type WeekSessionRow`.

- [ ] **Step 4: Run the test to verify it fails**

Run: `npx vitest run src/utils/competition/compose.test.ts`
Expected: FAIL — `daysFromSessions` is not exported.

- [ ] **Step 5: Implement `daysFromSessions` in `compose.ts`**

**This step is purely additive. Keep `WeekCountRow`, keep `daysFromCounts`, and keep
`buildWeekScore`'s existing signature.** `queries.ts` still calls the aggregate
`get_competition_week` RPC until Task 4, and `contract.test.ts` runs that path against a
live database — deleting the count path here would break the production loader two tasks
before its replacement exists, and the only way to bridge the gap is to invent an adapter
that fabricates placeholder session rows. Task 4 deletes the count path at the moment its
last caller goes away.

`daysFromCounts` does need one change: its `DayEntry` literal must fill the three new
fields. It has no session rows to give, and that is the honest representation:

```ts
    const days: DayEntry[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day: day as DayIndex,
        categories: [],
        // The aggregate RPC returns counts, not sessions. Empty rather than
        // fabricated: no caller of this path renders session detail, and
        // inventing placeholder rows would put made-up data in a production
        // loader. Task 4 deletes this function outright.
        sessions: [],
        totalDurationMinutes: null,
        totalDistanceKm: null,
    }))
```

Then add the following alongside it:

```ts
/** One row of `public.get_competition_week_detail()`. */
export type WeekSessionRow = {
    slot: PlayerSlot
    day_index: number
    category: WorkoutCategory
    activity_name: string
    session_date: string
    session_time: string
    duration_minutes: number | null
    distance_km: number | null
    aerobic_te: number | null
    anaerobic_te: number | null
    load: number | null
}

/** Sum of the present values, or null when there are none. Not 0 — a day with
 * no recorded distance has no distance, and rendering it as `0.00 km` would
 * state something false about the workout. */
function sumOrNull(values: (number | null)[]): number | null {
    const present = values.filter((value): value is number => value !== null)

    return present.length === 0 ? null : present.reduce((total, value) => total + value, 0)
}

/** distance_km is NUMERIC(.,2) at rest; summing floats reintroduces error. */
function roundTo2(value: number | null): number | null {
    return value === null ? null : Math.round(value * 100) / 100
}

/**
 * Seven days, Monday first, for one player, from the per-session payload.
 *
 * `categories` is derived here rather than taken from the rows, so the value
 * scoring reads and the list the detail sheet renders come from one place and
 * cannot disagree.
 */
export function daysFromSessions(rows: WeekSessionRow[], slot: PlayerSlot): DayEntry[] {
    const days: DayEntry[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day: day as DayIndex,
        categories: [],
        sessions: [],
        totalDurationMinutes: null,
        totalDistanceKm: null,
    }))

    for (const row of rows) {
        if (row.slot !== slot) continue
        if (row.day_index < 0 || row.day_index > 6) continue

        days[row.day_index].sessions.push({
            category: row.category,
            activityName: row.activity_name,
            date: row.session_date,
            // PostgREST renders a TIME as 'HH:mm:ss'; the UI never shows seconds.
            time: row.session_time.slice(0, 5),
            durationMinutes: row.duration_minutes,
            distanceKm: row.distance_km,
            aerobicTe: row.aerobic_te,
            anaerobicTe: row.anaerobic_te,
            load: row.load,
        })
    }

    for (const day of days) {
        day.categories = day.sessions.map((session) => session.category)
        day.totalDurationMinutes = sumOrNull(day.sessions.map((s) => s.durationMinutes))
        day.totalDistanceKm = roundTo2(sumOrNull(day.sessions.map((s) => s.distanceKm)))
    }

    return days
}
```

Do **not** touch `buildWeekScore` in this task — it keeps taking `WeekCountRow[]` and
calling `daysFromCounts`. `daysFromSessions` ships tested but unwired; Task 4 is what
switches the loader over, which is what Task 4 is for.

- [ ] **Step 6: Fix `buildDayEntries` in `score.ts`**

`buildDayEntries` has no production caller — `compose.ts` composes from the RPC — but it is
exported, tested, and referenced by comments in `src/app/log/actions.ts`. It builds
`DayEntry` literals, so it must fill the new fields. In `score.ts`, change the `entries`
initialiser and the push:

```ts
    const entries: DayEntry[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day: day as DayIndex,
        categories: [],
        // This builder predates session detail and has no session rows to
        // carry — it exists for the raw-rows path, which the Arena no longer
        // takes. A caller that needs detail composes from the RPC instead.
        sessions: [],
        totalDurationMinutes: null,
        totalDistanceKm: null,
    }))
```

The `entries[offset].categories.push(row.category)` line is unchanged.

- [ ] **Step 7: Extend `arena-fixtures.ts`**

In `src/test/arena-fixtures.ts`, add a session builder and make `makeDays` produce complete
`DayEntry`s. Replace the existing `makeDays` with:

```ts
/**
 * One session with plausible values. Overrides only what a test cares about,
 * so a test asserting a null distance says exactly that and nothing else.
 */
export function makeSessionDetail(overrides: Partial<SessionDetail> = {}): SessionDetail {
    return {
        category: 'RUN',
        activityName: 'Morning Run',
        date: '2026-06-08',
        time: '07:15',
        durationMinutes: 45,
        distanceKm: 8.2,
        aerobicTe: 3.4,
        anaerobicTe: 0.8,
        load: 212,
        ...overrides,
    }
}

/**
 * Which categories record a distance. Copied from the app's own default
 * activity types in `src/app/(auth)/actions.ts` — `seedActivities` sets
 * `has_distance` true for Run, Cycling, Swim, Ice Skating and Cross-Country
 * Skiing, and FALSE for Treadmill, Tennis and Gym.
 *
 * Treadmill is the counter-intuitive one and is deliberately absent: a
 * treadmill session records no distance in this app. Do not "complete" this
 * list by adding it.
 *
 * Not derived programmatically from that file on purpose — `seedActivities`
 * takes a `SupabaseClient`, and this module states that it deliberately imports
 * nothing from Supabase so a jsdom component test never pulls a database client
 * into its module graph. The cost is that the two can drift; the comment above
 * names the source so a reader knows where to check.
 *
 * Load-bearing, not decoration. `makeSessionDetail`'s default `distanceKm` is
 * 8.2, so overriding only the category would build a GYM or TREADMILL day
 * carrying 8.2 km — contradicting the rule other tests in this plan assert, and
 * doing it inside `this-week-panel.test.tsx`, `last-week-panel.test.tsx` and
 * `celebration-hydration.test.tsx`, none of which this plan otherwise touches.
 */
const DISTANCE_CATEGORIES = new Set<WorkoutCategory>([
    'RUN',
    'CYCLING',
    'SWIM',
    'SKATING',
    'SKIING',
])

/**
 * Seven days, Monday first. Pass only the days that have workouts.
 *
 * Sessions and totals are derived from the categories given, so a fixture
 * cannot claim two categories and one session. A test needing specific
 * durations or a distance on an unusual category uses `makeDaysFromSessions`.
 */
export function makeDays(byDay: Partial<Record<DayIndex, WorkoutCategory[]>> = {}): DayEntry[] {
    return makeDaysFromSessions(
        Object.fromEntries(
            Object.entries(byDay).map(([day, categories]) => [
                day,
                (categories ?? []).map((category) =>
                    makeSessionDetail({
                        category,
                        distanceKm: DISTANCE_CATEGORIES.has(category) ? 8.2 : null,
                    }),
                ),
            ]),
        ) as Partial<Record<DayIndex, SessionDetail[]>>,
    )
}

/** The same seven days, when a test needs to control each session's values. */
export function makeDaysFromSessions(
    byDay: Partial<Record<DayIndex, SessionDetail[]>> = {},
): DayEntry[] {
    return ([0, 1, 2, 3, 4, 5, 6] as DayIndex[]).map((day) => {
        const sessions = byDay[day] ?? []
        const durations = sessions
            .map((session) => session.durationMinutes)
            .filter((value): value is number => value !== null)
        const distances = sessions
            .map((session) => session.distanceKm)
            .filter((value): value is number => value !== null)

        return {
            day,
            categories: sessions.map((session) => session.category),
            sessions,
            totalDurationMinutes: durations.length
                ? durations.reduce((total, value) => total + value, 0)
                : null,
            totalDistanceKm: distances.length
                ? Math.round(distances.reduce((total, value) => total + value, 0) * 100) / 100
                : null,
        }
    })
}
```

Add `SessionDetail` to the type import block at the top of the file.

- [ ] **Step 8: Run the full test suite and typecheck**

Run: `npm run typecheck && npx vitest run src/utils/competition src/app/arena src/components/arena`
Expected: PASS. Every pre-existing Arena test still passes untouched — that is the proof that scoring, the safety net and the ghost-box rules were not reopened.

- [ ] **Step 9: Commit**

```bash
git add src/utils/competition/types.ts src/utils/competition/compose.ts src/utils/competition/compose.test.ts src/utils/competition/score.ts src/test/arena-fixtures.ts
git commit -m "feat(arena): carry per-session detail and day totals in DayEntry"
```

---

### Task 3: The migration and the security boundary

**Files:**
- Create: `supabase/migrations/20260831000000_competition_week_detail.sql`
- Modify: `src/test/competition-fixtures.ts`
- Modify: `src/utils/competition/competition-rpc.test.ts`
- Modify: `supabase/migrations/20260819040000_competition_rpcs.sql` (header comment only)
- Modify: `AGENTS.md` (multi-user rule 6 only)
- Modify: `docs/ai/feature-requests/2026-08-18-arena-00-index.md` (decisions table row)

**Interfaces:**
- Consumes: `WeekSessionRow` from Task 2 — the SQL column names must match it exactly.
- Produces: `public.get_competition_week_detail(UUID, INT, INT)`, and `addSession(admin, userId, activityTypeId, date, overrides?)` in `competition-fixtures.ts`.

**Requires the local Supabase stack.** Start it with:
`npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime`

- [ ] **Step 1: Give the fixture sessions distances and training effects**

In `src/test/competition-fixtures.ts`, replace `addSession` with:

```ts
/** Per-session values a test wants to pin. Anything omitted gets the default. */
export type SessionOverrides = {
    time?: string
    duration_minutes?: number | null
    distance_km?: number | null
    aerobic_te?: number | null
    anaerobic_te?: number | null
    load?: number | null
}

export async function addSession(
    admin: SupabaseClient,
    userId: string,
    activityTypeId: string,
    date: string,
    overrides: SessionOverrides = {},
): Promise<void> {
    const { error } = await admin.from('sessions').insert({
        user_id: userId,
        activity_type_id: activityTypeId,
        date,
        time: '07:30',
        duration_minutes: 45,
        // Session detail (Wave 8) reads these across the user boundary. They
        // were absent before, which meant every detail assertion would have
        // compared null to null and passed having proved nothing.
        distance_km: 8.2,
        aerobic_te: 3.4,
        anaerobic_te: 0.8,
        load: 100,
        ...overrides,
    })
    expect(error).toBeNull()
}
```

Then in `seedCompetitionFixture`, make player A's Sunday gym distance-free and give player
B's Tuesday run its own values, so the suite has a session with a distance, one without,
and two players whose numbers differ:

```ts
    await addSession(admin, memberAId, aRun, MONDAY)
    await addSession(admin, memberAId, aRun, MONDAY, { time: '18:40', duration_minutes: 30, distance_km: 5.1 })
    // A gym session records no distance. The day total must stay null rather
    // than becoming 0, and the detail sheet must omit the row.
    await addSession(admin, memberAId, aGym, SUNDAY, { distance_km: null, duration_minutes: 60 })
    await addSession(admin, memberAId, aSick, TUESDAY)
    await addSession(admin, memberAId, aRun, PRE_COMPETITION_DATE)

    const bRun = await addActivityType(admin, memberBId, `Run ${stamp}`, 'RUN')
    await addSession(admin, memberBId, bRun, TUESDAY, {
        time: '06:45', duration_minutes: 38, distance_km: 6.4, aerobic_te: 2.9, anaerobic_te: 1.1, load: 130,
    })
```

Update the doc comment above `seedCompetitionFixture` to say player A's Monday holds two
runs of 45 and 30 minutes and the Sunday gym has no distance.

- [ ] **Step 2: Write the failing integration tests**

In `src/utils/competition/competition-rpc.test.ts`, add this `describe` block immediately
after the existing `describe('get_competition_week', ...)` block:

```ts
    describe('get_competition_week_detail', () => {
        async function detail(client: SupabaseClient, isoYear = ISO_YEAR, isoWeek = ISO_WEEK) {
            return client.rpc('get_competition_week_detail', {
                p_competition_id: fixture.competitionId,
                p_iso_year: isoYear,
                p_iso_week: isoWeek,
            })
        }

        // The column contract. This is the primary privacy proof for the new
        // boundary: it fails on any addition or rename, so a later change that
        // starts returning user_id or a session id cannot ship green.
        it('returns exactly the documented columns', async () => {
            const { data, error } = await detail(fixture.memberA)

            expect(error).toBeNull()
            expect(Object.keys(data![0]).sort()).toEqual(
                [
                    'aerobic_te', 'activity_name', 'anaerobic_te', 'category', 'day_index',
                    'distance_km', 'duration_minutes', 'load', 'session_date', 'session_time',
                    'slot',
                ].sort(),
            )
        })

        it('returns one row per scoring session, not one per day', async () => {
            const { data } = await detail(fixture.memberA)
            const mondayP1 = data!.filter(
                (r: { slot: string; day_index: number }) => r.slot === 'p1' && r.day_index === 0,
            )

            expect(mondayP1).toHaveLength(2)
        })

        it('carries the opponent full session detail', async () => {
            const { data } = await detail(fixture.memberA)
            const theirs = data!.find((r: { slot: string }) => r.slot === 'p2')

            expect(theirs).toMatchObject({
                day_index: 1,
                category: 'RUN',
                duration_minutes: 38,
                distance_km: 6.4,
                aerobic_te: 2.9,
                anaerobic_te: 1.1,
                load: 130,
            })
            expect(theirs.activity_name).toContain('Run')
            expect(theirs.session_time).toMatch(/^06:45/)
        })

        it('returns a null distance as null, not zero', async () => {
            const { data } = await detail(fixture.memberA)
            const gym = data!.find((r: { category: string }) => r.category === 'GYM')

            expect(gym.distance_km).toBeNull()
            expect(gym.duration_minutes).toBe(60)
        })

        it('orders rows by slot, then date, then time', async () => {
            const { data } = await detail(fixture.memberA)
            const keys = data!.map(
                (r: { slot: string; session_date: string; session_time: string }) =>
                    `${r.slot} ${r.session_date} ${r.session_time}`,
            )

            expect(keys).toEqual([...keys].sort())
        })

        // The lifetime floor. Without it, a member could ask for a year before
        // the competition existed and read the opponent's pre-competition
        // history — now in full detail rather than as an aggregate.
        it('excludes sessions before started_on', async () => {
            const { data } = await detail(fixture.memberA, PRE_ISO_YEAR, PRE_ISO_WEEK)

            expect(data).toEqual([])
        })

        it('excludes non-scoring activity types', async () => {
            const { data } = await detail(fixture.memberA)

            expect(data!.some((r: { day_index: number; slot: string }) =>
                r.slot === 'p1' && r.day_index === 1)).toBe(false)
        })

        // The authorization boundary. SECURITY DEFINER bypasses RLS entirely,
        // so the membership check is the whole of it.
        it('returns nothing to a non-member', async () => {
            const { data, error } = await detail(fixture.outsider)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })
    })
```

- [ ] **Step 3: Split the FORBIDDEN sweep so it covers the new RPC honestly**

The existing sweep lists `duration_minutes`, `distance_km`, `load`, `aerobic_te` and
`anaerobic_te` as forbidden across all payloads. Those columns are now legitimate on the
new function and remain forbidden on the old three. Leaving the sweep untouched would let
it keep passing while covering nothing of the new boundary — a test passing for the wrong
reason, which is the specific failure Wave 5 recorded five times.

In the `describe('privacy boundary', ...)` block, replace the `FORBIDDEN` constant,
`allPayloads` and the three sweep tests with:

```ts
        // Split deliberately. The three original RPCs are still aggregate-only
        // and must never return a measurement; the detail RPC returns
        // measurements by design (Wave 8) but must still never return an
        // identifier. One combined list could only be satisfied by weakening
        // the guarantee on the original three.
        const FORBIDDEN_ON_AGGREGATES = [
            'duration_minutes',
            'distance_km',
            'load',
            'aerobic_te',
            'anaerobic_te',
            'user_id',
            'session_id',
            'email',
        ]

        const FORBIDDEN_EVERYWHERE = ['user_id', 'session_id', 'email']

        // 'time' is deliberately absent from both lists even though sessions
        // carries a `time` column: it is a substring of the legitimate
        // `timezone` key get_my_competition returns, and of the legitimate
        // `session_time` key the detail RPC returns. Coverage for a leaked
        // `time` column comes from the exact Object.keys assertions instead —
        // do not "fix" this by adding it back.

        async function aggregatePayloads(): Promise<string> {
            const mine = await fixture.memberA.rpc('get_my_competition')
            const week = await fixture.memberA.rpc('get_competition_week', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })
            const year = await fixture.memberA.rpc('get_competition_year', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
            })

            // A vacuous sweep is worse than no sweep: if every RPC errored,
            // each `data` would be null and the sweep would pass having proved
            // nothing. Assert the calls succeeded first.
            expect(mine.error).toBeNull()
            expect(week.error).toBeNull()
            expect(year.error).toBeNull()
            expect(mine.data).toHaveLength(2)
            expect(week.data!.length).toBeGreaterThan(0)
            expect(year.data!.length).toBeGreaterThan(0)

            return JSON.stringify([mine.data, week.data, year.data])
        }

        async function detailPayload(): Promise<string> {
            const detail = await fixture.memberA.rpc('get_competition_week_detail', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })

            expect(detail.error).toBeNull()
            expect(detail.data!.length).toBeGreaterThan(0)

            return JSON.stringify(detail.data)
        }

        async function allPayloads(): Promise<string> {
            return `${await aggregatePayloads()}${await detailPayload()}`
        }

        it('leaks no measurement through the three aggregate RPCs', async () => {
            const payload = await aggregatePayloads()

            for (const column of FORBIDDEN_ON_AGGREGATES) {
                expect(payload).not.toContain(column)
            }
        })

        it('leaks no identifier through any RPC, detail included', async () => {
            const payload = await allPayloads()

            for (const column of FORBIDDEN_EVERYWHERE) {
                expect(payload).not.toContain(column)
            }
        })

        // The detail RPC returns activity_name, which is free text either
        // player typed. The fixture's names contain no '@', so this stays a
        // valid email sweep — if a future fixture names an activity with an
        // '@' this will fail, and the fix is to rename the fixture activity,
        // not to drop the sweep.
        it('leaks no email address through any RPC', async () => {
            const payload = await allPayloads()

            expect(payload).not.toContain('@')
        })

        it('leaks no session id through any RPC', async () => {
            const { data: sessions } = await admin.from('sessions').select('id').eq('user_id', fixture.memberBId)
            const payload = await allPayloads()

            expect(sessions!.length).toBeGreaterThan(0)
            for (const session of sessions!) {
                expect(payload).not.toContain(session.id)
            }
        })
```

Also extend the existing anon-execution test at the bottom of the file: add a fourth call
and a fourth assertion.

```ts
            const detail = await anon.rpc('get_competition_week_detail', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })

            expect(detail.error).not.toBeNull()
```

- [ ] **Step 4: Run the tests to verify they fail**

Run: `npx vitest run src/utils/competition/competition-rpc.test.ts`
Expected: FAIL — every `get_competition_week_detail` call errors with
`Could not find the function public.get_competition_week_detail`.

- [ ] **Step 5: Write the migration**

Create `supabase/migrations/20260831000000_competition_week_detail.sql`:

```sql
-- RLS intent: this migration relaxes NO policy. It adds one SECURITY DEFINER
-- function and nothing else — no table, no column, no policy, no grant on any
-- table. Every ownership policy on sessions and activity_types is untouched.
--
-- It DOES widen what crosses between the two competitors, deliberately, and it
-- is the first migration in this app to do so. Until now the Arena's cross-user
-- reads were aggregate-only: 20260819040000_competition_rpcs.sql returns counts
-- and its header says it returns "never a session id, a user id, a duration, a
-- distance, a load, a training effect, a time of day, or an email". That is
-- still true OF THOSE THREE FUNCTIONS, and a test now holds them to it.
--
-- This function returns, per scoring session, for BOTH members: the activity
-- type's own name, the date, the time of day, the duration, the distance, both
-- training effects and the load. Design:
-- docs/superpowers/specs/2026-08-31-arena-session-detail-design.md §2.
--
-- What it still never returns: the session id, the user id, the email. Nothing
-- in the UI needs an identifier — (slot, session_date, session_time) orders and
-- keys the list — and competition-rpc.test.ts asserts the exact column list, so
-- adding one fails a test rather than shipping.
--
-- The authorization boundary is unchanged in kind: SECURITY DEFINER bypasses
-- RLS entirely, so the membership check below is the whole of it, the
-- started_on floor is the whole of the lifetime limit, and search_path is
-- emptied so no caller-controlled schema can shadow a table.
--
-- A NEW NAME, not a reshaped get_competition_week. Changing that function's
-- RETURNS TABLE in place would keep its name and argument list identical while
-- changing its columns, so between this migration and the app deploy the live
-- app would read the columns it expects as undefined and render both players
-- as having trained zero times — silently, with no error. A new name makes
-- this migration purely additive and the deploy order irrelevant.
--
-- get_competition_week is left in place and becomes unused. A later contract
-- migration drops it, once nothing has referenced it through a full release.

DROP FUNCTION IF EXISTS public.get_competition_week_detail(UUID, INT, INT);

-- Aliased as atype, never at: AT is a SQL keyword (AT TIME ZONE).
--
-- sessions.date is a bare DATE. It carries no instant, so there is nothing to
-- convert into the competition's timezone — it is already the wall-clock day
-- the user picked. The competition timezone still decides which week is
-- current, but that question is answered in week.ts, not here.
CREATE OR REPLACE FUNCTION public.get_competition_week_detail(
    p_competition_id UUID,
    p_iso_year INT,
    p_iso_week INT
)
RETURNS TABLE (
    slot TEXT,
    day_index INT,
    category TEXT,
    activity_name TEXT,
    session_date DATE,
    session_time TIME,
    duration_minutes INT,
    distance_km NUMERIC,
    aerobic_te NUMERIC,
    anaerobic_te NUMERIC,
    load INT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
    -- The authorization boundary. Everything past this point reads both
    -- players' rows with RLS bypassed, so it stays the first statement.
    IF NOT EXISTS (
        SELECT 1
        FROM public.competition_members m
        WHERE m.competition_id = p_competition_id
          AND m.user_id = auth.uid()
    ) THEN
        RETURN;
    END IF;

    -- Every column reference is alias-qualified on purpose: RETURNS TABLE
    -- declares output parameters of these names, and in plpgsql an unqualified
    -- reference to one raises "column reference is ambiguous" at call time,
    -- not at creation.
    --
    -- s.date >= c.started_on is the competition's lifetime floor. Without it,
    -- p_iso_year/p_iso_week are caller-supplied and unconstrained: any member
    -- could ask for a year before the competition existed and read the
    -- opponent's full pre-competition training history — in detail, now that
    -- this function returns detail. The membership check above proves who may
    -- ask; this line limits what they may ask about.
    RETURN QUERY
    SELECT m.slot,
           (EXTRACT(ISODOW FROM s.date)::INT - 1),
           COALESCE(atype.category, 'OTHER'),
           atype.name,
           s.date,
           s.time,
           s.duration_minutes,
           s.distance_km,
           s.aerobic_te,
           s.anaerobic_te,
           s.load
    FROM public.competition_members m
    JOIN public.competitions c ON c.id = m.competition_id
    JOIN public.sessions s ON s.user_id = m.user_id
    JOIN public.activity_types atype ON atype.id = s.activity_type_id
    WHERE m.competition_id = p_competition_id
      AND atype.scores_points
      AND s.date >= c.started_on
      AND EXTRACT(ISOYEAR FROM s.date)::INT = p_iso_year
      AND EXTRACT(WEEK FROM s.date)::INT = p_iso_week
    ORDER BY m.slot, s.date, s.time;
END;
$fn$;

-- Postgres grants EXECUTE to PUBLIC by default when a function is created, so
-- the REVOKE is not optional — without it, GRANT ... TO authenticated leaves
-- the function callable by every role including anon, which every browser
-- holds through the publishable key.
REVOKE EXECUTE ON FUNCTION public.get_competition_week_detail(UUID, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_competition_week_detail(UUID, INT, INT) TO authenticated;
```

- [ ] **Step 6: Apply the migration locally and run the tests**

Run: `npx supabase db reset`
Expected: every migration replays from empty with no error.

Run: `npx vitest run src/utils/competition/competition-rpc.test.ts`
Expected: PASS, including the eight new detail tests and the four rewritten sweep tests.

- [ ] **Step 7: Correct the three documents that now state the opposite**

In `supabase/migrations/20260819040000_competition_rpcs.sql`, change the third sentence of
the header from a claim about the app to a claim about this file:

```
-- app happens through the three SECURITY DEFINER functions below, each of
-- which verifies competition membership before returning a single row, and
-- each of which returns aggregates only — never a session id, a user id, a
-- duration, a distance, a load, a training effect, a time of day, or an email.
```

becomes:

```
-- The three SECURITY DEFINER functions below each verify competition
-- membership before returning a row, and each returns aggregates only — never
-- a session id, a user id, a duration, a distance, a load, a training effect,
-- a time of day, or an email. That is still true of these three, and
-- competition-rpc.test.ts holds them to it.
--
-- It is no longer true of the Arena as a whole. 20260831000000_competition_
-- week_detail.sql (Wave 8) adds a fourth function that returns per-session
-- duration, distance, both training effects, load, time of day and the
-- activity type's own name, to both competitors. It still returns no session
-- id, user id or email. See docs/superpowers/specs/2026-08-31-arena-session-
-- detail-design.md §2.
```

In `AGENTS.md`, replace multi-user rule 6 with:

```
6. **The Arena's cross-user reads are the one sanctioned exception.** They go
   through `SECURITY DEFINER` RPCs that verify competition membership, floor
   at the competition's `started_on`, and are limited to sessions whose
   activity type scores points — and through `competition_events`, which holds
   no identifying column. Three of those RPCs are aggregate-only
   (`20260819040000`). The fourth, `get_competition_week_detail`
   (`20260831000000`, Wave 8), returns per-session duration, distance, both
   training effects, load, time of day and the activity type's free-text name
   to both competitors: an intentional widening, specified in
   `docs/superpowers/specs/2026-08-31-arena-session-detail-design.md` §2. **No
   RPC returns a session id, a user id, or an email**, and
   `competition-rpc.test.ts` asserts each one's exact column list, so adding a
   column fails a test rather than shipping. Raw `sessions` rows still never
   cross — every cross-user read is a projection chosen here.
```

In `docs/ai/feature-requests/2026-08-18-arena-00-index.md`, the decisions-table row
currently carries a "Superseded on 2026-08-31" annotation added when the spec landed.
Replace the whole cell with the settled wording:

```
| How does a player see their opponent's data? | **Via `SECURITY DEFINER` RPCs that verify membership, floor at `started_on`, and return a fixed column list.** No RLS policy is relaxed and raw `sessions` rows never cross. Aggregate-only until Wave 8 (2026-08-31), which added a fourth RPC returning per-session duration, distance, training effects, load, time and activity name to both players. No RPC returns a session id, a user id or an email. |
```

- [ ] **Step 8: Verify nothing else regressed**

Run: `npm run typecheck && npm run lint && npm run test`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20260831000000_competition_week_detail.sql supabase/migrations/20260819040000_competition_rpcs.sql src/test/competition-fixtures.ts src/utils/competition/competition-rpc.test.ts AGENTS.md docs/ai/feature-requests/2026-08-18-arena-00-index.md
git commit -m "feat(arena): add get_competition_week_detail and widen the documented boundary"
```

---

### Task 4: Wire the loader to the new RPC

**Files:**
- Modify: `src/utils/competition/queries.ts`
- Test: `src/utils/competition/contract.test.ts`, `src/utils/competition/queries.test.ts`

**Interfaces:**
- Consumes: `get_competition_week_detail` (Task 3), `WeekSessionRow` and `buildWeekScore` (Task 2).
- Produces: `loadArenaScreen` returning `WeekScore`s whose `DayEntry`s carry sessions and totals. Tasks 6 and 8 render them.

- [ ] **Step 1: Write the failing contract test**

`contract.test.ts` is the only place the real RPC payload meets `compose.ts`, so a column
renamed on either side surfaces here as `undefined` rather than as a type error. In
`src/utils/competition/contract.test.ts`, replace the `get_competition_week` call inside
`composes a WeekScore from the real RPC payloads` with the detail RPC, change the cast to
`WeekSessionRow[]`, update the import, and add these assertions to that test:

```ts
        const monday = score!.p1.days[0]

        // Column names match: a rename on either side lands here as undefined.
        expect(monday.sessions).toHaveLength(2)
        expect(monday.sessions[0].activityName).toContain('Run')
        expect(monday.sessions[0].time).toMatch(/^\d{2}:\d{2}$/)
        expect(monday.totalDurationMinutes).toBe(75)
        expect(monday.totalDistanceKm).toBe(13.3)

        // The gym session on Sunday recorded no distance.
        expect(score!.p1.days[6].totalDistanceKm).toBeNull()
        expect(score!.p1.days[6].totalDurationMinutes).toBe(60)

        // Scoring is unchanged by the switch to per-session rows.
        expect(score!.p1.points).toBe(3)
```

Update the suite's `guardCIStackDown` reason string to name
`20260831000000_competition_week_detail.sql` alongside the older migration.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/utils/competition/contract.test.ts`
Expected: FAIL — `queries.ts` has not changed yet, but this test calls the RPC directly, so
it fails on the assertions if `compose.ts` is fed the wrong shape. Confirm the failure is an
assertion, not a missing function.

- [ ] **Step 3: Switch `buildWeekScore` to sessions and delete the count path**

Task 2 left both paths in place deliberately. This is where the old one dies, because
this is where its last caller goes away. In `src/utils/competition/compose.ts`:

- change `buildWeekScore`'s second parameter from `counts: WeekCountRow[]` to
  `sessions: WeekSessionRow[]`, and its `player` helper's first line from
  `const days = daysFromCounts(counts, slot)` to `const days = daysFromSessions(sessions, slot)`
- delete `daysFromCounts` and the `WeekCountRow` type outright
- delete the `daysFromCounts` describe block from `compose.test.ts` if Task 2 left one

Leaving either behind is not harmless: a second composition path that no caller uses is
exactly the kind of thing a later reader wires up by accident.

- [ ] **Step 4: Point `queries.ts` at the new RPC**

In `src/utils/competition/queries.ts`, change the import of `type WeekCountRow` to
`type WeekSessionRow`, and in `weekScoreFor` change the call and the cast:

```ts
    const { data, error } = await supabase.rpc('get_competition_week_detail', {
        p_competition_id: context.competitionId,
        p_iso_year: isoYear,
        p_iso_week: isoWeek,
    })

    if (error) {
        console.error('Failed to load competition week:', error.message)
        return null
    }

    return buildWeekScore(members, (data ?? []) as WeekSessionRow[], isoYear, isoWeek, now)
```

Add a line to the file's top doc comment, after the sentence about the three aggregate RPCs:

```
 * As of Wave 8 the week RPC is `get_competition_week_detail`, which returns one
 * row per session rather than a per-day count. `get_competition_week` still
 * exists in the database and has no caller — a later contract migration drops
 * it. Do not "restore" it here.
```

- [ ] **Step 5: Update the queries unit test's RPC name**

In `src/utils/competition/queries.test.ts`, replace every `'get_competition_week'` string
used to stub or assert the week call with `'get_competition_week_detail'`, and update any
stubbed row literal to the `WeekSessionRow` shape from Task 2.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run src/utils/competition`
Expected: PASS. `contract.test.ts` runs against the live local stack and is the test that
proves the SQL column names and `WeekSessionRow` agree — if it skips, the stack is down
and you have not verified the thing this task exists to verify.

- [ ] **Step 7: Commit**

```bash
git add src/utils/competition/queries.ts src/utils/competition/queries.test.ts src/utils/competition/contract.test.ts src/utils/competition/compose.ts src/utils/competition/compose.test.ts
git commit -m "feat(arena): load week screens from the session detail RPC"
```

---

### Task 5: Seed data a browser can actually see

**Files:**
- Modify: `supabase/seed.sql`

**Interfaces:**
- Consumes: nothing.
- Produces: a local database where every box face shows a duration, some show a distance,
  and the detail sheet has non-null training effects to render. Task 9's browser pass
  depends entirely on this.

**Why this is a task and not a footnote:** `seed.sql` sets only `duration_minutes` and
`load` today. Without this, every card in the new sheet shows three dashes and no box face
ever shows a distance — three of the four things this feature exists to display would be
unverifiable in a browser. AGENTS.md records this exact failure for Wave 3, whose four
browser checks went unperformed because the seed could not render the screen.

- [ ] **Step 1: Give the current week's sessions distances and training effects**

In `supabase/seed.sql`, replace the current-week INSERT's column list and values:

```sql
INSERT INTO public.sessions (user_id, activity_type_id, date, time, duration_minutes, distance_km, aerobic_te, anaerobic_te, load)
VALUES
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date,     '07:30', 45,  8.20, 3.4, 0.8, 110),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date,     '18:00', 30,  5.10, 2.6, 0.4,  70),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000002', date_trunc('week', CURRENT_DATE)::date + 2, '17:15', 60,  NULL, 1.9, 2.4, 120),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000003', date_trunc('week', CURRENT_DATE)::date + 4, '19:00', 90,  NULL, 2.8, 1.6, 140),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date + 1, '06:45', 50, 10.40, 3.1, 1.1, 130),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000003', date_trunc('week', CURRENT_DATE)::date + 3, '16:30', 75, 32.60, 3.6, 0.6, 150),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000002', date_trunc('week', CURRENT_DATE)::date + 5, '11:00', 55,  NULL, 2.2, 2.9, 100);
```

Add a comment above it:

```sql
-- Distances only on the types that have them (Run, Cycling); Gym and Tennis
-- carry NULL, which is what proves the box face omits a distance rather than
-- printing 0 km. Ada's Monday holds two runs, so it is the double-box day that
-- exercises the summed duration (75m) and summed distance (13.30 km) at once.
-- Linus's Thursday cycle is the widest value on the grid (1h 15m · 32.6 km)
-- and is the one to check for overflow at 360 px.
```

- [ ] **Step 2: Do the same for last week's sessions**

Replace the last-week INSERT's column list and values:

```sql
INSERT INTO public.sessions (user_id, activity_type_id, date, time, duration_minutes, distance_km, aerobic_te, anaerobic_te, load)
VALUES
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date - 7, '07:30', 45, 8.20, 3.4, 0.8, 110),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date - 5, '07:30', 50, 9.05, 3.5, 0.9, 120),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date - 3, '07:30', 40, 7.30, 3.0, 0.7, 100),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000002', date_trunc('week', CURRENT_DATE)::date - 2, '17:15', 60, NULL, 1.9, 2.4, 120),
    ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000003', date_trunc('week', CURRENT_DATE)::date - 1, '19:00', 90, NULL, 2.8, 1.6, 140),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000001', date_trunc('week', CURRENT_DATE)::date - 6, '06:45', 50, 10.40, 3.1, 1.1, 130),
    ('22222222-2222-4222-8222-222222222222', 'b0000000-0000-4000-8000-000000000002', date_trunc('week', CURRENT_DATE)::date - 4, '11:00', 55,  NULL, 2.2, 2.9, 100);
```

- [ ] **Step 3: Leave the non-scoring Sick session and the historical weeks alone**

The Sick INSERT and the modulo-generated older weeks keep their current columns. The Sick
session never reaches the Arena (`scores_points = false`), and the older weeks only feed the
All-Time grid, which this feature does not touch. Adding values there would be noise.

- [ ] **Step 4: Replay and verify the seed**

Run: `npx supabase db reset`
Expected: migrations replay and the seed loads with no error.

Verify the data is actually shaped as intended:

`psql` is not on this machine's PATH, but the stack's database container carries it. Run it
through Docker rather than installing anything:

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT s.date, s.time, s.duration_minutes, s.distance_km, s.aerobic_te, s.load, a.name FROM sessions s JOIN activity_types a ON a.id = s.activity_type_id WHERE s.date >= date_trunc('week', CURRENT_DATE)::date ORDER BY s.date, s.time;"
```

Expected: **eight** rows — the seven scoring sessions plus the non-scoring Sick session,
which falls in the current week and which this query does not filter out. **Four** carry a
`distance_km`: Ada's two Monday runs, Linus's Tuesday run and his Thursday cycle. (Three
activity *types* record a distance, but Ada logs two runs, so four *rows* do.) **Seven**
carry an `aerobic_te` — every scoring row. The Sick row has neither, which is correct and
deliberately untouched.

The arithmetic that matters for Task 9: Ada's Monday sums to 75 min / 13.30 km and Linus's
Thursday is 75 min / 32.60 km, rendering as `1h 15m · 13.3 km` and `1h 15m · 32.6 km`.

- [ ] **Step 5: Commit**

```bash
git add supabase/seed.sql
git commit -m "chore(arena): seed distances and training effects so session detail is visible locally"
```

---

### Task 6: Duration and distance on the box face

**Files:**
- Modify: `src/components/arena/workout-box.tsx`
- Modify: `src/components/arena/workout-box.test.tsx`
- Modify: `src/app/arena/daily-showdown.tsx`
- Modify: `src/app/arena/daily-showdown.test.tsx`

**Interfaces:**
- Consumes: `DayEntry` (Task 2), `formatDuration` / `formatDistance` (Task 1).
- Produces: `WorkoutBox` accepting `totalDurationMinutes?: number | null` and
  `totalDistanceKm?: number | null`; `cellLabel(day: DayIndex, name: string, entry: DayEntry): string`.
  Task 8 builds the tap on top of this.

- [ ] **Step 1: Write the failing `WorkoutBox` tests**

Add to `src/components/arena/workout-box.test.tsx`:

```ts
describe('WorkoutBox totals', () => {
    it('renders the duration under the category', () => {
        render(
            <WorkoutBox
                variant="single"
                categories={['RUN']}
                accent="cyan"
                totalDurationMinutes={45}
                totalDistanceKm={null}
            />,
        )

        expect(screen.getByTestId('workout-box')).toHaveTextContent('45m')
    })

    it('renders the distance beside the duration when the day has one', () => {
        render(
            <WorkoutBox
                variant="single"
                categories={['RUN']}
                accent="cyan"
                totalDurationMinutes={45}
                totalDistanceKm={8.2}
            />,
        )

        expect(screen.getByTestId('workout-totals')).toHaveTextContent('45m · 8.2 km')
    })

    // A gym day has no distance. Printing '0 km' would state something false.
    it('omits the distance entirely when the day recorded none', () => {
        render(
            <WorkoutBox
                variant="single"
                categories={['GYM']}
                accent="cyan"
                totalDurationMinutes={60}
                totalDistanceKm={null}
            />,
        )

        // '1h', not '60m' — formatDuration renders a whole hour without a
        // stray zero-minutes suffix. See Task 1's format.test.ts.
        expect(screen.getByTestId('workout-totals')).toHaveTextContent('1h')
        expect(screen.getByTestId('workout-totals')).not.toHaveTextContent('km')
    })

    it('renders the summed totals on a double box', () => {
        render(
            <WorkoutBox
                variant="double"
                categories={['RUN', 'GYM']}
                accent="cyan"
                totalDurationMinutes={105}
                totalDistanceKm={8.2}
            />,
        )

        expect(screen.getByTestId('workout-totals')).toHaveTextContent('1h 45m · 8.2 km')
    })

    it('renders an em dash when the duration is null but the day has workouts', () => {
        render(
            <WorkoutBox
                variant="single"
                categories={['RUN']}
                accent="cyan"
                totalDurationMinutes={null}
                totalDistanceKm={null}
            />,
        )

        expect(screen.getByTestId('workout-totals')).toHaveTextContent('—')
    })

    // The ghost is the viewer's ABSENCE. Numbers there would read as a workout.
    it.each(['ghost', 'empty', 'locked'] as const)('renders no totals on a %s box', (variant) => {
        render(
            <WorkoutBox
                variant={variant}
                accent="cyan"
                totalDurationMinutes={45}
                totalDistanceKm={8.2}
            />,
        )

        expect(screen.queryByTestId('workout-totals')).toBeNull()
    })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/components/arena/workout-box.test.tsx`
Expected: FAIL — `workout-totals` testid not found.

- [ ] **Step 3: Implement the totals line**

In `src/components/arena/workout-box.tsx`, add the imports and two props, and render the
line. Add to the imports:

```ts
import { formatDistance, formatDuration } from '@/utils/competition/format'
```

Add to `WorkoutBoxProps`:

```ts
    /**
     * The day's totals, summed across every session that day. Rendered only on
     * the filled variants — a ghost box is the viewer's absence, and numbers
     * there would read as a workout they did not do.
     */
    totalDurationMinutes?: number | null
    totalDistanceKm?: number | null
```

Add them to the destructured parameters with `totalDurationMinutes = null,
totalDistanceKm = null,` and render, immediately after the `shown.map(...)` block:

```tsx
            {(effectiveVariant === 'single' || effectiveVariant === 'double') && (
                <span
                    data-testid="workout-totals"
                    // Deliberately NOT inheriting the category line's
                    // tracking-wider font-black: at 360 px a column is roughly
                    // 148 px and the widest realistic value ('1h 15m · 32.6 km')
                    // does not fit at that weight and letter-spacing.
                    //
                    // normal-case is load-bearing for the same reason. The cva
                    // base sets `uppercase` and text-transform inherits, so
                    // without this the line renders '8.2 KM' — wider than the
                    // lowercase worst case measured above, and invisible to
                    // vitest, since toHaveTextContent reads textContent, which
                    // text-transform does not touch.
                    className="text-[0.625rem] font-semibold tracking-normal normal-case tabular-nums"
                >
                    {formatDuration(totalDurationMinutes)}
                    {totalDistanceKm !== null && ` · ${formatDistance(totalDistanceKm, 1)}`}
                </span>
            )}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/components/arena/workout-box.test.tsx`
Expected: PASS.

- [ ] **Step 5: Write the failing `daily-showdown` tests**

In `src/app/arena/daily-showdown.test.tsx`, replace the `describe('cellLabel', ...)` block
and add a totals assertion:

```ts
import { makeDaysFromSessions, makeSessionDetail } from '@/test/arena-fixtures'

describe('cellLabel', () => {
    const monday = makeDaysFromSessions({
        0: [makeSessionDetail({ category: 'RUN', durationMinutes: 45, distanceKm: 8.2 })],
    })[0]

    const wednesday = makeDaysFromSessions({
        2: [
            makeSessionDetail({ category: 'RUN', durationMinutes: 45, distanceKm: 8.2 }),
            makeSessionDetail({ category: 'GYM', durationMinutes: 60, distanceKm: null }),
        ],
    })[2]

    it('names the day, the player, the categories and the totals', () => {
        expect(cellLabel(0, 'Ada', monday)).toBe('Monday, Ada: RUN, 45m, 8.2 km')
    })

    it('sums a double day and omits a distance the day does not have', () => {
        expect(cellLabel(2, 'Ada', wednesday)).toBe('Wednesday, Ada: RUN, GYM, 1h 45m, 8.2 km')
    })

    it('announces an empty day plainly, with no totals', () => {
        const empty = makeDaysFromSessions({})[3]

        expect(cellLabel(3, 'Ada', empty)).toBe('Thursday, Ada: no workout')
    })
})

describe('DailyShowdown totals', () => {
    it('renders each player day totals on their own box', () => {
        render(<DailyShowdown left={ada} right={linus} />)

        expect(screen.getByTestId('showdown-left-0')).toHaveTextContent('45m')
        expect(screen.getByTestId('showdown-right-2')).toHaveTextContent('45m')
    })

    // Holds makeDays' DISTANCE_CATEGORIES rule to an observable consequence.
    // Without it the fixture hands every category makeSessionDetail's default
    // 8.2 km, and this suite plus three panel suites render a distance on a
    // box whose activity does not record one.
    //
    // TREADMILL is here because it is the trap: it reads like a running
    // category but seedActivities gives it has_distance: false, and a set
    // written from intuition rather than from that file gets it wrong.
    // The two tables together cover all nine WorkoutCategory values, so a
    // category added later without a decision here fails neither — check that
    // the union still matches the type when one is added.
    it.each(['GYM', 'TENNIS', 'TREADMILL', 'OTHER'] as const)(
        'renders no distance for a %s-only day',
        (category) => {
            const noDistance = makePlayerWeek({ days: makeDays({ 0: [category] }) })

            render(<DailyShowdown left={noDistance} right={linus} />)

            expect(screen.getByTestId('showdown-left-0')).toHaveTextContent('45m')
            expect(screen.getByTestId('showdown-left-0')).not.toHaveTextContent('km')
        },
    )

    it.each(['RUN', 'CYCLING', 'SWIM', 'SKATING', 'SKIING'] as const)(
        'renders a distance for a %s-only day',
        (category) => {
            const withDistance = makePlayerWeek({ days: makeDays({ 0: [category] }) })

            render(<DailyShowdown left={withDistance} right={linus} />)

            expect(screen.getByTestId('showdown-left-0')).toHaveTextContent('8.2 km')
        },
    )
})
```

- [ ] **Step 6: Run the test to verify it fails**

Run: `npx vitest run src/app/arena/daily-showdown.test.tsx`
Expected: FAIL — `cellLabel` still takes a category array.

- [ ] **Step 7: Pass the totals through `daily-showdown.tsx`**

Change the `cellLabel` signature and the `Cell` component. Add to the imports:

```ts
import { formatDistance, formatDuration } from '@/utils/competition/format'
import type { DayEntry, DayIndex, PlayerSide, PlayerWeek, WorkoutCategory } from '@/utils/competition/types'
```

Replace `cellLabel`:

```ts
export function cellLabel(day: DayIndex, name: string, entry: DayEntry): string {
    if (entry.categories.length === 0) return `${DAY_NAMES[day]}, ${name}: no workout`

    const parts = [entry.categories.join(', '), formatDuration(entry.totalDurationMinutes)]
    if (entry.totalDistanceKm !== null) parts.push(formatDistance(entry.totalDistanceKm, 1))

    return `${DAY_NAMES[day]}, ${name}: ${parts.join(', ')}`
}
```

Change `Cell` to take the whole entry rather than a category array. Replace its `mine`
prop with `entry: DayEntry`, and its body:

```tsx
    const variant = variantFor(entry.categories, theirs, showGhosts)

    return (
        <div role="img" aria-label={cellLabel(day, name, entry)} data-testid={`showdown-${side}-${day}`}>
            <WorkoutBox
                variant={variant}
                categories={entry.categories}
                accent={accent}
                desaturated={desaturated}
                pulse={variant === 'ghost' && day === todayIndex}
                animate={animate}
                totalDurationMinutes={entry.totalDurationMinutes}
                totalDistanceKm={entry.totalDistanceKm}
            />
        </div>
    )
```

In `DailyShowdown`'s map, replace the two `const leftCategories = ...` lines with entries
and pass them:

```tsx
                const emptyDay: DayEntry = {
                    day,
                    categories: [],
                    sessions: [],
                    totalDurationMinutes: null,
                    totalDistanceKm: null,
                }
                const leftEntry = left.days[day] ?? emptyDay
                const rightEntry = right.days[day] ?? emptyDay
```

and change each `<Cell>`'s `mine={leftCategories}` / `theirs={rightCategories}` to
`entry={leftEntry}` / `theirs={rightEntry.categories}`, and the mirror for the right side.

- [ ] **Step 8: Run the whole Arena suite**

Run: `npx vitest run src/app/arena src/components/arena && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/components/arena/workout-box.tsx src/components/arena/workout-box.test.tsx src/app/arena/daily-showdown.tsx src/app/arena/daily-showdown.test.tsx
git commit -m "feat(arena): show day duration and distance on every workout box"
```

---

### Task 7: The dialog primitive and the sheet content

**Files:**
- Create: `src/components/ui/dialog.tsx`
- Create: `src/app/arena/session-detail-sheet.tsx`
- Test: `src/app/arena/session-detail-sheet.test.tsx`

**Interfaces:**
- Consumes: `SessionDetail` (Task 2), all five formatters (Task 1), `PlayerAccent`.
- Produces: `<SessionDetailSheet open onOpenChange playerName date sessions accent />`.
  Task 8 mounts it.

- [ ] **Step 1: Add the dialog primitive**

Create `src/components/ui/dialog.tsx`, following the house shadcn style already used by
`collapsible.tsx` — the unified `radix-ui` package, `data-slot` attributes, no wrapper logic:

```tsx
"use client"

import { Dialog as DialogPrimitive } from "radix-ui"
import { XIcon } from "lucide-react"
import { cn } from "@/lib/utils"

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/70 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0",
        className,
      )}
      {...props}
    />
  )
}

/**
 * Anchored to the bottom of the viewport, not centred: this app is mobile-first
 * and a sheet that rises from the bottom keeps the grid it came from visible
 * above it. `max-h` plus `overflow-y-auto` so a day with several sessions
 * scrolls inside the sheet rather than growing past the screen.
 */
function DialogContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl border-t bg-background p-4 pb-8 shadow-lg",
          "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:slide-in-from-bottom data-[state=closed]:slide-out-to-bottom motion-reduce:animate-none",
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="absolute top-4 right-4 flex size-11 items-center justify-center rounded-md opacity-70 transition-opacity hover:opacity-100">
          <XIcon className="size-5" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg font-black tracking-wide uppercase", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
}
```

- [ ] **Step 2: Write the failing sheet tests**

Create `src/app/arena/session-detail-sheet.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeSessionDetail } from '@/test/arena-fixtures'
import { SessionDetailSheet } from './session-detail-sheet'

const run = makeSessionDetail({
    category: 'RUN',
    activityName: 'Morning Run',
    date: '2026-08-25',
    time: '07:15',
    durationMinutes: 45,
    distanceKm: 8.2,
    aerobicTe: 3.4,
    anaerobicTe: 0.8,
    load: 212,
})

const gym = makeSessionDetail({
    category: 'GYM',
    activityName: 'Evening Gym',
    time: '18:40',
    durationMinutes: 60,
    distanceKm: null,
    aerobicTe: 1.2,
    anaerobicTe: 2.1,
    load: 148,
})

function renderSheet(sessions = [run], onOpenChange = vi.fn()) {
    render(
        <SessionDetailSheet
            open
            onOpenChange={onOpenChange}
            playerName="Ada"
            date="2026-08-25"
            sessions={sessions}
            accent="cyan"
        />,
    )
    return onOpenChange
}

describe('SessionDetailSheet', () => {
    it('titles the sheet with the player and the date', () => {
        renderSheet()

        expect(screen.getByRole('dialog')).toHaveTextContent('Ada')
        expect(screen.getByRole('dialog')).toHaveTextContent('Tue 25 Aug 2026')
    })

    it('renders every stat of a session', () => {
        renderSheet()
        const card = screen.getByTestId('session-card-0')

        expect(card).toHaveTextContent('Morning Run')
        expect(card).toHaveTextContent('07:15')
        expect(card).toHaveTextContent('45m')
        expect(card).toHaveTextContent('8.20 km')
        expect(card).toHaveTextContent('3.4')
        expect(card).toHaveTextContent('0.8')
        expect(card).toHaveTextContent('212')
    })

    it('renders one card per session, in the order given', () => {
        renderSheet([run, gym])

        expect(screen.getAllByTestId(/^session-card-/)).toHaveLength(2)
        expect(screen.getByTestId('session-card-0')).toHaveTextContent('Morning Run')
        expect(screen.getByTestId('session-card-1')).toHaveTextContent('Evening Gym')
    })

    // A gym session has no distance. The row is omitted, not dashed — a dash
    // would imply the value is missing rather than inapplicable.
    it('omits the distance row for a session without one', () => {
        renderSheet([gym])

        expect(screen.getByTestId('session-card-0')).not.toHaveTextContent('Distance')
    })

    it('renders an em dash for a null training effect', () => {
        // load is deliberately left at its default (212). Nulling it alongside
        // the TE fields would let formatLoad's own em dash satisfy the
        // assertion even if the TE fields rendered something else entirely.
        // The second assertion is the positive control.
        renderSheet([makeSessionDetail({ aerobicTe: null, anaerobicTe: null })])
        const card = screen.getByTestId('session-card-0')

        expect(card).toHaveTextContent('—')
        expect(card).toHaveTextContent('212')
    })

    // Read-only for both players. The sheet is a scoreboard, not an editor.
    it('offers no edit or delete affordance', () => {
        renderSheet([run, gym])

        // Positive control: a button does render (Close), so the absences
        // below are not an artefact of queryByRole finding no button at all.
        expect(screen.getByRole('button', { name: /close/i })).toBeInTheDocument()
        expect(screen.queryByRole('link')).toBeNull()
        expect(screen.queryByRole('button', { name: /edit|delete/i })).toBeNull()
    })

    it('closes on Escape', async () => {
        const onOpenChange = renderSheet()

        await userEvent.keyboard('{Escape}')

        expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it('closes on the close control', async () => {
        const onOpenChange = renderSheet()

        await userEvent.click(screen.getByRole('button', { name: /close/i }))

        expect(onOpenChange).toHaveBeenCalledWith(false)
    })
})
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run src/app/arena/session-detail-sheet.test.tsx`
Expected: FAIL — `Failed to resolve import "./session-detail-sheet"`.

- [ ] **Step 4: Implement the sheet**

Create `src/app/arena/session-detail-sheet.tsx`:

```tsx
'use client'

import type { CSSProperties } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import {
    formatDistance,
    formatDuration,
    formatLoad,
    formatSessionDate,
    formatTe,
} from '@/utils/competition/format'
import type { PlayerAccent, SessionDetail } from '@/utils/competition/types'

/**
 * One day's sessions for one player, in full.
 *
 * Read-only, for BOTH players — this is a scoreboard, not an editor, and it
 * renders the opponent's sessions as readily as the viewer's. There is
 * deliberately no link to /session/[id] even for the viewer's own row: the
 * Arena is not a way into the log.
 *
 * Every value arrives with the page render (design §3 D5), so there is no
 * fetch on open and therefore no loading or error state to design.
 */

export type SessionDetailSheetProps = {
    open: boolean
    onOpenChange: (open: boolean) => void
    playerName: string
    /** 'yyyy-MM-dd'. The day being shown, not any one session's date. */
    date: string
    sessions: SessionDetail[]
    accent: PlayerAccent
}

function Stat({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex items-baseline justify-between gap-4 py-1">
            <dt className="text-xs tracking-wide text-muted-foreground uppercase">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums">{value}</dd>
        </div>
    )
}

export function SessionDetailSheet({
    open,
    onOpenChange,
    playerName,
    date,
    sessions,
    accent,
}: SessionDetailSheetProps) {
    // Custom properties are not part of CSSProperties, hence the cast — the
    // same pattern WorkoutBox uses.
    const accentVars = {
        '--arena-accent': `var(--arena-${accent})`,
    } as CSSProperties

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent style={accentVars} data-testid="session-detail-sheet">
                <DialogTitle className="text-[var(--arena-accent)]">{playerName}</DialogTitle>
                <DialogDescription>{formatSessionDate(date)}</DialogDescription>

                <div className="mt-4 flex flex-col gap-4">
                    {sessions.map((session, index) => (
                        <dl
                            key={`${session.date}-${session.time}-${index}`}
                            data-testid={`session-card-${index}`}
                            className="rounded-lg border border-arena-empty p-3"
                        >
                            <p className="mb-2 text-base font-black tracking-wide uppercase">
                                {session.activityName}
                            </p>
                            <Stat label="Date" value={formatSessionDate(session.date)} />
                            <Stat label="Time" value={session.time} />
                            <Stat label="Duration" value={formatDuration(session.durationMinutes)} />
                            {/* Omitted, not dashed: a gym session has no distance to
                                report, which is different from one whose distance is
                                missing. */}
                            {session.distanceKm !== null && (
                                <Stat label="Distance" value={formatDistance(session.distanceKm, 2)} />
                            )}
                            <Stat label="Aerobic TE" value={formatTe(session.aerobicTe)} />
                            <Stat label="Anaerobic TE" value={formatTe(session.anaerobicTe)} />
                            <Stat label="Load" value={formatLoad(session.load)} />
                        </dl>
                    ))}
                </div>
            </DialogContent>
        </Dialog>
    )
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run src/app/arena/session-detail-sheet.test.tsx`
Expected: PASS, 8 tests.

- [ ] **Step 6: Commit**

```bash
git add src/components/ui/dialog.tsx src/app/arena/session-detail-sheet.tsx src/app/arena/session-detail-sheet.test.tsx
git commit -m "feat(arena): add the session detail bottom sheet"
```

---

### Task 8: Make the boxes tappable

**Files:**
- Modify: `src/app/arena/daily-showdown.tsx`
- Modify: `src/app/arena/daily-showdown.test.tsx`

**Interfaces:**
- Consumes: `SessionDetailSheet` (Task 7), `DayEntry` (Task 2).
- Produces: nothing further. This is the last behaviour change.

- [ ] **Step 1: Write the failing tests**

Add to `src/app/arena/daily-showdown.test.tsx`:

```tsx
import userEvent from '@testing-library/user-event'

describe('DailyShowdown tap targets', () => {
    it('makes a day with workouts a button', () => {
        render(<DailyShowdown left={ada} right={linus} />)

        expect(screen.getByTestId('showdown-left-0').tagName).toBe('BUTTON')
        expect(screen.getByTestId('showdown-left-0')).toHaveAttribute('aria-haspopup', 'dialog')
    })

    // The ghost is the viewer's absence and the rival's numbers are already on
    // the same row one column over. A tappable ghost would be a second door to
    // data already on screen, in a column that is not its owner's.
    //
    // right-0, NOT left-0 or left-1. With this file's fixtures ada trained days
    // 0/2/4 and linus only day 2, so no LEFT column ghost exists at all —
    // left-1 is empty for both players and would exercise the empty path twice
    // while never touching the ghost path. right-0 is the real ghost: linus
    // has no day 0, ada has RUN there.
    it('leaves a ghost day inert', () => {
        render(<DailyShowdown left={ada} right={linus} showGhosts />)
        const ghost = screen.getByTestId('showdown-right-0')

        // Guard against the test silently becoming an empty-box test again if
        // the fixtures change: assert it really is a ghost before asserting it
        // is inert. Reuses the file's own `variantOf` helper (already used
        // elsewhere in this suite) rather than re-implementing the lookup.
        expect(variantOf(ghost)).toBe('ghost')
        expect(ghost.tagName).not.toBe('BUTTON')
        expect(ghost).toHaveAttribute('role', 'img')
    })

    it('leaves an empty day inert', () => {
        render(<DailyShowdown left={ada} right={linus} />)
        const empty = screen.getByTestId('showdown-left-3')

        expect(empty.tagName).not.toBe('BUTTON')
        expect(empty).toHaveAttribute('role', 'img')
    })

    it('opens the sheet for the tapped player and day', async () => {
        render(<DailyShowdown left={ada} right={linus} />)

        await userEvent.click(screen.getByTestId('showdown-right-2'))

        const sheet = screen.getByTestId('session-detail-sheet')
        expect(sheet).toHaveTextContent('Linus')
        // makeSessionDetail's default activityName, which makeDays gives every
        // fixture session — proves a card rendered, not just the header.
        expect(sheet).toHaveTextContent('Morning Run')
    })

    it('shows the second day data after closing the first', async () => {
        render(<DailyShowdown left={ada} right={linus} />)

        await userEvent.click(screen.getByTestId('showdown-left-0'))
        expect(screen.getByTestId('session-detail-sheet')).toHaveTextContent('Ada')

        await userEvent.keyboard('{Escape}')
        await userEvent.click(screen.getByTestId('showdown-right-2'))

        expect(screen.getByTestId('session-detail-sheet')).toHaveTextContent('Linus')
    })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/app/arena/daily-showdown.test.tsx`
Expected: FAIL — the cell is a `div`, not a `button`.

- [ ] **Step 3: Make `DailyShowdown` a client component with sheet state**

At the top of `src/app/arena/daily-showdown.tsx`, add `'use client'` as the first line and
import `useState` and the sheet:

```tsx
'use client'

import { Fragment, useState } from 'react'
import { SessionDetailSheet } from './session-detail-sheet'
```

Change `Cell` to render a button when the day has sessions, and to take an `onOpen`
callback. Replace its return with:

```tsx
    const variant = variantFor(entry.categories, theirs, showGhosts)
    const label = cellLabel(day, name, entry)

    const box = (
        <WorkoutBox
            variant={variant}
            categories={entry.categories}
            accent={accent}
            desaturated={desaturated}
            pulse={variant === 'ghost' && day === todayIndex}
            animate={animate}
            totalDurationMinutes={entry.totalDurationMinutes}
            totalDistanceKm={entry.totalDistanceKm}
        />
    )

    // Only a day this player actually trained opens anything. A ghost box is
    // the viewer's absence — see the test above for why it stays inert.
    if (entry.sessions.length === 0) {
        return (
            <div role="img" aria-label={label} data-testid={`showdown-${side}-${day}`}>
                {box}
            </div>
        )
    }

    return (
        <button
            type="button"
            aria-label={label}
            aria-haspopup="dialog"
            onClick={onOpen}
            data-testid={`showdown-${side}-${day}`}
            className="block w-full text-left"
        >
            {box}
        </button>
    )
```

Add `onOpen: () => void` to `Cell`'s props.

- [ ] **Step 4: Hold the open day in `DailyShowdown`**

Inside `DailyShowdown`, above the return:

```tsx
    /**
     * Which box the sheet is showing, and whether it is open. Two pieces of
     * state, deliberately — do not collapse them into one nullable value.
     *
     * Closing by setting `openCell` back to null would unmount the whole Radix
     * <Dialog> subtree in the same render, so Presence would never get to run
     * the exit transition dialog.tsx specifies: the sheet would vanish
     * instantly instead of sliding out. `isOpen` is therefore what closes it,
     * and `openCell` stays put through the animation so the content is still
     * mounted while Radix finishes with it.
     *
     * Keyed by side and day rather than by a session id — the RPC deliberately
     * returns none (design §2.2) — and the pair is unique within one grid.
     */
    const [openCell, setOpenCell] = useState<{ side: PlayerSide; day: DayIndex } | null>(null)
    const [isOpen, setIsOpen] = useState(false)

    const openPlayer = openCell?.side === 'right' ? right : left
    const openEntry = openCell ? openPlayer.days[openCell.day] : null
```

Pass this to the left `<Cell>`, and the same with `'right'` to the right one:

```tsx
                            onOpen={() => {
                                setOpenCell({ side: 'left', day })
                                setIsOpen(true)
                            }}
```

Then render the sheet after the seven rows, still inside the component's root element:

```tsx
            {openCell && openEntry && (
                <SessionDetailSheet
                    open={isOpen}
                    onOpenChange={setIsOpen}
                    playerName={openPlayer.displayName}
                    date={openEntry.sessions[0].date}
                    sessions={openEntry.sessions}
                    accent={openPlayer.accent}
                />
            )}
```

`openEntry.sessions[0].date` is safe because a cell is only a button when
`entry.sessions.length > 0`, and every session in a day carries that day's date.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/app/arena && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 6: Verify the RSC boundary with a real build**

`LastWeekPanel` is a server component and now renders a client `DailyShowdown`. vitest uses
`createRoot` and never exercises that boundary — Wave 6 shipped a bug for exactly this
reason, and 800 passing tests said nothing about it.

Run: `npm run build`
Expected: PASS with no "Only plain objects can be passed to Client Components" error.

- [ ] **Step 7: Commit**

```bash
git add src/app/arena/daily-showdown.tsx src/app/arena/daily-showdown.test.tsx
git commit -m "feat(arena): open session detail when a workout box is tapped"
```

---

### Task 9: Whole-app verification

**Files:** none modified unless a check fails.

- [ ] **Step 1: Run every automated check**

```bash
npm run lint && npm run typecheck && npm run test && npm run build
```
Expected: all four PASS. Report the actual output; do not claim a pass you have not seen.

- [ ] **Step 2: Replay every migration from empty**

Run: `npx supabase db reset`
Expected: every migration replays with no error and the seed loads.

- [ ] **Step 3: Browser pass at 360 px as Ada**

Start the dev server, open `/arena` at a 360 px viewport, sign in as `ada@arena.test` /
`password123!`, and confirm:

- [ ] Every filled box shows a duration; Ada's Monday shows `1h 15m · 13.3 km`
- [ ] The Wednesday gym box shows a duration and no `km`
- [ ] Linus's Thursday cycle (`1h 15m · 32.6 km`) does not overflow or wrap badly — this is
      the widest value the seed produces and the one this check exists for
- [ ] No horizontal scrollbar anywhere on the page
- [ ] Tapping Ada's Monday opens a sheet with two cards, both with training effects
- [ ] Tapping Linus's Thursday opens his card, with his numbers
- [ ] A ghost box and an empty box do nothing when tapped
- [ ] Escape, the backdrop and the close control each dismiss the sheet
- [ ] LAST WEEK shows the same numbers on both sides, loser side desaturated, and its boxes
      open too

- [ ] **Step 4: Browser pass at 360 px as Linus**

Sign out, sign in as `linus@arena.test` / `password123!`, and confirm the mirror: Linus sees
himself on the left, Ada's numbers and detail on the right, and every stat Ada could see of
his, he can see of hers.

- [ ] **Step 5: Check roborev before proposing a merge**

Run: `node .claude/hooks/roborev-open-findings.mjs`
Expected: no output. If any review is open and failing, report it — `/roborev-fix` is
user-invoked and an agent must not trigger it.

- [ ] **Step 6: Report, do not deploy**

The migration is ready but **must not be applied**. Applying it needs the AGENTS.md approval
sequence and an explicit human yes for that specific deploy. Report what is ready and stop.

---

## Self-Review

**Spec coverage.** Every section of the design maps to a task: §2 boundary → Task 3 (SQL,
tests, three doc corrections). §3 D1 day totals → Tasks 2, 6. D2 activity name → Tasks 3, 7.
D3 bottom sheet → Task 7. D4 tappable boxes → Task 8. D5 detail with the page → Tasks 3, 4.
D6 new function name → Task 3. D7 `categories` kept → Task 2. D8 nullability → Tasks 1, 2, 3.
D9 serial → the task order itself. D10 seed and fixtures → Tasks 3, 5. §4 contract → Tasks
2, 3. §4.4 formatting → Task 1. §5 box face → Task 6. §6 sheet → Tasks 7, 8. §8 checklist →
Task 9. §9 docs → Task 3.

**Additions beyond the spec, deliberate:** `formatLoad` (§4.4 lists four formatters; the
sheet needs a fifth for the same null handling), `makeDaysFromSessions` in the fixtures, and
splitting the existing `FORBIDDEN` sweep into two lists. The split is the one that matters
— leaving it alone would let a passing test cover nothing of the new boundary.

**Placeholders:** none. Every code step carries the code.

**Type consistency:** `WeekSessionRow` (Task 2) column names match the SQL `RETURNS TABLE`
(Task 3) one for one: `slot`, `day_index`, `category`, `activity_name`, `session_date`,
`session_time`, `duration_minutes`, `distance_km`, `aerobic_te`, `anaerobic_te`, `load`.
`SessionDetail` field names are used identically in Tasks 2, 7 and 8. `cellLabel`'s new
third parameter is `DayEntry` in both its definition (Task 6) and its callers (Tasks 6, 8).
`formatDistance`'s `decimals` is `1` on the box face and `2` in the sheet everywhere it
appears.

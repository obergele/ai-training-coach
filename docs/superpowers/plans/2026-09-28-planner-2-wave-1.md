# Planner 2.0 — Spike and Wave 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove the Garmin client works from Vercel, then ship the data path: Garmin tokens stored encrypted, daily metrics and activities synced into the database on a GitHub Actions clock, and the two Settings cards (Training profile, Garmin).

**Architecture:** All TypeScript inside the Next.js app. A bearer-token route (`/api/planner/run`) is called every 30 minutes by a GitHub Actions workflow that signs in as the owner; in this wave the route only syncs Garmin. Tokens live in `garmin_credentials`, encrypted with the existing AES-256-GCM helper, and are written back after every run because the refresh token can rotate. Every write runs under the owner's own session and RLS; no service-role key is added. The coach itself (brief, Claude call, plan diff, calendar reconcile, push) is Wave 2 and gets its own plan.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4, shadcn-ui, Supabase (Postgres + RLS, `@supabase/ssr`, `@supabase/supabase-js`), vitest + @testing-library/react, date-fns + date-fns-tz, zod 4, `garmin-auth` (new), GitHub Actions, Python 3.12+ for the one-time local login only.

**Spec:** `docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md` — read §2 (decisions), §3 (architecture), §4 (Garmin), §5 (data model) and §10 (security) before Task 1. This plan implements §12 steps 1 and 2 of that spec.

## Global Constraints

- Branch `planner-2-morning-coach` (cut from `arena-wave-8` at `4125f77`; rebase onto `main` once Wave 8 merges). Serial, one worker, tasks in order. Task 1 is a throwaway spike on its own branch; only its findings note and fixtures return to the feature branch.
- **Gate after Task 1.** If the Garmin client cannot refresh tokens or fetch the endpoints from Vercel's IPs, STOP and report: the spec's runtime decision (§2, decision 2) has to be revisited before Task 2. Every task after Task 1 assumes it passed.
- Mobile-first. 360 px is the binding viewport. Touch targets ≥ 44 px (`h-11`). No horizontal overflow. All user-facing text in English.
- TypeScript strict. No `any` without a comment explaining a third-party type issue.
- New dependencies: `garmin-auth` (Garmin client, endpoint table, token-store interface) and nothing else in this wave. `@anthropic-ai/sdk` belongs to Wave 2.
- Migrations are idempotent (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `DROP POLICY IF EXISTS` before every `CREATE POLICY`, `CREATE OR REPLACE FUNCTION`) and go in `supabase/migrations/`. **Never edit an applied migration.** Every new table: RLS enabled, four ownership policies, `GRANT` to `authenticated` and `service_role`, `REVOKE ALL FROM anon`, and a row in `src/utils/ownership-rls.test.ts`.
- Every write path takes `user_id` from `auth.getUser()`, never from a body. Every update or delete by id also filters by `user_id`.
- Nothing logged contains a token, an email, a Garmin payload or the brief. Log a step name and a status code.
- Local Supabase ports are remapped: API `55321`, database `55322`. Start the stack with `npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime`. `psql` is not on PATH; query through `docker exec supabase_db_Sport-tracker psql -U postgres -c "..."`.
- **Never deploy to production.** Task 13 lists the migrations and secrets the owner applies; applying them is a separate human-approved action.
- `.env.local` points at the **production** Supabase project. Use `npm run dev:local` for browser checks.
- Commit after every task with a message file (`git commit -F`), never with an inline `-m` that could contain a guarded phrase. roborev reviews every commit; check `node .claude/hooks/roborev-open-findings.mjs` before the PR.
- The Write and Edit tools may emit CRLF. After writing a file run `perl -pi -e 's/\r$//' <file>` and verify with `od -An -tx1 <file> | tr ' ' '\n' | grep -c '^0d$'` printing `0`.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `docs/superpowers/spikes/2026-09-29-garmin-from-vercel.md` (new) | Spike findings: which endpoints work from Vercel, which fields the watch produces, the freshness signal. | 1 |
| `src/utils/garmin/__fixtures__/*.json` (new) | Scrubbed Garmin payloads recorded by the spike. The mapping tests' golden inputs. | 1 |
| `supabase/migrations/20260929000000_garmin_credentials.sql` (new) | Encrypted DI tokens, one row per user. | 2 |
| `supabase/migrations/20260929000100_garmin_daily_metrics.sql` (new) | One readiness row per user and date. | 2 |
| `supabase/migrations/20260929000200_garmin_activities.sql` (new) | One row per Garmin activity. | 2 |
| `supabase/migrations/20260929000300_planner_runs.sql` (new) | Run records and the lock index (used by Wave 2, created here so the schema ships once). | 2 |
| `supabase/migrations/20260929000400_planned_sessions_plan_v2.sql` (new) | `title`, `notes`, `intensity`, `source`, `status`, `updated_at`, `google_synced_at` and the touch trigger. | 2 |
| `supabase/migrations/20260929000500_planner_settings_profile.sql` (new) | `timezone`, `coach_notes`, `weekly_targets`, `commitments`. | 2 |
| `src/utils/ownership-rls.test.ts` | Four new tables in the ownership matrix. | 3 |
| `src/utils/supabase/bearer.ts` (new) | Bearer-token Supabase client, `authenticateBearer`, `requireFullTier`. | 4 |
| `src/utils/supabase/bearer.test.ts` (new) | Header parsing unit tests; token round-trip against the local stack. | 4 |
| `src/utils/garmin/types.ts` (new) | `diTokensSchema`, row types. | 5 |
| `src/utils/garmin/token-store.ts` (new) | `SupabaseTokenStore implements TokenStore`; encrypts with `token-crypto.ts`. | 5 |
| `src/utils/garmin/token-store.test.ts` (new) | Round-trip and invalidation against the local stack. | 5 |
| `src/app/api/garmin/tokens/route.ts` (new) | `POST`: the login script hands over DI tokens. | 6 |
| `src/app/api/garmin/tokens/route.test.ts` (new) | Auth, tier, body validation, store errors. | 6 |
| `src/middleware.ts` | Excludes the two bearer routes from the matcher. | 6 |
| `scripts/garmin-login.py` (new) | One-time local Garmin login; posts tokens to the route. | 6 |
| `src/utils/garmin/client.ts` (new) | `garminGet` (endpoint spec → request) and `fetchDisplayName`. | 7 |
| `src/utils/garmin/mapping.ts` (new) | Pure payload → row mappers. | 7 |
| `src/utils/garmin/mapping.test.ts` (new) | Golden tests against the fixtures. | 7 |
| `src/utils/garmin/sync.ts` (new) | `syncGarmin`: tokens → fetch → upsert → persist tokens. | 8 |
| `src/utils/garmin/sync.test.ts` (new) | Stubbed Garmin, real local database. | 8 |
| `next.config.ts` | `serverExternalPackages` for `garmin-auth` and `pg`. | 8 |
| `src/utils/planner/profile.ts` (new) | Zod schemas and `parseTrainingProfile`. | 9 |
| `src/utils/planner/profile.test.ts` (new) | Schema tests. | 9 |
| `src/app/settings/training-profile-form.tsx` (new) | The Training profile card's form. | 9 |
| `src/app/settings/training-profile-form.test.tsx` (new) | Rows, add/remove, submit payload. | 9 |
| `src/app/settings/actions.ts` | `saveTrainingProfile`, `disconnectGarmin`. | 9, 10 |
| `src/app/settings/garmin-card.tsx` (new) | Connection status, instructions, Disconnect. | 10 |
| `src/app/settings/garmin-card.test.tsx` (new) | The three states. | 10 |
| `src/app/settings/page.tsx` | Renders both cards for the full tier. | 9, 10 |
| `src/utils/planner/settings.ts` (new) | `getPlannerTimezone`. | 11 |
| `src/app/api/planner/run/route.ts` (new) | The clock's target. Sync-only in this wave. | 11 |
| `src/app/api/planner/run/route.test.ts` (new) | Status mapping and auth. | 11 |
| `.github/workflows/morning-planner.yml` (new) | The clock. | 11 |
| `supabase/seed.sql` | Ada gets a training profile and seven days of metrics. | 12 |
| `AGENTS.md`, `README.md` | Routes, env rotation note, rule-7 addendum, the login section. | 12 |

---

### Task 1: Spike — the Garmin client from Vercel (throwaway)

The spec's §12 step 1. Everything built here is deleted except the findings note and the scrubbed fixtures. **The owner is in the loop twice**: the local login (MFA) and setting one Vercel preview variable.

**Files:**
- Create (throwaway, on branch `spike/garmin-from-vercel`): `src/app/api/spike/garmin/route.ts`
- Create (kept): `docs/superpowers/spikes/2026-09-29-garmin-from-vercel.md`
- Create (kept): `src/utils/garmin/__fixtures__/{sleep,hrv,readiness,training-status,max-metrics,user-summary,activities}.json`

**Interfaces:**
- Produces: the fixture files Task 7's golden tests import, and the findings note Task 7 reads for field paths and the freshness signal.

- [ ] **Step 1: Owner — log in to Garmin locally and keep the token file**

On the owner's machine, in a fresh virtual environment (Python 3.12 or newer; if `curl_cffi` has no wheel for the installed Python, use a 3.12 or 3.13 interpreter):

```bash
python -m venv .garmin-venv
.garmin-venv/Scripts/pip install --upgrade garminconnect curl_cffi   # Windows; on macOS/Linux: .garmin-venv/bin/pip
.garmin-venv/Scripts/python - <<'PY'
from getpass import getpass
from garminconnect import Garmin
client = Garmin(input("Garmin email: "), getpass("Garmin password: "), prompt_mfa=lambda: input("MFA code: "))
client.login("~/.garminconnect")
print("Logged in. Tokens saved to ~/.garminconnect/garmin_tokens.json")
PY
```

Confirm the file holds the three keys the TypeScript client needs:

```bash
python -c "import json,os;t=json.load(open(os.path.expanduser('~/.garminconnect/garmin_tokens.json')));print(sorted(k for k in ('di_token','di_refresh_token','di_client_id') if t.get(k)))"
```
Expected: `['di_client_id', 'di_refresh_token', 'di_token']`.

- [ ] **Step 2: Create the spike branch and install the client**

```bash
git checkout -b spike/garmin-from-vercel planner-2-morning-coach
npm install garmin-auth@0.7.1
```

Add to `next.config.ts` (the package is CommonJS and `require`s `pg` lazily; bundling it produces warnings and can break the lazy require):

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["garmin-auth", "pg"],
};

export default nextConfig;
```

- [ ] **Step 3: Write the throwaway probe route**

`src/app/api/spike/garmin/route.ts`. It requires a signed-in full-tier session (the owner opens it in a browser on the preview deployment) and reads the tokens from a preview-scoped env var, so nothing is stored anywhere.

```ts
import { NextResponse } from 'next/server'
import { GarminClient } from 'garmin-auth/client'
import { DAILY_ENDPOINTS, DISCOVERY_ENDPOINTS, buildRequest } from 'garmin-auth/endpoints'
import { createClient } from '@/utils/supabase/server'
import { getMyTier } from '@/utils/profile/get-tier'

export const runtime = 'nodejs'
export const maxDuration = 120

type Spec = Parameters<typeof buildRequest>[0]

async function probe(client: GarminClient, name: string, spec: Spec, ctx: { display: string; cdate: string }) {
    const { url, params } = buildRequest(spec, ctx)
    const query = params
        ? '?' + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
        : ''
    const started = Date.now()
    try {
        const data = await client.connectapi<unknown>(`${url}${query}`)
        return { name, ok: true, ms: Date.now() - started, data }
    } catch (err) {
        return { name, ok: false, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) }
    }
}

export async function GET(request: Request) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
    if ((await getMyTier()) !== 'full') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

    const encoded = process.env.GARMIN_SPIKE_TOKENS
    if (!encoded) return NextResponse.json({ error: 'GARMIN_SPIKE_TOKENS is not set' }, { status: 500 })

    const cdate = new URL(request.url).searchParams.get('date') ?? new Date().toISOString().slice(0, 10)

    const client = new GarminClient()
    client.loads(Buffer.from(encoded, 'base64').toString('utf8'))
    const before = client.di_token
    const beforeRefresh = client.di_refresh_token

    let display = ''
    try {
        const profile = await client.connectapi<{ displayName?: string }>('/userprofile-service/socialProfile')
        display = profile.displayName ?? ''
    } catch (err) {
        return NextResponse.json({ step: 'socialProfile', error: err instanceof Error ? err.message : String(err) }, { status: 502 })
    }

    const ctx = { display, cdate }
    const results = [
        await probe(client, 'sleep', DAILY_ENDPOINTS.sleep_data, ctx),
        await probe(client, 'hrv', DAILY_ENDPOINTS.hrv_data, ctx),
        await probe(client, 'readiness', DAILY_ENDPOINTS.training_readiness, ctx),
        await probe(client, 'training-status', DAILY_ENDPOINTS.training_status, ctx),
        await probe(client, 'max-metrics', DAILY_ENDPOINTS.max_metrics, ctx),
        await probe(client, 'user-summary', DAILY_ENDPOINTS.user_summary, ctx),
        await probe(client, 'activities', DISCOVERY_ENDPOINTS.activities_list, ctx),
    ]

    return NextResponse.json({
        cdate,
        displayNamePresent: display.length > 0,
        tokenRefreshed: client.di_token !== before,
        refreshTokenRotated: client.di_refresh_token !== beforeRefresh,
        results,
    })
}
```

- [ ] **Step 4: Push the branch and let Vercel build a preview**

```bash
git add next.config.ts package.json package-lock.json src/app/api/spike/garmin/route.ts
printf 'spike(garmin): throwaway probe route for the Garmin client on Vercel\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
git push -u origin spike/garmin-from-vercel
```

- [ ] **Step 5: Owner — set the preview variable and call the route**

In Vercel → Project → Settings → Environment Variables, add `GARMIN_SPIKE_TOKENS` for the **Preview** environment only, with the value of:

```bash
python -c "import base64,os;print(base64.b64encode(open(os.path.expanduser('~/.garminconnect/garmin_tokens.json'),'rb').read()).decode())"
```

Redeploy the preview so the variable is picked up. Sign in on the preview URL, then open `https://<preview-host>/api/spike/garmin?date=<yesterday>` and `?date=<today>` in the browser. Save both JSON responses to the scratchpad. Call the route once more after five minutes to see whether `tokenRefreshed` ever flips (it does when Garmin issued a short-lived `di_token`).

- [ ] **Step 6: Write the findings note and the scrubbed fixtures**

`docs/superpowers/spikes/2026-09-29-garmin-from-vercel.md` must answer, with the observed values:

1. Did `socialProfile` and every one of the seven endpoints return 200 from Vercel? Table: endpoint → status → milliseconds.
2. Did a token refresh happen, and did it succeed? (`tokenRefreshed`, and no `DI refresh failed` error.)
3. Field paths this watch actually populates, one line each: sleep score, sleep minutes, sleep start and end **GMT** epoch ms, HRV last night / weekly / status, body battery at wake / low / high, average stress, resting HR, steps, VO2max, training status phrase, acute load, load ratio and its scale (percent or ratio), training readiness score and `validSleep`.
4. **The freshness signal**: for the `?date=<today>` call, is `dailySleepDTO.sleepEndTimestampGMT` present and on today's local date once the watch has synced, and absent or yesterday's before? State which.
5. The activities list: does `limit` need raising above 20 for 14 days, and are `aerobicTrainingEffect`, `anaerobicTrainingEffect`, `activityTrainingLoad`, `averageHR`, `maxHR`, `distance`, `duration`, `startTimeGMT`, `activityType.typeKey` present?
6. **Token refresh behaviour.** Read `node_modules/garmin-auth/dist/client.js`: `connectapi()` refreshes on a 401 inside each request with no lock, so concurrent requests can race a refresh. Record that, and whether Garmin rotated the refresh token on the call where `tokenRefreshed` was true (compare `di_refresh_token` before and after; the probe route can return that boolean). Task 8 fetches the daily endpoints sequentially because of this; if the spike shows refreshes never rotate the refresh token, say so in the note but keep the sequential fetch.

Fixtures: copy each endpoint's `data` into `src/utils/garmin/__fixtures__/<name>.json`, then **scrub**: replace `displayName`, `userProfilePK`, device ids and activity names with placeholders, and shift every numeric measurement to a nearby round number. The tests need the shape and the paths, not the owner's readings.

- [ ] **Step 7: Bring only the note and fixtures back, then delete the spike**

```bash
git add docs/superpowers/spikes/2026-09-29-garmin-from-vercel.md src/utils/garmin/__fixtures__
printf 'docs(garmin): record the Vercel spike findings and scrubbed payload fixtures\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
git checkout planner-2-morning-coach
git cherry-pick spike/garmin-from-vercel      # only the findings commit is the branch tip
git push origin --delete spike/garmin-from-vercel
git branch -D spike/garmin-from-vercel
```

Owner: delete `GARMIN_SPIKE_TOKENS` from Vercel. The route, the `next.config.ts` change and the dependency return in Task 8 on the feature branch.

- [ ] **Step 8: Gate**

If item 1 or 2 of the note is a failure, stop here and report to the owner. Otherwise continue.

---
### Task 2: Migrations — four new tables, two extended tables

**Files:**
- Create: `supabase/migrations/20260929000000_garmin_credentials.sql`
- Create: `supabase/migrations/20260929000100_garmin_daily_metrics.sql`
- Create: `supabase/migrations/20260929000200_garmin_activities.sql`
- Create: `supabase/migrations/20260929000300_planner_runs.sql`
- Create: `supabase/migrations/20260929000400_planned_sessions_plan_v2.sql`
- Create: `supabase/migrations/20260929000500_planner_settings_profile.sql`

**Interfaces:**
- Produces: the tables and columns every later task reads and writes. Column names are the contract; TypeScript row types in Task 5 and Task 9 mirror them exactly.

- [ ] **Step 1: Start the local stack**

```bash
npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime
```

- [ ] **Step 2: Write `20260929000000_garmin_credentials.sql`**

```sql
-- garmin_credentials: the owner's Garmin Connect DI OAuth tokens, encrypted
-- at rest with the app's TOKEN_ENCRYPTION_KEY (AES-256-GCM, the same helper
-- that protects google_calendar_credentials). One row per user.
--
-- RLS intent: ownership-based, like every other user-owned table. All reads
-- and writes happen under the user's own session — the login route with a
-- bearer token, the sync with the same, Settings with the cookie session.
-- The service role never touches this table.
--
-- `tokens_encrypted` is nullable so a disconnect can clear the credential
-- while keeping the row (and its last_error) for the Settings card to show.
-- The CHECK below keeps the two in step: a 'connected' row always has tokens.

CREATE TABLE IF NOT EXISTS public.garmin_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    tokens_encrypted TEXT,
    status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'invalid')),
    connected_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_synced_at TIMESTAMP WITH TIME ZONE,
    last_error TEXT,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT garmin_credentials_connected_has_tokens
        CHECK (status <> 'connected' OR tokens_encrypted IS NOT NULL)
);

ALTER TABLE public.garmin_credentials ENABLE ROW LEVEL SECURITY;

-- Grants, then policies: this project leaves auto_expose_new_tables unset, so
-- a new table has no privileges for the API roles until granted. anon is
-- revoked explicitly (AGENTS.md multi-user rule 4).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_credentials TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_credentials TO service_role;
REVOKE ALL ON public.garmin_credentials FROM anon;

DROP POLICY IF EXISTS "Users can view their own Garmin credentials" ON public.garmin_credentials;
CREATE POLICY "Users can view their own Garmin credentials"
    ON public.garmin_credentials FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Garmin credentials" ON public.garmin_credentials;
CREATE POLICY "Users can insert their own Garmin credentials"
    ON public.garmin_credentials FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Garmin credentials" ON public.garmin_credentials;
CREATE POLICY "Users can update their own Garmin credentials"
    ON public.garmin_credentials FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own Garmin credentials" ON public.garmin_credentials;
CREATE POLICY "Users can delete their own Garmin credentials"
    ON public.garmin_credentials FOR DELETE
    USING (auth.uid() = user_id);
```

- [ ] **Step 3: Write `20260929000100_garmin_daily_metrics.sql`**

```sql
-- garmin_daily_metrics: one readiness row per user and calendar date, synced
-- from Garmin Connect each morning. Every metric is nullable: a day the watch
-- was off has a row with nulls, and the coach's brief says so instead of
-- guessing. `raw` keeps the endpoint payloads so the brief can gain a field
-- later without re-fetching.
--
-- RLS intent: ownership-based; written by the sync under the user's own
-- session, read by the coach under the same.

CREATE TABLE IF NOT EXISTS public.garmin_daily_metrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    resting_hr INTEGER,
    hrv_last_night INTEGER,
    hrv_weekly_avg INTEGER,
    hrv_status TEXT,
    sleep_score INTEGER,
    sleep_minutes INTEGER,
    sleep_start TIMESTAMP WITH TIME ZONE,
    sleep_end TIMESTAMP WITH TIME ZONE,
    body_battery_wake INTEGER,
    body_battery_low INTEGER,
    body_battery_high INTEGER,
    stress_avg INTEGER,
    steps INTEGER,
    vo2max NUMERIC(4, 1),
    training_status TEXT,
    acute_load INTEGER,
    load_ratio NUMERIC(4, 2),
    training_readiness INTEGER,
    raw JSONB NOT NULL DEFAULT '{}'::jsonb,
    fetched_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (user_id, date)
);

ALTER TABLE public.garmin_daily_metrics ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_daily_metrics TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_daily_metrics TO service_role;
REVOKE ALL ON public.garmin_daily_metrics FROM anon;

DROP POLICY IF EXISTS "Users can view their own Garmin daily metrics" ON public.garmin_daily_metrics;
CREATE POLICY "Users can view their own Garmin daily metrics"
    ON public.garmin_daily_metrics FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Garmin daily metrics" ON public.garmin_daily_metrics;
CREATE POLICY "Users can insert their own Garmin daily metrics"
    ON public.garmin_daily_metrics FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Garmin daily metrics" ON public.garmin_daily_metrics;
CREATE POLICY "Users can update their own Garmin daily metrics"
    ON public.garmin_daily_metrics FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own Garmin daily metrics" ON public.garmin_daily_metrics;
CREATE POLICY "Users can delete their own Garmin daily metrics"
    ON public.garmin_daily_metrics FOR DELETE
    USING (auth.uid() = user_id);
```

- [ ] **Step 4: Write `20260929000200_garmin_activities.sql`**

```sql
-- garmin_activities: one row per Garmin activity, planner-only. Deliberately
-- NOT the app's `sessions` table (spec §2, decision 3): nothing here scores
-- Arena points, fires the competition trigger or replaces hand logging.
--
-- RLS intent: ownership-based; written by the sync under the user's own
-- session, read by the coach under the same.

CREATE TABLE IF NOT EXISTS public.garmin_activities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    garmin_activity_id BIGINT NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    sport TEXT,
    name TEXT,
    duration_minutes INTEGER,
    distance_km NUMERIC(6, 2),
    avg_hr INTEGER,
    max_hr INTEGER,
    aerobic_te NUMERIC(2, 1),
    anaerobic_te NUMERIC(2, 1),
    training_load INTEGER,
    raw JSONB NOT NULL DEFAULT '{}'::jsonb,
    fetched_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (user_id, garmin_activity_id)
);

CREATE INDEX IF NOT EXISTS garmin_activities_user_started_idx
    ON public.garmin_activities (user_id, started_at DESC);

ALTER TABLE public.garmin_activities ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_activities TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_activities TO service_role;
REVOKE ALL ON public.garmin_activities FROM anon;

DROP POLICY IF EXISTS "Users can view their own Garmin activities" ON public.garmin_activities;
CREATE POLICY "Users can view their own Garmin activities"
    ON public.garmin_activities FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Garmin activities" ON public.garmin_activities;
CREATE POLICY "Users can insert their own Garmin activities"
    ON public.garmin_activities FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Garmin activities" ON public.garmin_activities;
CREATE POLICY "Users can update their own Garmin activities"
    ON public.garmin_activities FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own Garmin activities" ON public.garmin_activities;
CREATE POLICY "Users can delete their own Garmin activities"
    ON public.garmin_activities FOR DELETE
    USING (auth.uid() = user_id);
```

- [ ] **Step 5: Write `20260929000300_planner_runs.sql`**

```sql
-- planner_runs: one row per Morning Coach attempt — the audit trail (brief,
-- output, changes, tokens) and the lock. Created in Wave 1 so the schema
-- ships in one deploy; written by Wave 2.
--
-- The brief is health data. It lives here under RLS and is never logged.
--
-- RLS intent: ownership-based. `busy` is never stored: it is the answer a run
-- gets when the partial unique index below refuses its INSERT.

CREATE TABLE IF NOT EXISTS public.planner_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    run_date DATE NOT NULL,
    trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
    status TEXT NOT NULL CHECK (status IN (
        'running', 'outside_window', 'already_planned', 'calendar_retry',
        'waiting_sync', 'no_data', 'garmin_disconnected',
        'failed_retryable', 'failed_final', 'done'
    )),
    local_time TIME,
    sync_error TEXT,
    brief JSONB,
    output JSONB,
    violations JSONB,
    changes JSONB,
    message_title TEXT,
    message_body TEXT,
    calendar_synced BOOLEAN,
    push_sent INTEGER,
    model TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    error TEXT,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    finished_at TIMESTAMP WITH TIME ZONE
);

-- The lock: at most one running attempt per user and day.
CREATE UNIQUE INDEX IF NOT EXISTS planner_runs_one_running_per_day
    ON public.planner_runs (user_id, run_date)
    WHERE status = 'running';

CREATE INDEX IF NOT EXISTS planner_runs_user_date_idx
    ON public.planner_runs (user_id, run_date DESC);

ALTER TABLE public.planner_runs ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.planner_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.planner_runs TO service_role;
REVOKE ALL ON public.planner_runs FROM anon;

DROP POLICY IF EXISTS "Users can view their own planner runs" ON public.planner_runs;
CREATE POLICY "Users can view their own planner runs"
    ON public.planner_runs FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own planner runs" ON public.planner_runs;
CREATE POLICY "Users can insert their own planner runs"
    ON public.planner_runs FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own planner runs" ON public.planner_runs;
CREATE POLICY "Users can update their own planner runs"
    ON public.planner_runs FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own planner runs" ON public.planner_runs;
CREATE POLICY "Users can delete their own planner runs"
    ON public.planner_runs FOR DELETE
    USING (auth.uid() = user_id);
```

- [ ] **Step 6: Write `20260929000400_planned_sessions_plan_v2.sql`**

```sql
-- planned_sessions, plan v2: a row can now carry a workout, not only a slot.
--   title / notes / intensity  — what the coach wrote
--   source                     — manual | agent | commitment
--   status                     — planned | cancelled; cancelled rows are
--                                invisible to the UI and the brief, and the
--                                calendar reconcile removes their events and
--                                then the rows
--   updated_at                 — bumped by the trigger below on every UPDATE
--                                EXCEPT one that changes only google_event_id
--                                and/or google_synced_at, otherwise the
--                                reconcile's own bookkeeping would mark every
--                                row as changed again
--   google_synced_at           — when the calendar event last matched the row
--
-- No RLS change: the columns are covered by planned_sessions' existing
-- ownership policies (auth.uid() = user_id) and its table-wide grants.

ALTER TABLE public.planned_sessions
    ADD COLUMN IF NOT EXISTS title TEXT,
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS intensity TEXT,
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual',
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'planned',
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    ADD COLUMN IF NOT EXISTS google_synced_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE public.planned_sessions DROP CONSTRAINT IF EXISTS planned_sessions_intensity_check;
ALTER TABLE public.planned_sessions
    ADD CONSTRAINT planned_sessions_intensity_check
    CHECK (intensity IS NULL OR intensity IN ('easy', 'moderate', 'hard'));

ALTER TABLE public.planned_sessions DROP CONSTRAINT IF EXISTS planned_sessions_source_check;
ALTER TABLE public.planned_sessions
    ADD CONSTRAINT planned_sessions_source_check
    CHECK (source IN ('manual', 'agent', 'commitment'));

ALTER TABLE public.planned_sessions DROP CONSTRAINT IF EXISTS planned_sessions_status_check;
ALTER TABLE public.planned_sessions
    ADD CONSTRAINT planned_sessions_status_check
    CHECK (status IN ('planned', 'cancelled'));

CREATE INDEX IF NOT EXISTS planned_sessions_user_status_date_idx
    ON public.planned_sessions (user_id, status, planned_date);

CREATE OR REPLACE FUNCTION public.planned_sessions_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
    -- Compare everything except the three bookkeeping columns. If only those
    -- changed, this UPDATE is the calendar reconcile recording its own work,
    -- and must not look like a content change to the next reconcile.
    IF (to_jsonb(NEW) - 'updated_at' - 'google_event_id' - 'google_synced_at')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'updated_at' - 'google_event_id' - 'google_synced_at') THEN
        NEW.updated_at := timezone('utc'::text, now());
    END IF;
    RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS planned_sessions_touch_updated_at ON public.planned_sessions;
CREATE TRIGGER planned_sessions_touch_updated_at
    BEFORE UPDATE ON public.planned_sessions
    FOR EACH ROW EXECUTE FUNCTION public.planned_sessions_touch_updated_at();
```

- [ ] **Step 7: Write `20260929000500_planner_settings_profile.sql`**

```sql
-- planner_settings gains the owner's training profile (spec §5.2): the
-- coach reads these, the Settings screen writes them. Kept on the existing
-- per-user singleton rather than in new tables — one row per user, already
-- under ownership RLS, already in the RLS suite.
--
--   timezone        IANA name; the run route derives "today" from it, since a
--                   cron call carries no browser cookie
--   coach_notes     free text the coach reads verbatim
--   weekly_targets  [{ activity_type_id, per_week }]
--   commitments     [{ activity_type_id, weekday, start_time, duration_minutes, label }]
--
-- Both JSON shapes are validated by Zod in the Server Action before they are
-- written and again when read. No RLS change.

ALTER TABLE public.planner_settings
    ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC',
    ADD COLUMN IF NOT EXISTS coach_notes TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS weekly_targets JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS commitments JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.planner_settings DROP CONSTRAINT IF EXISTS planner_settings_weekly_targets_is_array;
ALTER TABLE public.planner_settings
    ADD CONSTRAINT planner_settings_weekly_targets_is_array
    CHECK (jsonb_typeof(weekly_targets) = 'array');

ALTER TABLE public.planner_settings DROP CONSTRAINT IF EXISTS planner_settings_commitments_is_array;
ALTER TABLE public.planner_settings
    ADD CONSTRAINT planner_settings_commitments_is_array
    CHECK (jsonb_typeof(commitments) = 'array');
```

- [ ] **Step 8: Replay every migration from empty, twice**

```bash
npx supabase db reset
npx supabase db reset
```
Expected: both runs finish without error (the second proves idempotence of the DDL against its own seed state). Then prove the trigger's exemption:

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -c "
INSERT INTO public.planned_sessions (user_id, activity_type_id, planned_date)
VALUES ('11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001', '2030-01-01')
RETURNING id, updated_at;"
```
Take the returned `id`, then:

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -c "
UPDATE public.planned_sessions SET google_event_id = 'evt', google_synced_at = now() WHERE id = '<id>' RETURNING updated_at;
UPDATE public.planned_sessions SET title = 'Easy run' WHERE id = '<id>' RETURNING updated_at;
DELETE FROM public.planned_sessions WHERE id = '<id>';"
```
Expected: the first `RETURNING updated_at` equals the insert's value; the second is later.

- [ ] **Step 9: Commit**

```bash
git add supabase/migrations/20260929000000_garmin_credentials.sql supabase/migrations/20260929000100_garmin_daily_metrics.sql supabase/migrations/20260929000200_garmin_activities.sql supabase/migrations/20260929000300_planner_runs.sql supabase/migrations/20260929000400_planned_sessions_plan_v2.sql supabase/migrations/20260929000500_planner_settings_profile.sql
printf 'feat(planner): schema for the Morning Coach - Garmin tables, runs, plan v2 columns\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---
### Task 3: The ownership RLS suite covers the four new tables

**Files:**
- Modify: `src/utils/ownership-rls.test.ts` (the `OWNED_TABLES` list near line 60, `TOUCH` near line 80, user A's fixture inserts in `beforeAll` near line 210, `bWrite` near line 300, `anonWrite` near line 330)

**Interfaces:**
- Consumes: the tables from Task 2.

- [ ] **Step 1: Add the tables to the matrix**

In `OWNED_TABLES`, append after `'push_subscriptions'`:

```ts
    'garmin_credentials', 'garmin_daily_metrics', 'garmin_activities', 'planner_runs',
```

Update the comment above it: the list now holds fifteen tables, and the four new ones arrived with Planner 2.0 Wave 1 (`docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md` §5). The file says "eleven" in **three** places, and all three become "fifteen": the comment above the `guardCIStackDown` call (line 42, "any of the eleven owned tables"), the string argument inside that call (line 46), and the comment directly above the `OWNED_TABLES` declaration (line 57, "The eleven user-owned tables"). Confirm with `grep -n eleven src/utils/ownership-rls.test.ts` printing nothing afterwards.

- [ ] **Step 2: Add the `TOUCH` fields**

Every value differs from what the fixture inserts:

```ts
    garmin_credentials: { last_error: 'HACKED' },
    garmin_daily_metrics: { steps: 999999 },
    garmin_activities: { name: 'HACKED' },
    planner_runs: { error: 'HACKED' },
```

- [ ] **Step 3: Insert user A's fixture rows**

After the `push_subscriptions` insert in `beforeAll`:

```ts
        await insertOwnedRow('garmin_credentials', {
            user_id: userAId,
            tokens_encrypted: `enc-a-${stamp}`,
            status: 'connected',
        })
        await insertOwnedRow('garmin_daily_metrics', {
            user_id: userAId,
            date: '2026-01-10',
            steps: 1000,
        })
        await insertOwnedRow('garmin_activities', {
            user_id: userAId,
            garmin_activity_id: stamp,
            started_at: '2026-01-10T07:00:00Z',
            name: `Ownership Run ${stamp}`,
        })
        await insertOwnedRow('planner_runs', {
            user_id: userAId,
            run_date: '2026-01-10',
            trigger: 'schedule',
            status: 'done',
        })
```

- [ ] **Step 4: Add user B's own writes and anon's attempts**

In the `bWrite` block:

```ts
        // garmin_credentials is a UNIQUE(user_id) singleton like the two above.
        bWrite.garmin_credentials = { user_id: userBId, tokens_encrypted: `enc-b-${stamp}`, status: 'connected' }
        bWrite.garmin_daily_metrics = { user_id: userBId, date: '2026-02-02', steps: 2000 }
        bWrite.garmin_activities = {
            user_id: userBId, garmin_activity_id: stamp + 1, started_at: '2026-02-02T07:00:00Z',
        }
        bWrite.planner_runs = { user_id: userBId, run_date: '2026-02-02', trigger: 'manual', status: 'done' }
```

In the `anonWrite` block:

```ts
        anonWrite.garmin_credentials = { user_id: userBId, tokens_encrypted: `enc-anon-${stamp}`, status: 'connected' }
        anonWrite.garmin_daily_metrics = { user_id: userAId, date: '2026-03-03', steps: 3000 }
        anonWrite.garmin_activities = {
            user_id: userAId, garmin_activity_id: stamp + 2, started_at: '2026-03-03T07:00:00Z',
        }
        anonWrite.planner_runs = { user_id: userAId, run_date: '2026-03-03', trigger: 'schedule', status: 'done' }
```

- [ ] **Step 5: Run the suite against the local stack**

```bash
npx vitest run src/utils/ownership-rls.test.ts
```
Expected: every `describe` block including the four new tables passes: fixture created, cross-user SELECT/UPDATE/DELETE denied, forged INSERT refused with 42501, owner reads and writes succeed, anon refused. If a new table's "fixture row was created" test fails, the migration's grants are wrong — fix the migration, `npx supabase db reset`, re-run.

- [ ] **Step 6: Commit**

```bash
git add src/utils/ownership-rls.test.ts
printf 'test(rls): cover the four Morning Coach tables in the ownership matrix\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---

### Task 4: Bearer-token authentication for cron-called routes

A cron call carries no cookie. These routes are excluded from the middleware (Task 6) and authenticate themselves from `Authorization: Bearer <access_token>`, building a Supabase client that runs every query as that user under RLS.

**Files:**
- Create: `src/utils/supabase/bearer.ts`
- Create: `src/utils/supabase/bearer.test.ts`

**Interfaces:**
- Produces:
  - `bearerTokenFrom(request: Request): string | null`
  - `createBearerClient(accessToken: string): SupabaseClient`
  - `authenticateBearer(request: Request): Promise<BearerAuth | NextResponse>` where `BearerAuth = { supabase: SupabaseClient; user: User }`; callers test `result instanceof NextResponse` and return it as-is (401).
  - `requireFullTier(supabase: SupabaseClient, userId: string): Promise<boolean>`

- [ ] **Step 1: Write the failing unit tests for header parsing**

`src/utils/supabase/bearer.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { NextResponse } from 'next/server'
import { API_URL, PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { authenticateBearer, bearerTokenFrom, requireFullTier } from './bearer'

describe('bearerTokenFrom', () => {
    it('returns the token after "Bearer "', () => {
        const request = new Request('http://x', { headers: { authorization: 'Bearer abc.def.ghi' } })
        expect(bearerTokenFrom(request)).toBe('abc.def.ghi')
    })

    it('returns null without a header, with another scheme, or with an empty token', () => {
        expect(bearerTokenFrom(new Request('http://x'))).toBeNull()
        expect(bearerTokenFrom(new Request('http://x', { headers: { authorization: 'Basic abc' } }))).toBeNull()
        expect(bearerTokenFrom(new Request('http://x', { headers: { authorization: 'Bearer   ' } }))).toBeNull()
    })
})

describe('authenticateBearer without a token', () => {
    it('answers 401 before touching the network', async () => {
        const result = await authenticateBearer(new Request('http://x'))
        expect(result).toBeInstanceOf(NextResponse)
        expect((result as NextResponse).status).toBe(401)
    })
})

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('authenticateBearer against the local stack', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `bearer-${stamp}@example.test`
    let userId = ''
    let accessToken = ''

    beforeAll(async () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = API_URL
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
            process.env.SUPABASE_LOCAL_ANON_KEY ??
            'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        const client = await signIn(email)
        const { data } = await client.auth.getSession()
        accessToken = data.session!.access_token
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('resolves the user from a valid token and runs queries as that user', async () => {
        const request = new Request('http://x', { headers: { authorization: `Bearer ${accessToken}` } })
        const result = await authenticateBearer(request)
        expect(result).not.toBeInstanceOf(NextResponse)
        const { supabase, user } = result as Exclude<typeof result, NextResponse>
        expect(user.id).toBe(userId)
        // RLS on profiles: the bearer client sees exactly its own row.
        const { data } = await supabase.from('profiles').select('id')
        expect(data).toEqual([{ id: userId }])
    })

    it('answers 401 for a garbage token', async () => {
        const request = new Request('http://x', { headers: { authorization: 'Bearer not-a-jwt' } })
        const result = await authenticateBearer(request)
        expect(result).toBeInstanceOf(NextResponse)
        expect((result as NextResponse).status).toBe(401)
    })

    it('requireFullTier is false for a fresh (competitor) account', async () => {
        const request = new Request('http://x', { headers: { authorization: `Bearer ${accessToken}` } })
        const { supabase } = (await authenticateBearer(request)) as Exclude<
            Awaited<ReturnType<typeof authenticateBearer>>, NextResponse
        >
        expect(await requireFullTier(supabase, userId)).toBe(false)
    })
})
```

- [ ] **Step 2: Run it to see it fail**

```bash
npx vitest run src/utils/supabase/bearer.test.ts
```
Expected: FAIL, `Cannot find module './bearer'`.

- [ ] **Step 3: Implement `bearer.ts`**

```ts
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

/**
 * Authentication for routes a scheduler calls: no cookie, one bearer token.
 *
 * The token is the user's own Supabase access token (the GitHub Actions clock
 * obtains it with a password grant; the local Garmin login script does the
 * same). The client built here sends it on every request, so PostgREST runs
 * every query as that user and RLS applies exactly as it does for a browser
 * session. No service-role key anywhere (AGENTS.md multi-user rule 7).
 *
 * Nothing here logs a token.
 */

export type BearerAuth = { supabase: SupabaseClient; user: User }

export function bearerTokenFrom(request: Request): string | null {
    const header = request.headers.get('authorization') ?? ''
    if (!header.startsWith('Bearer ')) return null
    const token = header.slice('Bearer '.length).trim()
    return token.length > 0 ? token : null
}

export function createBearerClient(accessToken: string): SupabaseClient {
    return createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        {
            global: { headers: { Authorization: `Bearer ${accessToken}` } },
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        },
    )
}

/** The signed-in user behind a bearer token, or a 401 response to return as-is. */
export async function authenticateBearer(request: Request): Promise<BearerAuth | NextResponse> {
    const token = bearerTokenFrom(request)
    if (!token) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

    const supabase = createBearerClient(token)
    const { data: { user }, error } = await supabase.auth.getUser(token)
    if (error || !user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

    return { supabase, user }
}

/**
 * The tier check the middleware applies to cookie requests, for a route the
 * middleware never sees. Deny by default: a missing row is a competitor.
 */
export async function requireFullTier(supabase: SupabaseClient, userId: string): Promise<boolean> {
    const { data, error } = await supabase
        .from('profiles')
        .select('tier')
        .eq('id', userId)
        .maybeSingle()

    if (error) {
        console.error('Failed to load tier for bearer request:', error.code)
        return false
    }
    return data?.tier === 'full'
}
```

- [ ] **Step 4: Run the tests**

```bash
npx vitest run src/utils/supabase/bearer.test.ts
```
Expected: the unit tests pass; the stack-backed block passes when Docker is up and skips otherwise.

- [ ] **Step 5: Commit**

```bash
git add src/utils/supabase/bearer.ts src/utils/supabase/bearer.test.ts
printf 'feat(auth): bearer-token Supabase client for scheduler-called routes\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---
### Task 5: Garmin types and the encrypted token store

**Files:**
- Create: `src/utils/garmin/types.ts`
- Create: `src/utils/garmin/token-store.ts`
- Create: `src/utils/garmin/token-store.test.ts`

**Interfaces:**
- Consumes: `garmin-auth/storage`'s `TokenStore` (`load(): Promise<string | null>`, `save(tokens: string | Record<string, unknown>): Promise<void>`, `delete(): Promise<void>`); `encryptToken` / `decryptToken` from `@/utils/google/token-crypto`.
- Produces:
  - `diTokensSchema`, `DiTokens = { di_token: string; di_refresh_token: string; di_client_id: string }`
  - `GarminCredentialStatus = 'connected' | 'invalid'`, `GarminCredentialRow`
  - `DailyMetricsRow`, `ActivityRow` (Task 7 and 8 produce them; the column names match Task 2)
  - `class SupabaseTokenStore implements TokenStore` with the three interface methods plus `connect(tokens: DiTokens): Promise<void>` (fresh login: resets `connected_at`, `status`, `last_error`) and `recordSync(result: { error: string | null }): Promise<void>`.

- [ ] **Step 1: Install the dependency on the feature branch**

```bash
npm install garmin-auth@0.7.1
```
(Task 1 installed it on the discarded spike branch; this is the install that ships.) Do not touch `next.config.ts` yet — Task 8 does, where the bundler first meets the package.

- [ ] **Step 2: Write `types.ts`**

```ts
import { z } from 'zod'

/**
 * Everything Garmin-shaped that crosses a boundary in the app, in one place.
 * Database rows keep their snake_case column names (PostgREST does not
 * rename), exactly as `@/utils/push/types` does.
 */

/** The DI OAuth token bundle garminconnect 0.3 and garmin-auth exchange. */
export const diTokensSchema = z.object({
    di_token: z.string().min(1).max(8192),
    di_refresh_token: z.string().min(1).max(8192),
    di_client_id: z.string().min(1).max(256),
})
export type DiTokens = z.infer<typeof diTokensSchema>

export type GarminCredentialStatus = 'connected' | 'invalid'

export type GarminCredentialRow = {
    user_id: string
    tokens_encrypted: string | null
    status: GarminCredentialStatus
    connected_at: string
    last_synced_at: string | null
    last_error: string | null
}

/** One garmin_daily_metrics row as the sync writes it. */
export type DailyMetricsRow = {
    user_id: string
    date: string
    resting_hr: number | null
    hrv_last_night: number | null
    hrv_weekly_avg: number | null
    hrv_status: string | null
    sleep_score: number | null
    sleep_minutes: number | null
    sleep_start: string | null
    sleep_end: string | null
    body_battery_wake: number | null
    body_battery_low: number | null
    body_battery_high: number | null
    stress_avg: number | null
    steps: number | null
    vo2max: number | null
    training_status: string | null
    acute_load: number | null
    load_ratio: number | null
    training_readiness: number | null
    raw: Record<string, unknown>
    fetched_at: string
}

/** One garmin_activities row as the sync writes it. */
export type ActivityRow = {
    user_id: string
    garmin_activity_id: number
    started_at: string
    sport: string | null
    name: string | null
    duration_minutes: number | null
    distance_km: number | null
    avg_hr: number | null
    max_hr: number | null
    aerobic_te: number | null
    anaerobic_te: number | null
    training_load: number | null
    raw: Record<string, unknown>
    fetched_at: string
}
```

- [ ] **Step 3: Write the failing store test**

`src/utils/garmin/token-store.test.ts` — runs against the local stack, self-skips without it. The encryption key is set in-process; `token-crypto.ts` reads it on every call.

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SupabaseTokenStore } from './token-store'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('SupabaseTokenStore', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `garmin-store-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient
    const tokens = { di_token: 'access-1', di_refresh_token: 'refresh-1', di_client_id: 'client-1' }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('load() is null before any login', async () => {
        const store = new SupabaseTokenStore(user, userId)
        expect(await store.load()).toBeNull()
    })

    it('connect() stores the tokens encrypted and load() returns them decrypted', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.connect(tokens)

        const { data } = await admin.from('garmin_credentials').select('*').eq('user_id', userId).single()
        expect(data.status).toBe('connected')
        expect(data.tokens_encrypted).not.toContain('access-1')
        expect(data.tokens_encrypted).not.toContain('refresh-1')

        expect(JSON.parse((await store.load())!)).toEqual(tokens)
    })

    it('save() replaces the tokens without resetting connected_at', async () => {
        const store = new SupabaseTokenStore(user, userId)
        const before = await admin.from('garmin_credentials').select('connected_at').eq('user_id', userId).single()
        await store.save(JSON.stringify({ ...tokens, di_token: 'access-2' }))
        const after = await admin.from('garmin_credentials').select('connected_at').eq('user_id', userId).single()
        expect(after.data.connected_at).toBe(before.data.connected_at)
        expect(JSON.parse((await store.load())!).di_token).toBe('access-2')
    })

    it('recordSync() stamps last_synced_at on success and last_error on failure', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.recordSync({ error: null })
        let row = await admin.from('garmin_credentials').select('last_synced_at, last_error').eq('user_id', userId).single()
        expect(row.data.last_synced_at).not.toBeNull()
        expect(row.data.last_error).toBeNull()

        await store.recordSync({ error: 'sleep_data: 500' })
        row = await admin.from('garmin_credentials').select('last_error').eq('user_id', userId).single()
        expect(row.data.last_error).toBe('sleep_data: 500')
    })

    it('delete() marks the row invalid, clears the tokens, and load() is null again', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.delete()
        const { data } = await admin.from('garmin_credentials').select('status, tokens_encrypted').eq('user_id', userId).single()
        expect(data).toEqual({ status: 'invalid', tokens_encrypted: null })
        expect(await store.load()).toBeNull()
    })

    it('save() rejects a payload missing a DI field', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await expect(store.save({ di_token: 'x' })).rejects.toThrow()
    })
})
```

- [ ] **Step 4: Run it to see it fail**

```bash
npx vitest run src/utils/garmin/token-store.test.ts
```
Expected: FAIL, `Cannot find module './token-store'` (or the whole file skips when the stack is down — start it).

- [ ] **Step 5: Implement `token-store.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { TokenStore } from 'garmin-auth/storage'
import { decryptToken, encryptToken } from '@/utils/google/token-crypto'
import { diTokensSchema, type DiTokens } from './types'

/**
 * garmin-auth's TokenStore over the user's own garmin_credentials row.
 *
 * Every method runs under the caller's session, so RLS scopes it to one user
 * and the `.eq('user_id', ...)` filters state the intent at the call site
 * (AGENTS.md multi-user rule 3). Tokens are encrypted with the same key and
 * helper as Google's, so rotating TOKEN_ENCRYPTION_KEY invalidates both.
 *
 * `delete()` does not remove the row: it marks it invalid and clears the
 * tokens, so the Settings card can say "connection expired" instead of
 * "never connected". garmin-auth calls delete() when Garmin rejects a
 * refresh, which is exactly that situation.
 *
 * Nothing here logs a token. Errors carry a Postgres code, never a payload.
 */
export class SupabaseTokenStore implements TokenStore {
    constructor(
        private readonly supabase: SupabaseClient,
        private readonly userId: string,
    ) {}

    async load(): Promise<string | null> {
        const { data, error } = await this.supabase
            .from('garmin_credentials')
            .select('tokens_encrypted, status')
            .eq('user_id', this.userId)
            .maybeSingle()

        if (error) throw new Error(`garmin_credentials read failed: ${error.code}`)
        if (!data || data.status !== 'connected' || !data.tokens_encrypted) return null

        let json: string
        try {
            json = decryptToken(data.tokens_encrypted)
        } catch {
            // Wrong or rotated key. No usable tokens; the caller treats it as
            // disconnected and the owner re-runs the login script.
            return null
        }

        try {
            const parsed = diTokensSchema.safeParse(JSON.parse(json))
            return parsed.success ? JSON.stringify(parsed.data) : null
        } catch {
            return null
        }
    }

    /** Persist refreshed tokens. Keeps connected_at; a storage failure throws. */
    async save(tokens: string | Record<string, unknown>): Promise<void> {
        const parsed = diTokensSchema.parse(typeof tokens === 'string' ? JSON.parse(tokens) : tokens)
        const { error } = await this.supabase.from('garmin_credentials').upsert(
            {
                user_id: this.userId,
                tokens_encrypted: encryptToken(JSON.stringify(parsed)),
                status: 'connected',
                updated_at: new Date().toISOString(),
            },
            { onConflict: 'user_id' },
        )
        if (error) throw new Error(`garmin_credentials write failed: ${error.code}`)
    }

    /** A fresh login from the local script: resets the connection's clock and clears any old error. */
    async connect(tokens: DiTokens): Promise<void> {
        const parsed = diTokensSchema.parse(tokens)
        const now = new Date().toISOString()
        const { error } = await this.supabase.from('garmin_credentials').upsert(
            {
                user_id: this.userId,
                tokens_encrypted: encryptToken(JSON.stringify(parsed)),
                status: 'connected',
                connected_at: now,
                last_error: null,
                updated_at: now,
            },
            { onConflict: 'user_id' },
        )
        if (error) throw new Error(`garmin_credentials connect failed: ${error.code}`)
    }

    /** Stamp the outcome of a sync. `error` is a step name and status code, never a payload. */
    async recordSync(result: { error: string | null }): Promise<void> {
        const now = new Date().toISOString()
        const patch = result.error === null
            ? { last_synced_at: now, last_error: null, updated_at: now }
            : { last_error: result.error, updated_at: now }
        const { error } = await this.supabase
            .from('garmin_credentials')
            .update(patch)
            .eq('user_id', this.userId)
        if (error) throw new Error(`garmin_credentials sync stamp failed: ${error.code}`)
    }

    /** Invalidate: Garmin rejected the tokens, or the owner disconnected. */
    async delete(): Promise<void> {
        const { error } = await this.supabase
            .from('garmin_credentials')
            .update({ tokens_encrypted: null, status: 'invalid', updated_at: new Date().toISOString() })
            .eq('user_id', this.userId)
        if (error) throw new Error(`garmin_credentials invalidate failed: ${error.code}`)
    }
}
```

- [ ] **Step 6: Run the tests**

```bash
npx vitest run src/utils/garmin/token-store.test.ts
```
Expected: PASS (six tests) with the stack up.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json src/utils/garmin/types.ts src/utils/garmin/token-store.ts src/utils/garmin/token-store.test.ts
printf 'feat(garmin): encrypted DI token store over garmin_credentials\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---

### Task 6: The token hand-over route, the middleware exclusion, and the local login script

**Files:**
- Create: `src/app/api/garmin/tokens/route.ts`
- Create: `src/app/api/garmin/tokens/route.test.ts`
- Modify: `src/middleware.ts` (the `matcher` string near line 45)
- Create: `scripts/garmin-login.py`

**Interfaces:**
- Consumes: `authenticateBearer`, `requireFullTier` (Task 4); `SupabaseTokenStore.connect` (Task 5); `diTokensSchema` (Task 5).
- Produces: `POST /api/garmin/tokens` with body `{ di_token, di_refresh_token, di_client_id }` → `200 { ok: true }`, `401`, `403`, `400 { error }`, `500 { error }`.

- [ ] **Step 1: Write the failing route test**

`src/app/api/garmin/tokens/route.test.ts`, mocking the two modules the route composes, the way `src/app/api/push/send/route.test.ts` mocks its dependencies:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const authenticateBearer = vi.fn()
const requireFullTier = vi.fn()
const connect = vi.fn()

vi.mock('@/utils/supabase/bearer', () => ({
    authenticateBearer: (...args: unknown[]) => authenticateBearer(...args),
    requireFullTier: (...args: unknown[]) => requireFullTier(...args),
}))
vi.mock('@/utils/garmin/token-store', () => ({
    SupabaseTokenStore: class {
        connect = connect
    },
}))

import { POST } from './route'

const goodBody = { di_token: 'a', di_refresh_token: 'r', di_client_id: 'c' }

function post(body: unknown) {
    return POST(new Request('http://x/api/garmin/tokens', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
        body: JSON.stringify(body),
    }))
}

beforeEach(() => {
    authenticateBearer.mockReset()
    requireFullTier.mockReset()
    connect.mockReset()
    authenticateBearer.mockResolvedValue({ supabase: {}, user: { id: 'user-1' } })
    requireFullTier.mockResolvedValue(true)
    connect.mockResolvedValue(undefined)
})

describe('POST /api/garmin/tokens', () => {
    it('returns the 401 the authenticator produced', async () => {
        authenticateBearer.mockResolvedValue(NextResponse.json({ error: 'Not signed in' }, { status: 401 }))
        const res = await post(goodBody)
        expect(res.status).toBe(401)
        expect(connect).not.toHaveBeenCalled()
    })

    it('answers 403 for a competitor', async () => {
        requireFullTier.mockResolvedValue(false)
        const res = await post(goodBody)
        expect(res.status).toBe(403)
        expect(connect).not.toHaveBeenCalled()
    })

    it('answers 400 for a body missing a DI field, without echoing it', async () => {
        const res = await post({ di_token: 'a' })
        expect(res.status).toBe(400)
        expect(JSON.stringify(await res.json())).not.toContain('"a"')
    })

    it('stores the tokens and answers 200', async () => {
        const res = await post(goodBody)
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ ok: true })
        expect(connect).toHaveBeenCalledWith(goodBody)
    })

    it('answers 500 when the store throws, without the token in the body', async () => {
        connect.mockRejectedValue(new Error('garmin_credentials connect failed: 42501'))
        const res = await post(goodBody)
        expect(res.status).toBe(500)
        expect(JSON.stringify(await res.json())).not.toContain('a')
    })
})
```

- [ ] **Step 2: Run it to see it fail**

```bash
npx vitest run src/app/api/garmin/tokens/route.test.ts
```
Expected: FAIL, `Cannot find module './route'`.

- [ ] **Step 3: Implement the route**

```ts
import { NextResponse } from 'next/server'
import { authenticateBearer, requireFullTier } from '@/utils/supabase/bearer'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'
import { diTokensSchema } from '@/utils/garmin/types'

/**
 * The hand-over point for the one-time local Garmin login (spec §4.2).
 *
 * Garmin blocks its login from cloud IP ranges, so `scripts/garmin-login.py`
 * runs on the owner's machine and posts the resulting DI tokens here with the
 * owner's own Supabase access token. The route encrypts and stores them; the
 * encryption key never leaves the server.
 *
 * Excluded from the middleware matcher (no cookie), authenticated by the
 * bearer token, and full-tier only. Nothing here is logged that contains a
 * token; a failure names a step and a code.
 */

export const runtime = 'nodejs'

async function parseBody(request: Request): Promise<unknown> {
    try {
        return await request.json()
    } catch {
        return null
    }
}

export async function POST(request: Request) {
    const auth = await authenticateBearer(request)
    if (auth instanceof NextResponse) return auth
    const { supabase, user } = auth

    if (!(await requireFullTier(supabase, user.id))) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const parsed = diTokensSchema.safeParse(await parseBody(request))
    if (!parsed.success) {
        return NextResponse.json({ error: 'Body must carry di_token, di_refresh_token and di_client_id' }, { status: 400 })
    }

    try {
        await new SupabaseTokenStore(supabase, user.id).connect(parsed.data)
    } catch (err) {
        console.error('Failed to store Garmin tokens:', err instanceof Error ? err.message : 'unknown error')
        return NextResponse.json({ error: 'Could not store the Garmin connection' }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
}
```

- [ ] **Step 4: Run the tests**

```bash
npx vitest run src/app/api/garmin/tokens/route.test.ts
```
Expected: PASS (five tests).

- [ ] **Step 5: Exclude both bearer routes from the middleware**

In `src/middleware.ts`, extend the matcher's exclusion group and its comment:

```ts
         * - api/push/send (feature 12: the delivery webhook arrives from
         *   Postgres with no session cookie. ...)
         * - api/garmin/tokens, api/planner/run (Planner 2.0: called with a
         *   bearer token by the local login script and the GitHub Actions
         *   clock, never by a browser. Each authenticates itself through
         *   authenticateBearer() and checks the full tier, so excluding them
         *   here removes the cookie redirect, not the guard.)
         */
        '/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|api/push/send|api/garmin/tokens|api/planner/run|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
```

- [ ] **Step 6: Write the login script**

`scripts/garmin-login.py`:

```python
#!/usr/bin/env python3
"""One-time Garmin login for the Morning Coach. Run on your own computer.

Garmin blocks its login from cloud IP ranges (Vercel, GitHub Actions), so this
is the one step that must happen on a home network. It logs in to Garmin
(with the MFA code), signs in to the app as you, and hands the DI tokens to
POST /api/garmin/tokens, which encrypts and stores them. The local token file
is deleted afterwards: the app is then the only holder.

Requires Python 3.12+ and:  pip install --upgrade garminconnect curl_cffi
Reads NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY from
.env.local next to this repo, or from the environment. APP_URL is asked for
unless set in the environment.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from getpass import getpass
from pathlib import Path

TOKEN_DIR = Path.home() / ".garminconnect"
TOKEN_FILE = TOKEN_DIR / "garmin_tokens.json"
DI_KEYS = ("di_token", "di_refresh_token", "di_client_id")


def read_env_local() -> dict[str, str]:
    env: dict[str, str] = {}
    path = Path(__file__).resolve().parent.parent / ".env.local"
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip('"').strip("'")
    return env


def post_json(url: str, body: dict, headers: dict[str, str]) -> dict:
    data = json.dumps(body).encode("utf-8")
    request = urllib.request.Request(
        url, data=data, method="POST", headers={"Content-Type": "application/json", **headers}
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")[:200]
        sys.exit(f"{url} answered {err.code}: {detail}")


def main() -> None:
    try:
        from garminconnect import Garmin
    except ImportError:
        sys.exit("Install the client first: pip install --upgrade garminconnect curl_cffi")

    env = read_env_local()
    supabase_url = os.environ.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL")
    publishable = os.environ.get("SUPABASE_PUBLISHABLE_KEY") or env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
    if not supabase_url or not publishable:
        sys.exit("Supabase URL and publishable key not found (.env.local or SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY)")
    app_url = (os.environ.get("APP_URL") or input("App URL (https://...): ")).strip().rstrip("/")

    print("1/3 Garmin login")
    garmin = Garmin(
        input("Garmin email: ").strip(),
        getpass("Garmin password: "),
        prompt_mfa=lambda: input("Garmin MFA code: ").strip(),
    )
    garmin.login(str(TOKEN_DIR))
    tokens = json.loads(TOKEN_FILE.read_text(encoding="utf-8"))
    missing = [key for key in DI_KEYS if not tokens.get(key)]
    if missing:
        sys.exit(f"Token file is missing {missing}; is garminconnect 0.3 or newer installed?")

    print("2/3 App sign-in")
    session = post_json(
        f"{supabase_url}/auth/v1/token?grant_type=password",
        {"email": input("App email: ").strip(), "password": getpass("App password: ")},
        {"apikey": publishable},
    )
    access_token = session.get("access_token")
    if not access_token:
        sys.exit("App sign-in returned no access token")

    print("3/3 Storing the Garmin connection")
    post_json(
        f"{app_url}/api/garmin/tokens",
        {key: tokens[key] for key in DI_KEYS},
        {"Authorization": f"Bearer {access_token}"},
    )
    TOKEN_FILE.unlink(missing_ok=True)
    print("Done. The app holds the Garmin connection; the local token file was removed.")


if __name__ == "__main__":
    main()
```

The script is never linted by the project's toolchain and has no tests; its two network calls hit the route tested above and Supabase Auth. Verify it by running it against the local stack once the tokens route is deployed there (Task 13 step 3).

- [ ] **Step 7: Lint, then commit**

```bash
npm run lint
git add src/app/api/garmin/tokens/route.ts src/app/api/garmin/tokens/route.test.ts src/middleware.ts scripts/garmin-login.py
printf 'feat(garmin): token hand-over route, middleware exclusion, local login script\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---
### Task 7: Garmin request helpers and the payload mappers

The mappers are the contract between Garmin's JSON and the columns from Task 2. They are pure and golden-tested against the fixtures from Task 1, normalised in step 1 to the values below so the tests can assert exact numbers.

**Files:**
- Modify: `src/utils/garmin/__fixtures__/*.json` (normalise values; keep the paths the spike recorded)
- Create: `src/utils/garmin/client.ts`
- Create: `src/utils/garmin/mapping.ts`
- Create: `src/utils/garmin/mapping.test.ts`

**Interfaces:**
- Consumes: `GarminClient` from `garmin-auth/client` (`loads(json)`, `dumps()`, `connectapi<T>(path)`), `buildRequest` and the endpoint tables from `garmin-auth/endpoints`; `DailyMetricsRow`, `ActivityRow` (Task 5).
- Produces:
  - `garminGet<T>(client: GarminClient, spec: EndpointSpec, ctx: { display?: string; cdate?: string }): Promise<T>`
  - `fetchDisplayName(client: GarminClient): Promise<string>`
  - `activitiesRangePath(startDate: string, endDate: string): string`
  - `type DailyPayloads = { sleep?: unknown; hrv?: unknown; readiness?: unknown; trainingStatus?: unknown; maxMetrics?: unknown; userSummary?: unknown }`
  - `mapDailyMetrics(userId: string, date: string, payloads: DailyPayloads, fetchedAt: string): DailyMetricsRow`
  - `mapActivities(userId: string, list: unknown, fetchedAt: string): ActivityRow[]`

- [ ] **Step 1: Normalise the fixtures**

Edit each fixture so the paths the spike found carry exactly these values (add a path if the watch produced it under a different name — the note from Task 1 says which; the mapper in step 4 reads the paths listed here, so if the spike found a different path, change the mapper *and* this table together, and say so in the commit message):

| fixture | path | value |
|---|---|---|
| `sleep.json` | `dailySleepDTO.sleepScores.overall.value` | `82` |
| | `dailySleepDTO.sleepTimeSeconds` | `27000` |
| | `dailySleepDTO.sleepStartTimestampGMT` | `1790632800000` (2026-09-28T22:00:00Z) |
| | `dailySleepDTO.sleepEndTimestampGMT` | `1790659800000` (2026-09-29T05:30:00Z) |
| `hrv.json` | `hrvSummary.lastNightAvg` / `weeklyAvg` / `status` | `55` / `52` / `"BALANCED"` |
| `readiness.json` | the whole file | `[]` — this watch produces no Training Readiness (spike note §3); the selection logic is tested with an inline array instead |
| `training-status.json` | `mostRecentTrainingStatus.latestTrainingStatusData["device-1"].trainingStatusFeedbackPhrase` | `"PRODUCTIVE_1"` |
| | `...["device-1"].acuteTrainingLoadDTO.dailyTrainingLoadAcute` | `320` |
| | `...["device-1"].acuteTrainingLoadDTO.acwrPercent` | `95` |
| | `mostRecentVO2Max.generic.vo2MaxPreciseValue` | `51.4` — where this watch reports VO2max |
| `max-metrics.json` | the whole file | `[]` — never filled for this watch; the mapper prefers it when present and falls back to training-status |
| `user-summary.json` | `totalSteps` / `averageStressLevel` / `restingHeartRate` | `8421` / `27` / `46` |
| | `bodyBatteryHighestValue` / `bodyBatteryLowestValue` / `bodyBatteryAtWakeTime` | `88` / `21` / `84` |
| `activities.json` | `[0]`: `activityId` `1234567890`, `activityName` `"Morning Run"`, `startTimeGMT` `"2026-09-27 05:12:34"`, `activityType.typeKey` `"running"`, `duration` `2712.5`, `distance` `8012.3`, `averageHR` `148`, `maxHR` `171`, `aerobicTrainingEffect` `3.2`, `anaerobicTrainingEffect` `0.4`, `activityTrainingLoad` `92.7` | |
| | `[1]`: `activityId` `1234567891`, `activityName` `"Gym"`, `startTimeGMT` `"2026-09-26 16:00:00"`, `activityType.typeKey` `"strength_training"`, `duration` `3600`, no `distance`, no training effects | |

- [ ] **Step 2: Write the failing golden tests**

`src/utils/garmin/mapping.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import sleep from './__fixtures__/sleep.json'
import hrv from './__fixtures__/hrv.json'
import readiness from './__fixtures__/readiness.json'
import trainingStatus from './__fixtures__/training-status.json'
import maxMetrics from './__fixtures__/max-metrics.json'
import userSummary from './__fixtures__/user-summary.json'
import activities from './__fixtures__/activities.json'
import { mapActivities, mapDailyMetrics } from './mapping'

const FETCHED = '2026-09-29T06:00:00.000Z'

describe('mapDailyMetrics', () => {
    const row = mapDailyMetrics('user-1', '2026-09-29', {
        sleep, hrv, readiness, trainingStatus, maxMetrics, userSummary,
    }, FETCHED)

    it('reads sleep score, minutes and GMT timestamps', () => {
        expect(row.sleep_score).toBe(82)
        expect(row.sleep_minutes).toBe(450)
        expect(row.sleep_start).toBe('2026-09-28T22:00:00.000Z')
        expect(row.sleep_end).toBe('2026-09-29T05:30:00.000Z')
    })

    it('reads HRV, readiness, training status and VO2max', () => {
        expect(row.hrv_last_night).toBe(55)
        expect(row.hrv_weekly_avg).toBe(52)
        expect(row.hrv_status).toBe('BALANCED')
        expect(row.training_readiness).toBeNull() // this watch produces no Training Readiness; readiness.json is []
        expect(row.training_status).toBe('PRODUCTIVE_1')
        expect(row.acute_load).toBe(320)
        expect(row.load_ratio).toBe(0.95) // acwrPercent 95 → ratio
        expect(row.vo2max).toBe(51.4) // from training-status.mostRecentVO2Max; max-metrics.json is []
    })

    it('picks the post-sleep readiness snapshot when the endpoint does return one', () => {
        const withReadiness = mapDailyMetrics('user-1', '2026-09-29', {
            readiness: [
                { score: 40, level: 'LOW', validSleep: false },
                { score: 71, level: 'HIGH', validSleep: true },
            ],
        }, FETCHED)
        expect(withReadiness.training_readiness).toBe(71)
    })

    it('prefers max-metrics for VO2max when Garmin fills it', () => {
        const withMaxMetrics = mapDailyMetrics('user-1', '2026-09-29', {
            trainingStatus, maxMetrics: [{ generic: { vo2MaxPreciseValue: 49.94 } }],
        }, FETCHED)
        expect(withMaxMetrics.vo2max).toBe(49.9)
    })

    it('reads the user summary', () => {
        expect(row.steps).toBe(8421)
        expect(row.stress_avg).toBe(27)
        expect(row.resting_hr).toBe(46)
        expect(row.body_battery_high).toBe(88)
        expect(row.body_battery_low).toBe(21)
        expect(row.body_battery_wake).toBe(84)
    })

    it('carries identity, raw payloads and fetched_at', () => {
        expect(row.user_id).toBe('user-1')
        expect(row.date).toBe('2026-09-29')
        expect(row.fetched_at).toBe(FETCHED)
        expect(Object.keys(row.raw).sort()).toEqual(
            ['hrv', 'max_metrics', 'readiness', 'sleep', 'training_status', 'user_summary'],
        )
    })

    it('is all nulls when every payload is missing', () => {
        const empty = mapDailyMetrics('user-1', '2026-09-29', {}, FETCHED)
        expect(empty.sleep_score).toBeNull()
        expect(empty.sleep_end).toBeNull()
        expect(empty.hrv_last_night).toBeNull()
        expect(empty.training_readiness).toBeNull()
        expect(empty.vo2max).toBeNull()
        expect(empty.steps).toBeNull()
        expect(empty.raw).toEqual({})
    })

    it('tolerates a sleep payload without a dailySleepDTO', () => {
        const partial = mapDailyMetrics('user-1', '2026-09-29', { sleep: { message: 'no data' } }, FETCHED)
        expect(partial.sleep_score).toBeNull()
        expect(partial.sleep_end).toBeNull()
    })
})

describe('mapActivities', () => {
    const rows = mapActivities('user-1', activities, FETCHED)

    it('maps a run with distance and training effects', () => {
        expect(rows[0]).toMatchObject({
            user_id: 'user-1',
            garmin_activity_id: 1234567890,
            started_at: '2026-09-27T05:12:34.000Z',
            sport: 'running',
            name: 'Morning Run',
            duration_minutes: 45,
            distance_km: 8.01,
            avg_hr: 148,
            max_hr: 171,
            aerobic_te: 3.2,
            anaerobic_te: 0.4,
            training_load: 93,
            fetched_at: FETCHED,
        })
        expect(rows[0].raw).toEqual(activities[0])
    })

    it('maps a gym session with nulls where Garmin sent nothing', () => {
        expect(rows[1]).toMatchObject({
            garmin_activity_id: 1234567891,
            sport: 'strength_training',
            duration_minutes: 60,
            distance_km: null,
            aerobic_te: null,
            anaerobic_te: null,
            training_load: null,
        })
    })

    it('skips entries without an activityId or start time, and non-arrays', () => {
        expect(mapActivities('user-1', [{ activityName: 'ghost' }], FETCHED)).toEqual([])
        expect(mapActivities('user-1', { not: 'a list' }, FETCHED)).toEqual([])
    })
})
```

- [ ] **Step 3: Run it to see it fail**

```bash
npx vitest run src/utils/garmin/mapping.test.ts
```
Expected: FAIL, `Cannot find module './mapping'`.

- [ ] **Step 4: Implement `mapping.ts`**

```ts
import type { ActivityRow, DailyMetricsRow } from './types'

/**
 * Pure Garmin JSON → row mappers. No I/O. The paths below are the ones the
 * Vercel spike observed for this watch (docs/superpowers/spikes/
 * 2026-09-29-garmin-from-vercel.md); mapping.test.ts pins them against the
 * scrubbed fixtures, so a Garmin payload change fails a test rather than
 * silently writing nulls.
 */

export type DailyPayloads = {
    sleep?: unknown
    hrv?: unknown
    readiness?: unknown
    trainingStatus?: unknown
    maxMetrics?: unknown
    userSummary?: unknown
}

function get(source: unknown, path: readonly (string | number)[]): unknown {
    let current: unknown = source
    for (const key of path) {
        if (current === null || typeof current !== 'object') return undefined
        current = (current as Record<string | number, unknown>)[key]
    }
    return current
}

function num(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

function round(value: number | null, decimals: number): number | null {
    if (value === null) return null
    const factor = 10 ** decimals
    return Math.round(value * factor) / factor
}

function msToIso(value: unknown): string | null {
    const ms = num(value)
    return ms === null ? null : new Date(ms).toISOString()
}

/** Garmin's aggregated training status is keyed by device id; take the first device. */
function firstDevice(trainingStatus: unknown): unknown {
    const byDevice = get(trainingStatus, ['mostRecentTrainingStatus', 'latestTrainingStatusData'])
    if (byDevice === null || typeof byDevice !== 'object') return undefined
    return Object.values(byDevice as Record<string, unknown>)[0]
}

/** The post-sleep readiness snapshot wins; otherwise the first entry. */
function readinessScore(readiness: unknown): number | null {
    if (!Array.isArray(readiness) || readiness.length === 0) return null
    const valid = readiness.filter(entry => get(entry, ['validSleep']) === true)
    const chosen = valid.length > 0 ? valid[valid.length - 1] : readiness[0]
    return num(get(chosen, ['score']))
}

/** acwrPercent arrives as a percentage (95); the column stores a ratio (0.95). */
function loadRatio(device: unknown): number | null {
    const percent = num(get(device, ['acuteTrainingLoadDTO', 'acwrPercent']))
    return percent === null ? null : round(percent / 100, 2)
}

export function mapDailyMetrics(
    userId: string,
    date: string,
    payloads: DailyPayloads,
    fetchedAt: string,
): DailyMetricsRow {
    const dto = get(payloads.sleep, ['dailySleepDTO'])
    const hrvSummary = get(payloads.hrv, ['hrvSummary'])
    const device = firstDevice(payloads.trainingStatus)
    const sleepSeconds = num(get(dto, ['sleepTimeSeconds']))

    const raw: Record<string, unknown> = {}
    if (payloads.sleep !== undefined) raw.sleep = payloads.sleep
    if (payloads.hrv !== undefined) raw.hrv = payloads.hrv
    if (payloads.readiness !== undefined) raw.readiness = payloads.readiness
    if (payloads.trainingStatus !== undefined) raw.training_status = payloads.trainingStatus
    if (payloads.maxMetrics !== undefined) raw.max_metrics = payloads.maxMetrics
    if (payloads.userSummary !== undefined) raw.user_summary = payloads.userSummary

    return {
        user_id: userId,
        date,
        resting_hr: num(get(payloads.userSummary, ['restingHeartRate'])),
        hrv_last_night: num(get(hrvSummary, ['lastNightAvg'])),
        hrv_weekly_avg: num(get(hrvSummary, ['weeklyAvg'])),
        hrv_status: str(get(hrvSummary, ['status'])),
        sleep_score: num(get(dto, ['sleepScores', 'overall', 'value'])),
        sleep_minutes: sleepSeconds === null ? null : Math.round(sleepSeconds / 60),
        sleep_start: msToIso(get(dto, ['sleepStartTimestampGMT'])),
        sleep_end: msToIso(get(dto, ['sleepEndTimestampGMT'])),
        body_battery_wake: num(get(payloads.userSummary, ['bodyBatteryAtWakeTime'])),
        body_battery_low: num(get(payloads.userSummary, ['bodyBatteryLowestValue'])),
        body_battery_high: num(get(payloads.userSummary, ['bodyBatteryHighestValue'])),
        stress_avg: num(get(payloads.userSummary, ['averageStressLevel'])),
        steps: num(get(payloads.userSummary, ['totalSteps'])),
        // max-metrics when Garmin fills it; this watch never does (spike note §3),
        // so the aggregated training status carries the current VO2max instead.
        vo2max: round(
            num(get(payloads.maxMetrics, [0, 'generic', 'vo2MaxPreciseValue']))
                ?? num(get(payloads.trainingStatus, ['mostRecentVO2Max', 'generic', 'vo2MaxPreciseValue'])),
            1,
        ),
        training_status: str(get(device, ['trainingStatusFeedbackPhrase'])),
        acute_load: num(get(device, ['acuteTrainingLoadDTO', 'dailyTrainingLoadAcute'])),
        load_ratio: loadRatio(device),
        training_readiness: readinessScore(payloads.readiness),
        raw,
        fetched_at: fetchedAt,
    }
}

/** "2026-09-27 05:12:34" (GMT) → ISO. Anything else → null, and the activity is skipped. */
function gmtToIso(value: unknown): string | null {
    const text = str(value)
    if (!text) return null
    const iso = `${text.replace(' ', 'T')}Z`
    const ms = Date.parse(iso)
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

export function mapActivities(userId: string, list: unknown, fetchedAt: string): ActivityRow[] {
    if (!Array.isArray(list)) return []
    const rows: ActivityRow[] = []
    for (const item of list) {
        const id = num(get(item, ['activityId']))
        const startedAt = gmtToIso(get(item, ['startTimeGMT']))
        if (id === null || startedAt === null) continue
        const seconds = num(get(item, ['duration']))
        const meters = num(get(item, ['distance']))
        const load = num(get(item, ['activityTrainingLoad']))
        rows.push({
            user_id: userId,
            garmin_activity_id: id,
            started_at: startedAt,
            sport: str(get(item, ['activityType', 'typeKey'])),
            name: str(get(item, ['activityName'])),
            duration_minutes: seconds === null ? null : Math.round(seconds / 60),
            distance_km: meters === null ? null : round(meters / 1000, 2),
            avg_hr: num(get(item, ['averageHR'])),
            max_hr: num(get(item, ['maxHR'])),
            aerobic_te: round(num(get(item, ['aerobicTrainingEffect'])), 1),
            anaerobic_te: round(num(get(item, ['anaerobicTrainingEffect'])), 1),
            training_load: load === null ? null : Math.round(load),
            raw: item as Record<string, unknown>,
            fetched_at: fetchedAt,
        })
    }
    return rows
}
```

- [ ] **Step 5: Implement `client.ts`**

```ts
import { GarminAuthenticationError, type GarminClient } from 'garmin-auth/client'
import { buildRequest, type RequestCtx } from 'garmin-auth/endpoints'

/**
 * Two helpers over garmin-auth's GarminClient, whose connectapi() takes a
 * bare path: the endpoint table hands back {url, params}, so the query string
 * is assembled here, once.
 */

export type EndpointSpec = Parameters<typeof buildRequest>[0]

export async function garminGet<T>(client: GarminClient, spec: EndpointSpec, ctx: RequestCtx): Promise<T> {
    const { url, params } = buildRequest(spec, ctx)
    const query = params
        ? '?' + new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString()
        : ''
    return client.connectapi<T>(`${url}${query}`)
}

/** The activity list over a date range; the endpoint table's spec is single-day and capped at 20. */
export function activitiesRangePath(startDate: string, endDate: string): string {
    const query = new URLSearchParams({ startDate, endDate, start: '0', limit: '100' })
    return `/activitylist-service/activities/search/activities?${query.toString()}`
}

/**
 * The display name the wellness endpoints key on. Also the lightweight call
 * garmin-auth uses to validate cached tokens: a 401 here refreshes once, and
 * a failure after that is a dead credential.
 */
export async function fetchDisplayName(client: GarminClient): Promise<string> {
    const profile = await client.connectapi<{ displayName?: string }>('/userprofile-service/socialProfile')
    if (!profile?.displayName) throw new GarminAuthenticationError('socialProfile returned no displayName')
    return profile.displayName
}
```

- [ ] **Step 6: Run the tests, then commit**

```bash
npx vitest run src/utils/garmin/mapping.test.ts
```
Expected: PASS (eleven tests). If `resolveJsonModule` errors appear, add `"resolveJsonModule": true` under `compilerOptions` in `tsconfig.json`.

```bash
git add src/utils/garmin/__fixtures__ src/utils/garmin/client.ts src/utils/garmin/mapping.ts src/utils/garmin/mapping.test.ts tsconfig.json
printf 'feat(garmin): request helpers and golden-tested payload mappers\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---

### Task 8: `syncGarmin`

**Files:**
- Create: `src/utils/garmin/sync.ts`
- Create: `src/utils/garmin/sync.test.ts`
- Modify: `next.config.ts`

**Interfaces:**
- Consumes: `SupabaseTokenStore` (Task 5), `garminGet`, `activitiesRangePath`, `fetchDisplayName` (Task 7), `mapDailyMetrics`, `mapActivities` (Task 7), `DAILY_ENDPOINTS` from `garmin-auth/endpoints`.
- Produces:
  ```ts
  type SyncResult =
      | { status: 'synced'; daysUpserted: number; activitiesUpserted: number; warnings: string[] }
      | { status: 'disconnected'; reason: 'no_tokens' | 'rejected' }
      | { status: 'error'; message: string }
  syncGarmin(supabase: SupabaseClient, userId: string, opts: { today: string; now?: Date }): Promise<SyncResult>
  ```
  `today` is the user's local date (`yyyy-MM-dd`); the route derives it from the profile timezone (Task 11).

- [ ] **Step 1: Write the failing test**

`src/utils/garmin/sync.test.ts`. Real local database, stubbed Garmin: the global `fetch` is replaced with a router that serves fixtures for Garmin hosts and passes everything else to the real `fetch`, so supabase-js keeps working.

```ts
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import sleep from './__fixtures__/sleep.json'
import hrv from './__fixtures__/hrv.json'
import readiness from './__fixtures__/readiness.json'
import trainingStatus from './__fixtures__/training-status.json'
import maxMetrics from './__fixtures__/max-metrics.json'
import userSummary from './__fixtures__/user-summary.json'
import activities from './__fixtures__/activities.json'
import { SupabaseTokenStore } from './token-store'
import { syncGarmin } from './sync'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch

type Route = (url: URL, init?: RequestInit) => Response | null

/** Serve Garmin from `route`; everything else goes to the network as before. */
function stubGarmin(route: Route) {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        if (url.hostname.endsWith('garmin.com')) {
            const response = route(url, init)
            return Promise.resolve(response ?? new Response('{"error":"unrouted"}', { status: 500 }))
        }
        return realFetch(input, init)
    })
}

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The happy path: every endpoint answers with its fixture. */
const happy: Route = (url) => {
    const p = url.pathname
    if (p.endsWith('/socialProfile')) return json({ displayName: 'display-1' })
    if (p.includes('/dailySleepData/')) return json(sleep)
    if (p.includes('/hrv-service/hrv/')) return json(hrv)
    if (p.includes('/trainingreadiness/')) return json(readiness)
    if (p.includes('/trainingstatus/')) return json(trainingStatus)
    if (p.includes('/maxmet/')) return json(maxMetrics)
    if (p.includes('/usersummary/daily/')) return json(userSummary)
    if (p.includes('/activities/search/')) return json(activities)
    return null
}

describe.skipIf(!stackIsUp)('syncGarmin', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `garmin-sync-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient
    const tokens = { di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    afterEach(() => vi.unstubAllGlobals())

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('is disconnected (no_tokens) before any login', async () => {
        stubGarmin(happy)
        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'disconnected', reason: 'no_tokens' })
    })

    it('syncs two days of metrics and the activity list, and stamps the credential', async () => {
        await new SupabaseTokenStore(user, userId).connect(tokens)
        stubGarmin(happy)

        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result).toMatchObject({ status: 'synced', daysUpserted: 2, activitiesUpserted: 2, warnings: [] })

        const metrics = await admin.from('garmin_daily_metrics').select('date, sleep_score, steps')
            .eq('user_id', userId).order('date')
        expect(metrics.data).toEqual([
            { date: '2026-09-28', sleep_score: 82, steps: 8421 },
            { date: '2026-09-29', sleep_score: 82, steps: 8421 },
        ])

        const acts = await admin.from('garmin_activities').select('garmin_activity_id, sport').eq('user_id', userId)
        expect(acts.data).toHaveLength(2)

        const cred = await admin.from('garmin_credentials').select('last_synced_at, last_error').eq('user_id', userId).single()
        expect(cred.data.last_synced_at).not.toBeNull()
        expect(cred.data.last_error).toBeNull()
    })

    it('is idempotent: a second run upserts, it does not duplicate', async () => {
        stubGarmin(happy)
        await syncGarmin(user, userId, { today: '2026-09-29' })
        const metrics = await admin.from('garmin_daily_metrics').select('id').eq('user_id', userId)
        expect(metrics.data).toHaveLength(2)
        const acts = await admin.from('garmin_activities').select('id').eq('user_id', userId)
        expect(acts.data).toHaveLength(2)
    })

    it('keeps going when one endpoint fails: nulls for that field, a warning, last_error set', async () => {
        stubGarmin((url, init) => (url.pathname.includes('/hrv-service/') ? json({ message: 'boom' }, 500) : happy(url, init)))
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')
        if (result.status !== 'synced') return
        expect(result.warnings).toEqual(['hrv 2026-09-28: 500', 'hrv 2026-09-29: 500'])

        const row = await admin.from('garmin_daily_metrics').select('hrv_last_night, sleep_score')
            .eq('user_id', userId).eq('date', '2026-09-29').single()
        expect(row.data).toEqual({ hrv_last_night: null, sleep_score: 82 })

        const cred = await admin.from('garmin_credentials').select('last_error').eq('user_id', userId).single()
        expect(cred.data.last_error).toBe('hrv 2026-09-28: 500; hrv 2026-09-29: 500')
    })

    it('persists a refreshed token when Garmin rotates it', async () => {
        let profileCalls = 0
        stubGarmin((url, init) => {
            if (url.hostname === 'diauth.garmin.com') return json({ access_token: 'access-2', refresh_token: 'refresh-2' })
            if (url.pathname.endsWith('/socialProfile') && profileCalls++ === 0) return json({ message: 'expired' }, 401)
            return happy(url, init)
        })
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')
        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!)).toEqual({
            di_token: 'access-2', di_refresh_token: 'refresh-2', di_client_id: 'client',
        })
    })

    it('treats a 500 on the profile call as transient, not as a dead credential', async () => {
        stubGarmin((url) => (url.pathname.endsWith('/socialProfile') ? json({ message: 'boom' }, 500) : null))
        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'error', message: 'socialProfile: 500' })
        const cred = await admin.from('garmin_credentials').select('status').eq('user_id', userId).single()
        expect(cred.data.status).toBe('connected')
    })

    it('marks the credential invalid when the refresh itself is refused', async () => {
        stubGarmin((url) => {
            if (url.hostname === 'diauth.garmin.com') return json({ error: 'invalid_grant' }, 400)
            if (url.pathname.endsWith('/socialProfile')) return json({ message: 'expired' }, 401)
            return null
        })
        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'disconnected', reason: 'rejected' })
        const cred = await admin.from('garmin_credentials').select('status, tokens_encrypted').eq('user_id', userId).single()
        expect(cred.data).toEqual({ status: 'invalid', tokens_encrypted: null })
    })
})
```

- [ ] **Step 2: Run it to see it fail**

```bash
npx vitest run src/utils/garmin/sync.test.ts
```
Expected: FAIL, `Cannot find module './sync'`.

- [ ] **Step 3: Implement `sync.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, format, parseISO } from 'date-fns'
import { GarminAuthenticationError, GarminClient } from 'garmin-auth/client'
import { DAILY_ENDPOINTS } from 'garmin-auth/endpoints'
import { activitiesRangePath, fetchDisplayName, garminGet } from './client'
import { mapActivities, mapDailyMetrics, type DailyPayloads } from './mapping'
import { SupabaseTokenStore } from './token-store'

/**
 * One Garmin sync for one user (spec §4.3): validate and refresh the tokens,
 * fetch yesterday's and today's daily metrics and 14 days of activities,
 * upsert them, persist the (possibly rotated) tokens, stamp the credential.
 *
 * Runs under the user's own session; every write is RLS-scoped and every
 * upsert names its conflict target so a re-run is a no-op, not a duplicate.
 *
 * Nothing here logs a payload. A failed endpoint becomes a warning of the
 * form "<name> <date>: <status>", stored on the credential row as last_error.
 */

export type SyncResult =
    | { status: 'synced'; daysUpserted: number; activitiesUpserted: number; warnings: string[] }
    | { status: 'disconnected'; reason: 'no_tokens' | 'rejected' }
    | { status: 'error'; message: string }

const ACTIVITY_DAYS = 14

type DailyEndpointName = 'sleep' | 'hrv' | 'readiness' | 'trainingStatus' | 'maxMetrics' | 'userSummary'

const DAILY: Record<DailyEndpointName, { spec: (typeof DAILY_ENDPOINTS)[string]; label: string }> = {
    sleep: { spec: DAILY_ENDPOINTS.sleep_data, label: 'sleep' },
    hrv: { spec: DAILY_ENDPOINTS.hrv_data, label: 'hrv' },
    readiness: { spec: DAILY_ENDPOINTS.training_readiness, label: 'readiness' },
    trainingStatus: { spec: DAILY_ENDPOINTS.training_status, label: 'training_status' },
    maxMetrics: { spec: DAILY_ENDPOINTS.max_metrics, label: 'max_metrics' },
    userSummary: { spec: DAILY_ENDPOINTS.user_summary, label: 'user_summary' },
}

function statusOf(err: unknown): string {
    // GarminClient throws GarminAuthenticationError("connectapi <path> → <status>") on any non-2xx.
    const match = err instanceof Error ? /(\d{3})$/.exec(err.message.trim()) : null
    return match ? match[1] : 'error'
}

/**
 * GarminClient throws the same error class for a dead credential and for a
 * bad minute at Garmin. Only the first may invalidate the stored tokens: a
 * 401/403 that survived the client's one refresh attempt, or a refresh that
 * was refused outright. A 500 on the profile call is a transient error.
 */
function isRejection(err: unknown): boolean {
    if (!(err instanceof GarminAuthenticationError)) return false
    const status = statusOf(err)
    return status === '401' || status === '403'
        || err.message.startsWith('DI refresh')
        || err.message.startsWith('No DI refresh')
}

/**
 * The six daily endpoints for one date, one after another — deliberately not
 * in parallel. GarminClient refreshes the DI token inside each request on a
 * 401, with no lock, and the refresh token can rotate; six concurrent
 * requests meeting an expired token would race six refreshes on one stale
 * refresh token and most would lose. Sequential costs about two seconds a
 * day and cannot race.
 */
async function fetchDay(
    client: GarminClient,
    display: string,
    cdate: string,
): Promise<{ payloads: DailyPayloads; warnings: string[] }> {
    const payloads: DailyPayloads = {}
    const warnings: string[] = []
    for (const name of Object.keys(DAILY) as DailyEndpointName[]) {
        try {
            payloads[name] = await garminGet<unknown>(client, DAILY[name].spec, { display, cdate })
        } catch (err) {
            warnings.push(`${DAILY[name].label} ${cdate}: ${statusOf(err)}`)
        }
    }
    return { payloads, warnings }
}

export async function syncGarmin(
    supabase: SupabaseClient,
    userId: string,
    opts: { today: string; now?: Date },
): Promise<SyncResult> {
    const store = new SupabaseTokenStore(supabase, userId)
    const fetchedAt = (opts.now ?? new Date()).toISOString()

    let tokens: string | null
    try {
        tokens = await store.load()
    } catch (err) {
        return { status: 'error', message: err instanceof Error ? err.message : 'token load failed' }
    }
    if (!tokens) return { status: 'disconnected', reason: 'no_tokens' }

    const client = new GarminClient()
    client.loads(tokens)

    let display: string
    try {
        display = await fetchDisplayName(client)
    } catch (err) {
        if (isRejection(err)) {
            await store.delete()
            return { status: 'disconnected', reason: 'rejected' }
        }
        return { status: 'error', message: `socialProfile: ${statusOf(err)}` }
    }

    const today = parseISO(opts.today)
    const dates = [format(addDays(today, -1), 'yyyy-MM-dd'), opts.today]
    const warnings: string[] = []
    let daysUpserted = 0

    for (const cdate of dates) {
        const day = await fetchDay(client, display, cdate)
        warnings.push(...day.warnings)
        const row = mapDailyMetrics(userId, cdate, day.payloads, fetchedAt)
        const { error } = await supabase
            .from('garmin_daily_metrics')
            .upsert(row, { onConflict: 'user_id,date' })
        if (error) return { status: 'error', message: `garmin_daily_metrics upsert: ${error.code}` }
        daysUpserted += 1
    }

    let activitiesUpserted = 0
    try {
        const start = format(addDays(today, -ACTIVITY_DAYS), 'yyyy-MM-dd')
        const list = await client.connectapi<unknown>(activitiesRangePath(start, opts.today))
        const rows = mapActivities(userId, list, fetchedAt)
        if (rows.length > 0) {
            const { error } = await supabase
                .from('garmin_activities')
                .upsert(rows, { onConflict: 'user_id,garmin_activity_id' })
            if (error) return { status: 'error', message: `garmin_activities upsert: ${error.code}` }
        }
        activitiesUpserted = rows.length
    } catch (err) {
        warnings.push(`activities: ${statusOf(err)}`)
    }

    // Persist after the fetches: the refresh, if any, happened inside them.
    await store.save(client.dumps())
    await store.recordSync({ error: warnings.length > 0 ? warnings.join('; ') : null })

    return { status: 'synced', daysUpserted, activitiesUpserted, warnings }
}
```

- [ ] **Step 4: Run the tests**

```bash
npx vitest run src/utils/garmin/sync.test.ts
```
Expected: PASS (seven tests) with the stack up.

- [ ] **Step 5: Tell the bundler about the package, then build**

`next.config.ts`:

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // garmin-auth is CommonJS and require()s pg lazily inside its Postgres
  // token store (which this app does not use). Left to the bundler, the lazy
  // require produces warnings and can break at runtime; as an external
  // package it is loaded from node_modules like any Node module.
  serverExternalPackages: ["garmin-auth", "pg"],
};

export default nextConfig;
```

```bash
npm run build
```
Expected: the build succeeds with no warning mentioning `garmin-auth` or `pg`.

- [ ] **Step 6: Commit**

```bash
git add src/utils/garmin/sync.ts src/utils/garmin/sync.test.ts next.config.ts
printf 'feat(garmin): syncGarmin - daily metrics and activities under the user session\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---
### Task 9: Settings — the Training profile card

**Files:**
- Create: `src/utils/planner/profile.ts`
- Create: `src/utils/planner/profile.test.ts`
- Create: `src/app/settings/training-profile-form.tsx`
- Create: `src/app/settings/training-profile-form.test.tsx`
- Modify: `src/app/settings/actions.ts`
- Modify: `src/app/settings/page.tsx`

**Interfaces:**
- Produces:
  ```ts
  type WeeklyTarget = { activity_type_id: string; per_week: number }
  type Commitment = { activity_type_id: string; weekday: number; start_time: string; duration_minutes: number; label: string }
  type TrainingProfile = { timezone: string; coach_notes: string; weekly_targets: WeeklyTarget[]; commitments: Commitment[] }
  trainingProfileSchema, weeklyTargetsSchema, commitmentsSchema   // zod
  DEFAULT_TRAINING_PROFILE: TrainingProfile
  parseTrainingProfile(row: unknown): { profile: TrainingProfile; warning: string | null }
  saveTrainingProfile(prevState: TrainingProfileState, formData: FormData): Promise<TrainingProfileState>   // Server Action
  ```
  Wave 2's brief builder consumes `parseTrainingProfile`.

- [ ] **Step 1: Write the failing schema tests**

`src/utils/planner/profile.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { DEFAULT_TRAINING_PROFILE, parseTrainingProfile, trainingProfileSchema } from './profile'

const RUN = '11111111-1111-4111-8111-111111111111'

describe('trainingProfileSchema', () => {
    it('accepts a complete profile', () => {
        const parsed = trainingProfileSchema.safeParse({
            timezone: 'Europe/Helsinki',
            coach_notes: '3 runs: one short easy, one interval, one long easy.',
            weekly_targets: [{ activity_type_id: RUN, per_week: 3 }],
            commitments: [{ activity_type_id: RUN, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
        })
        expect(parsed.success).toBe(true)
    })

    it('rejects an unknown timezone, a bad time, and out-of-range numbers', () => {
        expect(trainingProfileSchema.safeParse({ ...DEFAULT_TRAINING_PROFILE, timezone: 'Mars/Olympus' }).success).toBe(false)
        expect(trainingProfileSchema.safeParse({
            ...DEFAULT_TRAINING_PROFILE,
            commitments: [{ activity_type_id: RUN, weekday: 2, start_time: '6pm', duration_minutes: 90, label: 'x' }],
        }).success).toBe(false)
        expect(trainingProfileSchema.safeParse({
            ...DEFAULT_TRAINING_PROFILE,
            weekly_targets: [{ activity_type_id: RUN, per_week: 8 }],
        }).success).toBe(false)
        expect(trainingProfileSchema.safeParse({
            ...DEFAULT_TRAINING_PROFILE,
            commitments: [{ activity_type_id: RUN, weekday: 7, start_time: '18:00', duration_minutes: 90, label: 'x' }],
        }).success).toBe(false)
    })
})

describe('parseTrainingProfile', () => {
    it('reads a database row', () => {
        const { profile, warning } = parseTrainingProfile({
            timezone: 'Europe/Helsinki', coach_notes: 'notes',
            weekly_targets: [{ activity_type_id: RUN, per_week: 3 }], commitments: [],
        })
        expect(warning).toBeNull()
        expect(profile.timezone).toBe('Europe/Helsinki')
        expect(profile.weekly_targets).toHaveLength(1)
    })

    it('falls back to the defaults with a warning when the row does not parse', () => {
        const { profile, warning } = parseTrainingProfile({ timezone: 'UTC', weekly_targets: 'nope' })
        expect(profile).toEqual(DEFAULT_TRAINING_PROFILE)
        expect(warning).not.toBeNull()
    })

    it('returns the defaults for a missing row', () => {
        expect(parseTrainingProfile(null).profile).toEqual(DEFAULT_TRAINING_PROFILE)
    })
})
```

- [ ] **Step 2: Run it to see it fail**

```bash
npx vitest run src/utils/planner/profile.test.ts
```
Expected: FAIL, `Cannot find module './profile'`.

- [ ] **Step 3: Implement `profile.ts`**

```ts
import { z } from 'zod'

/**
 * The owner's training profile (spec §5.2): what the coach plans toward.
 * Stored as columns on planner_settings; the two lists as JSONB. Validated
 * here on the way in (Server Action) and on the way out (the brief), so a
 * hand-edited row can never reach the model unchecked.
 */

const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/

function isValidTimeZone(name: string): boolean {
    try {
        new Intl.DateTimeFormat('en', { timeZone: name })
        return true
    } catch {
        return false
    }
}

export const weeklyTargetSchema = z.object({
    activity_type_id: z.uuid(),
    per_week: z.number().int().min(0).max(7),
})
export const weeklyTargetsSchema = z.array(weeklyTargetSchema).max(20)

export const commitmentSchema = z.object({
    activity_type_id: z.uuid(),
    /** 0 = Sunday … 6 = Saturday, matching date-fns getDay(). */
    weekday: z.number().int().min(0).max(6),
    start_time: z.string().regex(TIME_24H, 'Use HH:mm'),
    duration_minutes: z.number().int().min(15).max(300),
    label: z.string().trim().min(1).max(60),
})
export const commitmentsSchema = z.array(commitmentSchema).max(20)

export const trainingProfileSchema = z.object({
    timezone: z.string().refine(isValidTimeZone, 'Unknown timezone'),
    coach_notes: z.string().max(4000),
    weekly_targets: weeklyTargetsSchema,
    commitments: commitmentsSchema,
})

export type WeeklyTarget = z.infer<typeof weeklyTargetSchema>
export type Commitment = z.infer<typeof commitmentSchema>
export type TrainingProfile = z.infer<typeof trainingProfileSchema>

export const DEFAULT_TRAINING_PROFILE: TrainingProfile = {
    timezone: 'UTC',
    coach_notes: '',
    weekly_targets: [],
    commitments: [],
}

/** A planner_settings row (or null) → a profile, never throwing. */
export function parseTrainingProfile(row: unknown): { profile: TrainingProfile; warning: string | null } {
    if (row === null || row === undefined) return { profile: DEFAULT_TRAINING_PROFILE, warning: null }
    const parsed = trainingProfileSchema.safeParse(row)
    if (parsed.success) return { profile: parsed.data, warning: null }
    return {
        profile: DEFAULT_TRAINING_PROFILE,
        warning: `training profile did not parse: ${parsed.error.issues[0]?.path.join('.') ?? 'unknown field'}`,
    }
}

/** The weekday labels the form shows, indexed like `Commitment.weekday`. */
export const WEEKDAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
```

- [ ] **Step 4: Run the schema tests**

```bash
npx vitest run src/utils/planner/profile.test.ts
```
Expected: PASS (five tests).

- [ ] **Step 5: Write the failing form test**

`src/app/settings/training-profile-form.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TrainingProfileForm } from './training-profile-form'
import { DEFAULT_TRAINING_PROFILE } from '@/utils/planner/profile'

const RUN = '11111111-1111-4111-8111-111111111111'
const GYM = '22222222-2222-4222-8222-222222222222'
const types = [{ id: RUN, name: 'Run' }, { id: GYM, name: 'Gym' }]

describe('TrainingProfileForm', () => {
    it('renders the saved targets and commitments', () => {
        render(
            <TrainingProfileForm
                activityTypes={types}
                initial={{
                    timezone: 'Europe/Helsinki',
                    coach_notes: 'Keep Sundays long.',
                    weekly_targets: [{ activity_type_id: RUN, per_week: 3 }],
                    commitments: [{ activity_type_id: RUN, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
                }}
                onSubmitAction={vi.fn()}
            />,
        )
        expect(screen.getByLabelText('Coach notes')).toHaveValue('Keep Sundays long.')
        expect(screen.getByLabelText('Timezone')).toHaveValue('Europe/Helsinki')
        expect(within(screen.getByTestId('targets')).getAllByRole('row')).toHaveLength(1)
        expect(within(screen.getByTestId('commitments')).getByDisplayValue('Tennis practice')).toBeInTheDocument()
    })

    it('adds and removes rows, and submits both lists as JSON', async () => {
        const user = userEvent.setup()
        const onSubmitAction = vi.fn().mockResolvedValue({ success: true })
        render(<TrainingProfileForm activityTypes={types} initial={DEFAULT_TRAINING_PROFILE} onSubmitAction={onSubmitAction} />)

        await user.click(screen.getByRole('button', { name: 'Add target' }))
        await user.selectOptions(within(screen.getByTestId('targets')).getByLabelText('Activity'), GYM)
        await user.clear(within(screen.getByTestId('targets')).getByLabelText('Per week'))
        await user.type(within(screen.getByTestId('targets')).getByLabelText('Per week'), '2')

        await user.click(screen.getByRole('button', { name: 'Add commitment' }))
        await user.click(screen.getByRole('button', { name: 'Remove commitment' }))
        expect(within(screen.getByTestId('commitments')).queryAllByRole('row')).toHaveLength(0)

        await user.click(screen.getByRole('button', { name: 'Save profile' }))

        const formData = onSubmitAction.mock.calls[0][1] as FormData
        expect(JSON.parse(String(formData.get('weekly_targets')))).toEqual([{ activity_type_id: GYM, per_week: 2 }])
        expect(JSON.parse(String(formData.get('commitments')))).toEqual([])
    })

    it('every control is at least 44px tall', () => {
        render(<TrainingProfileForm activityTypes={types} initial={DEFAULT_TRAINING_PROFILE} onSubmitAction={vi.fn()} />)
        for (const button of screen.getAllByRole('button')) expect(button.className).toMatch(/h-11/)
    })
})
```

- [ ] **Step 6: Run it to see it fail**

```bash
npx vitest run src/app/settings/training-profile-form.test.tsx
```
Expected: FAIL, `Cannot find module './training-profile-form'`.

- [ ] **Step 7: Implement the form**

`src/app/settings/training-profile-form.tsx`. Native `<select>` elements, not the Radix Select: they work with a phone's native picker, need no pointer shims in jsdom, and carry a label. Rows are `role="row"` so the tests can count them.

```tsx
'use client'

import { useActionState, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SubmitButton } from '@/components/submit-button'
import { WEEKDAY_LABELS, type Commitment, type TrainingProfile, type WeeklyTarget } from '@/utils/planner/profile'

export type TrainingProfileState = { error?: string; success?: boolean } | null

type ActivityType = { id: string; name: string }

interface TrainingProfileFormProps {
    activityTypes: ActivityType[]
    initial: TrainingProfile
    onSubmitAction: (state: TrainingProfileState, formData: FormData) => Promise<TrainingProfileState>
}

const SELECT_CLASS = 'h-11 w-full rounded-md border border-input bg-background px-3 text-sm'

function timeZoneOptions(current: string): string[] {
    const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
    return zones.includes(current) ? zones : [current, ...zones]
}

export function TrainingProfileForm({ activityTypes, initial, onSubmitAction }: TrainingProfileFormProps) {
    const [state, formAction] = useActionState(onSubmitAction, null)
    const [timezone, setTimezone] = useState(initial.timezone)
    const [targets, setTargets] = useState<WeeklyTarget[]>(initial.weekly_targets)
    const [commitments, setCommitments] = useState<Commitment[]>(initial.commitments)
    const firstType = activityTypes[0]?.id ?? ''

    // A profile never saved carries the column default 'UTC'; propose the
    // phone's own zone instead, once, on the client.
    useEffect(() => {
        if (initial.timezone === 'UTC') {
            const local = Intl.DateTimeFormat().resolvedOptions().timeZone
            if (local) setTimezone(local)
        }
    }, [initial.timezone])

    function updateTarget(index: number, patch: Partial<WeeklyTarget>) {
        setTargets(list => list.map((row, i) => (i === index ? { ...row, ...patch } : row)))
    }
    function updateCommitment(index: number, patch: Partial<Commitment>) {
        setCommitments(list => list.map((row, i) => (i === index ? { ...row, ...patch } : row)))
    }

    return (
        <form action={formAction} className="grid gap-5">
            <div className="grid gap-2">
                <Label htmlFor="timezone">Timezone</Label>
                <select id="timezone" name="timezone" className={SELECT_CLASS} value={timezone} onChange={e => setTimezone(e.target.value)}>
                    {timeZoneOptions(timezone).map(zone => <option key={zone} value={zone}>{zone}</option>)}
                </select>
            </div>

            <div className="grid gap-2">
                <Label htmlFor="coach_notes">Coach notes</Label>
                <textarea
                    id="coach_notes"
                    name="coach_notes"
                    rows={4}
                    maxLength={4000}
                    defaultValue={initial.coach_notes}
                    className="min-h-[88px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    placeholder="3 runs a week: one short easy, one interval, one long easy. At least one gym."
                />
                <p className="text-sm text-muted-foreground">The coach reads this word for word every morning.</p>
            </div>

            <div className="grid gap-2" data-testid="targets">
                <Label>Weekly targets</Label>
                {targets.map((row, index) => (
                    <div key={index} role="row" className="grid grid-cols-[1fr_5rem_2.75rem] items-end gap-2">
                        <div className="grid gap-1">
                            <Label htmlFor={`target-type-${index}`} className="text-xs">Activity</Label>
                            <select id={`target-type-${index}`} className={SELECT_CLASS} value={row.activity_type_id}
                                onChange={e => updateTarget(index, { activity_type_id: e.target.value })}>
                                {activityTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                        </div>
                        <div className="grid gap-1">
                            <Label htmlFor={`target-count-${index}`} className="text-xs">Per week</Label>
                            <Input id={`target-count-${index}`} type="number" min={0} max={7} className="h-11" value={row.per_week}
                                onChange={e => updateTarget(index, { per_week: Number(e.target.value) })} />
                        </div>
                        <Button type="button" variant="ghost" size="icon" className="h-11 w-11" aria-label="Remove target"
                            onClick={() => setTargets(list => list.filter((_, i) => i !== index))}>
                            <Trash2 className="h-4 w-4" />
                        </Button>
                    </div>
                ))}
                <Button type="button" variant="outline" className="h-11" onClick={() => setTargets(list => [...list, { activity_type_id: firstType, per_week: 1 }])}>
                    Add target
                </Button>
            </div>

            <div className="grid gap-2" data-testid="commitments">
                <Label>Fixed commitments</Label>
                {commitments.map((row, index) => (
                    <div key={index} role="row" className="grid gap-2 rounded-md border p-3">
                        <div className="grid gap-1">
                            <Label htmlFor={`commit-label-${index}`} className="text-xs">Label</Label>
                            <Input id={`commit-label-${index}`} className="h-11" maxLength={60} value={row.label}
                                onChange={e => updateCommitment(index, { label: e.target.value })} />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <div className="grid gap-1">
                                <Label htmlFor={`commit-type-${index}`} className="text-xs">Activity</Label>
                                <select id={`commit-type-${index}`} className={SELECT_CLASS} value={row.activity_type_id}
                                    onChange={e => updateCommitment(index, { activity_type_id: e.target.value })}>
                                    {activityTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                                </select>
                            </div>
                            <div className="grid gap-1">
                                <Label htmlFor={`commit-day-${index}`} className="text-xs">Weekday</Label>
                                <select id={`commit-day-${index}`} className={SELECT_CLASS} value={row.weekday}
                                    onChange={e => updateCommitment(index, { weekday: Number(e.target.value) })}>
                                    {WEEKDAY_LABELS.map((label, day) => <option key={day} value={day}>{label}</option>)}
                                </select>
                            </div>
                            <div className="grid gap-1">
                                <Label htmlFor={`commit-start-${index}`} className="text-xs">Start</Label>
                                <Input id={`commit-start-${index}`} type="time" className="h-11" value={row.start_time}
                                    onChange={e => updateCommitment(index, { start_time: e.target.value })} />
                            </div>
                            <div className="grid gap-1">
                                <Label htmlFor={`commit-minutes-${index}`} className="text-xs">Minutes</Label>
                                <Input id={`commit-minutes-${index}`} type="number" min={15} max={300} step={15} className="h-11" value={row.duration_minutes}
                                    onChange={e => updateCommitment(index, { duration_minutes: Number(e.target.value) })} />
                            </div>
                        </div>
                        <Button type="button" variant="ghost" className="h-11 justify-start text-muted-foreground" aria-label="Remove commitment"
                            onClick={() => setCommitments(list => list.filter((_, i) => i !== index))}>
                            <Trash2 className="mr-2 h-4 w-4" /> Remove
                        </Button>
                    </div>
                ))}
                <Button type="button" variant="outline" className="h-11"
                    onClick={() => setCommitments(list => [...list, { activity_type_id: firstType, weekday: 2, start_time: '18:00', duration_minutes: 90, label: '' }])}>
                    Add commitment
                </Button>
            </div>

            <input type="hidden" name="weekly_targets" value={JSON.stringify(targets)} />
            <input type="hidden" name="commitments" value={JSON.stringify(commitments)} />

            {state?.error && <p className="text-sm font-medium text-red-500">{state.error}</p>}
            {state?.success && <p className="text-sm font-medium text-green-500">Saved</p>}

            <SubmitButton className="h-11 w-full" pendingText="Saving...">
                Save profile
            </SubmitButton>
        </form>
    )
}
```

- [ ] **Step 8: Run the form tests**

```bash
npx vitest run src/app/settings/training-profile-form.test.tsx
```
Expected: PASS (three tests). If the "Remove commitment" button's accessible name resolves to "Remove" instead, the `aria-label` wins in Testing Library; keep the `aria-label`.

- [ ] **Step 9: Add the Server Action**

Append to `src/app/settings/actions.ts`:

```ts
import { trainingProfileSchema } from '@/utils/planner/profile'
import type { TrainingProfileState } from './training-profile-form'

function jsonField(formData: FormData, name: string): unknown {
    try {
        return JSON.parse(String(formData.get(name) ?? '[]'))
    } catch {
        return null
    }
}

export async function saveTrainingProfile(
    prevState: TrainingProfileState,
    formData: FormData,
): Promise<TrainingProfileState> {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'You are not signed in.' }

    const parsed = trainingProfileSchema.safeParse({
        timezone: formData.get('timezone'),
        coach_notes: formData.get('coach_notes') ?? '',
        weekly_targets: jsonField(formData, 'weekly_targets'),
        commitments: jsonField(formData, 'commitments'),
    })
    if (!parsed.success) {
        return { error: parsed.error.issues[0]?.message ?? 'Check the profile fields.' }
    }

    // Every referenced activity type must be this user's own (the FK only checks existence).
    const referenced = [...new Set([
        ...parsed.data.weekly_targets.map(t => t.activity_type_id),
        ...parsed.data.commitments.map(c => c.activity_type_id),
    ])]
    if (referenced.length > 0) {
        const { data: owned, error } = await supabase
            .from('activity_types').select('id').eq('user_id', user.id).in('id', referenced)
        if (error) return { error: 'Could not verify your activity types. Please try again.' }
        const ownedIds = new Set((owned ?? []).map(t => t.id as string))
        if (!referenced.every(id => ownedIds.has(id))) return { error: 'Invalid activity selection.' }
    }

    const { error } = await supabase.from('planner_settings').upsert(
        { user_id: user.id, ...parsed.data },
        { onConflict: 'user_id' },
    )
    if (error) {
        console.error('Failed to save training profile:', error.code)
        return { error: 'Could not save your training profile. Please try again.' }
    }

    revalidatePath('/settings')
    return { success: true }
}
```

- [ ] **Step 10: Render the card on the Settings page for the full tier**

In `src/app/settings/page.tsx`, add the imports and reads, then the card after Notifications:

```tsx
import { getMyTier } from '@/utils/profile/get-tier'
import { parseTrainingProfile } from '@/utils/planner/profile'
import { TrainingProfileForm } from './training-profile-form'
import { saveTrainingProfile } from './actions'
```

Inside the component, after `const profile = await getMyProfile()`:

```tsx
    const tier = await getMyTier()

    const { data: activityTypes } = tier === 'full'
        ? await supabase.from('activity_types').select('id, name').eq('user_id', user.id).order('name')
        : { data: [] }

    const { data: settingsRow } = tier === 'full'
        ? await supabase.from('planner_settings')
            .select('timezone, coach_notes, weekly_targets, commitments')
            .eq('user_id', user.id).maybeSingle()
        : { data: null }
    const { profile: trainingProfile } = parseTrainingProfile(settingsRow)
```

And in the JSX, after the Notifications card:

```tsx
            {tier === 'full' && (
                <Card className="mt-6">
                    <CardHeader>
                        <CardTitle>Training profile</CardTitle>
                        <CardDescription>What the Morning Coach plans toward.</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <TrainingProfileForm
                            activityTypes={activityTypes ?? []}
                            initial={trainingProfile}
                            onSubmitAction={saveTrainingProfile}
                        />
                    </CardContent>
                </Card>
            )}
```

- [ ] **Step 11: Look at it on a phone viewport**

```bash
npm run dev:local
```
Sign in as `ada@arena.test` / `password123!`, open `/settings` at 360 px wide: the card renders under Notifications, rows do not overflow, every button is 44 px tall, add a target and a Tuesday tennis commitment, Save, reload, they persist. Sign in as `linus@arena.test`: no card.

- [ ] **Step 12: Lint, test, commit**

```bash
npm run lint && npx vitest run src/app/settings src/utils/planner/profile.test.ts
git add src/utils/planner/profile.ts src/utils/planner/profile.test.ts src/app/settings/training-profile-form.tsx src/app/settings/training-profile-form.test.tsx src/app/settings/actions.ts src/app/settings/page.tsx
printf 'feat(settings): training profile card - timezone, coach notes, targets, commitments\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---

### Task 10: Settings — the Garmin card and Disconnect

**Files:**
- Create: `src/app/settings/garmin-card.tsx`
- Create: `src/app/settings/garmin-card.test.tsx`
- Modify: `src/app/settings/actions.ts`
- Modify: `src/app/settings/page.tsx`

**Interfaces:**
- Consumes: `SupabaseTokenStore.delete` (Task 5).
- Produces: `disconnectGarmin(): Promise<{ success: true } | { error: string }>`; `GarminConnection = { status: 'not_connected' | 'connected' | 'invalid'; connectedAt: string | null; lastSyncedAt: string | null; lastError: string | null }`.

- [ ] **Step 1: Write the failing card test**

`src/app/settings/garmin-card.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GarminCard } from './garmin-card'

describe('GarminCard', () => {
    it('explains the login script when not connected, without a Disconnect button', () => {
        render(<GarminCard connection={{ status: 'not_connected', connectedAt: null, lastSyncedAt: null, lastError: null }} onDisconnectAction={vi.fn()} />)
        expect(screen.getByText(/not connected/i)).toBeInTheDocument()
        expect(screen.getByText(/garmin-login\.py/)).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument()
    })

    it('shows the sync stamps and the last error when connected', () => {
        render(<GarminCard connection={{
            status: 'connected', connectedAt: '2026-09-29T06:00:00Z', lastSyncedAt: '2026-09-30T05:31:00Z', lastError: 'hrv 2026-09-30: 500',
        }} onDisconnectAction={vi.fn()} />)
        expect(screen.getByText('Garmin connected')).toBeInTheDocument()
        expect(screen.getByText('Last sync')).toBeInTheDocument()
        expect(screen.getByText('hrv 2026-09-30: 500')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Disconnect' }).className).toMatch(/h-11/)
    })

    it('says the connection expired and calls the action on Disconnect', async () => {
        const onDisconnectAction = vi.fn().mockResolvedValue({ success: true })
        render(<GarminCard connection={{ status: 'invalid', connectedAt: '2026-09-29T06:00:00Z', lastSyncedAt: null, lastError: null }} onDisconnectAction={onDisconnectAction} />)
        expect(screen.getByText(/expired/i)).toBeInTheDocument()
        await userEvent.setup().click(screen.getByRole('button', { name: 'Disconnect' }))
        expect(onDisconnectAction).toHaveBeenCalledTimes(1)
    })
})
```

- [ ] **Step 2: Run it to see it fail**

```bash
npx vitest run src/app/settings/garmin-card.test.tsx
```
Expected: FAIL, `Cannot find module './garmin-card'`.

- [ ] **Step 3: Implement the card**

`src/app/settings/garmin-card.tsx`:

```tsx
'use client'

import { useState, useTransition } from 'react'
import { Watch } from 'lucide-react'
import { Button } from '@/components/ui/button'

export type GarminConnection = {
    status: 'not_connected' | 'connected' | 'invalid'
    connectedAt: string | null
    lastSyncedAt: string | null
    lastError: string | null
}

interface GarminCardProps {
    connection: GarminConnection
    onDisconnectAction: () => Promise<{ success: true } | { error: string }>
}

function stamp(iso: string | null): string {
    if (!iso) return 'never'
    return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
}

const SCRIPT_HINT = 'On your own computer, from the repository: python scripts/garmin-login.py'

export function GarminCard({ connection, onDisconnectAction }: GarminCardProps) {
    const [isPending, startTransition] = useTransition()
    const [error, setError] = useState<string | null>(null)

    function handleDisconnect() {
        setError(null)
        startTransition(async () => {
            const result = await onDisconnectAction()
            if ('error' in result) setError(result.error)
        })
    }

    if (connection.status === 'not_connected') {
        return (
            <div className="space-y-2">
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Watch className="h-4 w-4 shrink-0" /> Garmin is not connected.
                </p>
                <p className="text-sm">{SCRIPT_HINT}</p>
            </div>
        )
    }

    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm font-medium">
                    <Watch className="h-4 w-4 shrink-0 text-primary" />
                    {connection.status === 'connected' ? 'Garmin connected' : 'Garmin connection expired'}
                </p>
                <Button type="button" variant="ghost" className="h-11 text-muted-foreground" onClick={handleDisconnect} disabled={isPending}>
                    Disconnect
                </Button>
            </div>
            {connection.status === 'invalid' && <p className="text-sm">{SCRIPT_HINT}</p>}
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Connected</dt>
                <dd>{stamp(connection.connectedAt)}</dd>
                <dt className="text-muted-foreground">Last sync</dt>
                <dd>{stamp(connection.lastSyncedAt)}</dd>
                {connection.lastError && (
                    <>
                        <dt className="text-muted-foreground">Last error</dt>
                        <dd className="break-words">{connection.lastError}</dd>
                    </>
                )}
            </dl>
            {error && <p className="text-sm font-medium text-destructive">{error}</p>}
        </div>
    )
}
```

- [ ] **Step 4: Run the card tests**

```bash
npx vitest run src/app/settings/garmin-card.test.tsx
```
Expected: PASS (three tests).

- [ ] **Step 5: Add the disconnect action**

Append to `src/app/settings/actions.ts`:

```ts
import { SupabaseTokenStore } from '@/utils/garmin/token-store'

export async function disconnectGarmin(): Promise<{ success: true } | { error: string }> {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'You are not signed in.' }

    try {
        await new SupabaseTokenStore(supabase, user.id).delete()
    } catch (err) {
        console.error('Failed to disconnect Garmin:', err instanceof Error ? err.message : 'unknown error')
        return { error: 'Could not disconnect Garmin. Please try again.' }
    }

    revalidatePath('/settings')
    return { success: true }
}
```

- [ ] **Step 6: Render the card on the Settings page**

In `page.tsx`, alongside the Task 9 reads (full tier only):

```tsx
import { GarminCard, type GarminConnection } from './garmin-card'
import { disconnectGarmin } from './actions'
```

```tsx
    const { data: garminRow } = tier === 'full'
        ? await supabase.from('garmin_credentials')
            .select('status, connected_at, last_synced_at, last_error')
            .eq('user_id', user.id).maybeSingle()
        : { data: null }
    const garmin: GarminConnection = garminRow
        ? {
            status: garminRow.status === 'connected' ? 'connected' : 'invalid',
            connectedAt: garminRow.connected_at,
            lastSyncedAt: garminRow.last_synced_at,
            lastError: garminRow.last_error,
        }
        : { status: 'not_connected', connectedAt: null, lastSyncedAt: null, lastError: null }
```

And the card, after Training profile:

```tsx
            {tier === 'full' && (
                <Card className="mt-6">
                    <CardHeader>
                        <CardTitle>Garmin</CardTitle>
                        <CardDescription>Where the Morning Coach reads your readiness.</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <GarminCard connection={garmin} onDisconnectAction={disconnectGarmin} />
                    </CardContent>
                </Card>
            )}
```

- [ ] **Step 7: Look at it, then lint, test, commit**

`npm run dev:local`, `/settings` as Ada at 360 px: "Garmin is not connected" with the script hint, no overflow. Then:

```bash
npm run lint && npx vitest run src/app/settings
git add src/app/settings/garmin-card.tsx src/app/settings/garmin-card.test.tsx src/app/settings/actions.ts src/app/settings/page.tsx
printf 'feat(settings): Garmin card with connection status and Disconnect\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---
### Task 11: The run route (sync-only in this wave) and the GitHub Actions clock

**Files:**
- Create: `src/utils/planner/settings.ts`
- Create: `src/app/api/planner/run/route.ts`
- Create: `src/app/api/planner/run/route.test.ts`
- Create: `.github/workflows/morning-planner.yml`

**Interfaces:**
- Consumes: `authenticateBearer`, `requireFullTier` (Task 4); `syncGarmin` (Task 8).
- Produces:
  - `getPlannerTimezone(supabase: SupabaseClient, userId: string): Promise<string>` — the profile's IANA zone, `'UTC'` when unset.
  - `POST /api/planner/run`, body `{ trigger?: 'schedule' | 'manual' }` → `200 { status: 'synced', daysUpserted, activitiesUpserted, warnings }`, `200 { status: 'garmin_disconnected', reason }`, `502 { status: 'sync_error' }`, `401`, `403`, `400`. Wave 2 replaces the body of this route with `runMorningPlanner` and keeps the contract's envelope.

- [ ] **Step 1: Write `settings.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'

/** The profile's timezone; 'UTC' for a user who never saved one. A cron call has no browser cookie to ask. */
export async function getPlannerTimezone(supabase: SupabaseClient, userId: string): Promise<string> {
    const { data, error } = await supabase
        .from('planner_settings')
        .select('timezone')
        .eq('user_id', userId)
        .maybeSingle()
    if (error) {
        console.error('Failed to load planner timezone:', error.code)
        return 'UTC'
    }
    return typeof data?.timezone === 'string' && data.timezone.length > 0 ? data.timezone : 'UTC'
}
```

- [ ] **Step 2: Write the failing route test**

`src/app/api/planner/run/route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const authenticateBearer = vi.fn()
const requireFullTier = vi.fn()
const syncGarmin = vi.fn()
const getPlannerTimezone = vi.fn()

vi.mock('@/utils/supabase/bearer', () => ({
    authenticateBearer: (...args: unknown[]) => authenticateBearer(...args),
    requireFullTier: (...args: unknown[]) => requireFullTier(...args),
}))
vi.mock('@/utils/garmin/sync', () => ({ syncGarmin: (...args: unknown[]) => syncGarmin(...args) }))
vi.mock('@/utils/planner/settings', () => ({ getPlannerTimezone: (...args: unknown[]) => getPlannerTimezone(...args) }))

import { POST } from './route'

function post(body: unknown = { trigger: 'schedule' }) {
    return POST(new Request('http://x/api/planner/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
        body: JSON.stringify(body),
    }))
}

beforeEach(() => {
    vi.clearAllMocks()
    authenticateBearer.mockResolvedValue({ supabase: {}, user: { id: 'user-1' } })
    requireFullTier.mockResolvedValue(true)
    getPlannerTimezone.mockResolvedValue('Europe/Helsinki')
    syncGarmin.mockResolvedValue({ status: 'synced', daysUpserted: 2, activitiesUpserted: 3, warnings: [] })
})

describe('POST /api/planner/run', () => {
    it('returns the authenticator\'s 401 untouched', async () => {
        authenticateBearer.mockResolvedValue(NextResponse.json({ error: 'Not signed in' }, { status: 401 }))
        expect((await post()).status).toBe(401)
        expect(syncGarmin).not.toHaveBeenCalled()
    })

    it('answers 403 for a competitor', async () => {
        requireFullTier.mockResolvedValue(false)
        expect((await post()).status).toBe(403)
    })

    it('answers 400 for an unknown trigger', async () => {
        expect((await post({ trigger: 'cron' })).status).toBe(400)
    })

    it('syncs with today in the profile timezone and reports the counts', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-09-29T22:30:00Z')) // already 30 Sept in Helsinki
        const res = await post()
        vi.useRealTimers()
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ status: 'synced', daysUpserted: 2, activitiesUpserted: 3, warnings: [] })
        expect(syncGarmin).toHaveBeenCalledWith({}, 'user-1', expect.objectContaining({ today: '2026-09-30' }))
    })

    it('reports a disconnected Garmin as 200 so the clock does not alarm every slot', async () => {
        syncGarmin.mockResolvedValue({ status: 'disconnected', reason: 'rejected' })
        const res = await post()
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ status: 'garmin_disconnected', reason: 'rejected' })
    })

    it('reports a sync error as 502 so the workflow step fails loudly', async () => {
        syncGarmin.mockResolvedValue({ status: 'error', message: 'garmin_daily_metrics upsert: 42501' })
        const res = await post()
        expect(res.status).toBe(502)
        expect(await res.json()).toEqual({ status: 'sync_error' })
    })

    it('defaults the trigger to schedule when the body is empty', async () => {
        const res = await POST(new Request('http://x/api/planner/run', { method: 'POST', headers: { authorization: 'Bearer t' } }))
        expect(res.status).toBe(200)
    })
})
```

- [ ] **Step 3: Run it to see it fail**

```bash
npx vitest run src/app/api/planner/run/route.test.ts
```
Expected: FAIL, `Cannot find module './route'`.

- [ ] **Step 4: Implement the route**

```ts
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { formatInTimeZone } from 'date-fns-tz'
import { authenticateBearer, requireFullTier } from '@/utils/supabase/bearer'
import { syncGarmin } from '@/utils/garmin/sync'
import { getPlannerTimezone } from '@/utils/planner/settings'

/**
 * The Morning Coach's entry point (spec §3.2). Called by the GitHub Actions
 * clock every 30 minutes with the owner's own access token, and by the
 * Plan page's Re-plan action in Wave 2.
 *
 * Wave 1: this route only syncs Garmin. Wave 2 replaces the body with
 * runMorningPlanner() — gates, brief, Claude, diff, calendar, push — and
 * keeps this envelope: 200 with a status for every outcome the clock should
 * simply record, 502 for the ones a person should hear about.
 *
 * Excluded from the middleware matcher (no cookie), authenticated by the
 * bearer token, full-tier only. Nothing here is logged that contains a token
 * or a payload.
 */

export const runtime = 'nodejs'
export const maxDuration = 120

const bodySchema = z.object({
    trigger: z.enum(['schedule', 'manual']).default('schedule'),
})

async function parseBody(request: Request): Promise<unknown> {
    try {
        const text = await request.text()
        return text.length === 0 ? {} : JSON.parse(text)
    } catch {
        return null
    }
}

export async function POST(request: Request) {
    const auth = await authenticateBearer(request)
    if (auth instanceof NextResponse) return auth
    const { supabase, user } = auth

    if (!(await requireFullTier(supabase, user.id))) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const parsed = bodySchema.safeParse(await parseBody(request))
    if (!parsed.success) {
        return NextResponse.json({ error: 'trigger must be "schedule" or "manual"' }, { status: 400 })
    }

    const timezone = await getPlannerTimezone(supabase, user.id)
    const today = formatInTimeZone(new Date(), timezone, 'yyyy-MM-dd')

    const result = await syncGarmin(supabase, user.id, { today })

    if (result.status === 'synced') {
        return NextResponse.json({
            status: 'synced',
            daysUpserted: result.daysUpserted,
            activitiesUpserted: result.activitiesUpserted,
            warnings: result.warnings,
        })
    }
    if (result.status === 'disconnected') {
        return NextResponse.json({ status: 'garmin_disconnected', reason: result.reason })
    }

    console.error('Garmin sync failed:', result.message)
    return NextResponse.json({ status: 'sync_error' }, { status: 502 })
}
```

- [ ] **Step 5: Run the tests**

```bash
npx vitest run src/app/api/planner/run/route.test.ts
```
Expected: PASS (seven tests).

- [ ] **Step 6: Write the workflow**

`.github/workflows/morning-planner.yml`:

```yaml
name: Morning planner

# The Morning Coach's clock (spec §3.1). Every 30 minutes from 05:00 to 10:30
# UTC, which covers 08:00–12:30 Europe/Helsinki in both daylight-saving
# states; the route's local-time gate (Wave 2) discards the slots outside.
# This job holds no logic: it signs in as the owner and calls one route.
#
# Secrets: PLANNER_EMAIL, PLANNER_PASSWORD (the owner's app login).
# Variables: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, APP_URL (none is secret;
# the publishable key already ships to every browser).

on:
  schedule:
    - cron: '*/30 5-10 * * *'
  workflow_dispatch:

concurrency:
  group: morning-planner
  cancel-in-progress: false

jobs:
  run:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - name: Sign in as the owner and call the planner route
        env:
          SUPABASE_URL: ${{ vars.SUPABASE_URL }}
          SUPABASE_PUBLISHABLE_KEY: ${{ vars.SUPABASE_PUBLISHABLE_KEY }}
          APP_URL: ${{ vars.APP_URL }}
          PLANNER_EMAIL: ${{ secrets.PLANNER_EMAIL }}
          PLANNER_PASSWORD: ${{ secrets.PLANNER_PASSWORD }}
        run: |
          set -euo pipefail
          for name in SUPABASE_URL SUPABASE_PUBLISHABLE_KEY APP_URL PLANNER_EMAIL PLANNER_PASSWORD; do
            if [ -z "${!name:-}" ]; then echo "::error::$name is not set"; exit 1; fi
          done

          body=$(jq -cn --arg e "$PLANNER_EMAIL" --arg p "$PLANNER_PASSWORD" '{email:$e,password:$p}')
          token=$(curl -sS --fail -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" \
            -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
            -H "Content-Type: application/json" \
            --data "$body" | jq -r '.access_token // empty')
          if [ -z "$token" ]; then echo "::error::sign-in returned no access token"; exit 1; fi
          echo "::add-mask::$token"

          # --fail turns the route's 502 (sync_error) into a failed step, so
          # GitHub's failure email is the alert. 200s are recorded and forgotten.
          curl -sS --fail -X POST "$APP_URL/api/planner/run" \
            -H "Authorization: Bearer $token" \
            -H "Content-Type: application/json" \
            --data '{"trigger":"schedule"}'
          echo
```

- [ ] **Step 7: Lint, then commit**

```bash
npm run lint
git add src/utils/planner/settings.ts src/app/api/planner/run/route.ts src/app/api/planner/run/route.test.ts .github/workflows/morning-planner.yml
printf 'feat(planner): bearer-authenticated run route (sync-only) and the GitHub Actions clock\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---

### Task 12: Seed data and documentation

**Files:**
- Modify: `supabase/seed.sql` (append)
- Modify: `AGENTS.md` (routes table, environment table, multi-user rule 7, project structure)
- Modify: `README.md` (Features; a new "5. Garmin connection" section)

- [ ] **Step 1: Seed Ada's profile and a week of readiness**

Append to `supabase/seed.sql`, after the sessions section (dates relative to `CURRENT_DATE`, like everything else in the file, so the fixture never rots):

```sql
-- ---------------------------------------------------------------------------
-- Planner 2.0: Ada's training profile and seven days of Garmin readiness, so
-- /settings shows a filled-in card locally and Wave 2's brief has something
-- to read. No garmin_credentials row: tokens are encrypted with a per-deploy
-- key and cannot be seeded meaningfully, and "not connected" is a real state
-- the card must render anyway.
-- ---------------------------------------------------------------------------

INSERT INTO public.planner_settings (user_id, timezone, coach_notes, weekly_targets, commitments)
VALUES (
    '11111111-1111-4111-8111-111111111111',
    'Europe/Helsinki',
    'Three runs a week: one short easy, one interval, one long easy. At least one gym. One tennis besides Tuesday practice.',
    '[{"activity_type_id":"a0000000-0000-4000-8000-000000000001","per_week":3},
      {"activity_type_id":"a0000000-0000-4000-8000-000000000002","per_week":1},
      {"activity_type_id":"a0000000-0000-4000-8000-000000000003","per_week":1}]'::jsonb,
    '[{"activity_type_id":"a0000000-0000-4000-8000-000000000003","weekday":2,"start_time":"18:00","duration_minutes":90,"label":"Tennis practice"}]'::jsonb
)
ON CONFLICT (user_id) DO UPDATE SET
    timezone = EXCLUDED.timezone,
    coach_notes = EXCLUDED.coach_notes,
    weekly_targets = EXCLUDED.weekly_targets,
    commitments = EXCLUDED.commitments;

INSERT INTO public.garmin_daily_metrics
    (user_id, date, resting_hr, hrv_last_night, hrv_weekly_avg, hrv_status, sleep_score, sleep_minutes,
     sleep_start, sleep_end, body_battery_wake, body_battery_low, body_battery_high, stress_avg, steps,
     vo2max, training_status, acute_load, load_ratio, training_readiness)
SELECT
    '11111111-1111-4111-8111-111111111111',
    CURRENT_DATE - offset_days,
    45 + (offset_days % 3),
    50 + (offset_days * 2 % 9),
    52,
    CASE WHEN offset_days = 0 THEN 'LOW' ELSE 'BALANCED' END,
    70 + (offset_days * 5 % 25),
    400 + (offset_days * 17 % 90),
    ((CURRENT_DATE - offset_days - 1)::timestamp + time '22:30') AT TIME ZONE 'Europe/Helsinki',
    ((CURRENT_DATE - offset_days)::timestamp + time '06:15') AT TIME ZONE 'Europe/Helsinki',
    60 + (offset_days * 7 % 35),
    15 + (offset_days * 3 % 20),
    85 + (offset_days % 10),
    25 + (offset_days * 4 % 20),
    6000 + (offset_days * 1234 % 7000),
    51.2,
    CASE WHEN offset_days < 3 THEN 'PRODUCTIVE_1' ELSE 'MAINTAINING_1' END,
    280 + (offset_days * 11 % 80),
    0.85 + (offset_days % 4) * 0.05,
    55 + (offset_days * 6 % 35)
FROM generate_series(0, 6) AS offset_days
ON CONFLICT (user_id, date) DO NOTHING;
```

Replay and look:

```bash
npx supabase db reset
docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT date, sleep_score, hrv_status FROM public.garmin_daily_metrics ORDER BY date;"
```
Expected: seven rows ending today. Then `npm run dev:local`, `/settings` as Ada: the Training profile card shows Europe/Helsinki, three targets and the Tuesday commitment.

- [ ] **Step 2: AGENTS.md**

Four edits, each a few lines:

1. **Routes table** — add after the `/signup` row:
   ```
   | `/api/garmin/tokens` | `POST`, bearer token, full tier: the local login script hands over Garmin DI tokens (Planner 2.0) |
   | `/api/planner/run` | `POST`, bearer token, full tier: the Morning Coach's entry point, called by the GitHub Actions clock (Planner 2.0) |
   ```
2. **Environment table** — in the `TOKEN_ENCRYPTION_KEY` row, change "Rotating it invalidates all stored Google Calendar connections — affected users must reconnect." to "Rotating it invalidates all stored Google Calendar connections **and the Garmin connection** — affected users must reconnect, and the owner re-runs `scripts/garmin-login.py`."
3. **Multi-user rule 7** — append a sentence after "this one is not a precedent.": "Planner 2.0's scheduler-called routes (`/api/garmin/tokens`, `/api/planner/run`) are **not** a second exception: they carry the owner's own access token and run under RLS as that user — see `src/utils/supabase/bearer.ts`."
4. **Project structure** — add under `src/`: `├── utils/garmin/  # Garmin Connect sync: token store, client helpers, mappers` and at the top level `scripts/garmin-login.py  # one-time local Garmin login (owner's machine only)` and `.github/workflows/  # morning-planner.yml, the Morning Coach's clock`.

- [ ] **Step 3: README**

Add to **Features**:

```markdown
- **Morning Coach (owner):** Garmin readiness and activities sync into the app every morning; the training profile in Settings tells the coach what to plan toward. (Planning itself arrives in Wave 2.)
```

Add a section after "### 4. Vercel Deployment":

````markdown
### 5. Garmin connection (owner only)

Garmin has no personal API and blocks logins from cloud IP ranges, so the connection is made once from your own computer and the app keeps it alive from then on.

1. Deploy the app (the route that stores the tokens must exist) and set `TOKEN_ENCRYPTION_KEY` in Vercel if it is not set already.
2. On your computer, with Python 3.12 or newer:
   ```bash
   pip install --upgrade garminconnect curl_cffi
   APP_URL=https://<your-deployment> python scripts/garmin-login.py
   ```
   It asks for your Garmin login and MFA code, then for your app login, and stores the tokens encrypted. The local token file is deleted afterwards.
3. In the GitHub repository, add **secrets** `PLANNER_EMAIL` and `PLANNER_PASSWORD` (your app login) and **variables** `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `APP_URL`. The workflow in `.github/workflows/morning-planner.yml` then syncs Garmin every 30 minutes between 08:00 and 12:00 Helsinki time. Trigger it by hand from the Actions tab to test.
4. Settings → Garmin shows the connection, the last sync and the last error. If it says the connection expired, run step 2 again.
````

- [ ] **Step 4: Line endings, lint, commit**

```bash
for f in supabase/seed.sql AGENTS.md README.md; do perl -pi -e 's/\r$//' "$f"; done
npm run lint
git add supabase/seed.sql AGENTS.md README.md
printf 'docs(planner): seed Ada'"'"'s profile and readiness; document the Garmin connection and the clock\n' > "$TMPDIR/msg.txt"
git commit -F "$TMPDIR/msg.txt"
```

---

### Task 13: Verification, review, hand-over

**Files:** none new. This task proves the branch and prepares the owner's steps; it never deploys.

- [ ] **Step 1: The full gate**

```bash
npm run lint
npm run build
npm run test
npx supabase db reset
```
Expected: lint 0 errors; build succeeds; all suites pass (the stack-backed ones ran, not skipped — check the summary shows no skipped file among `ownership-rls`, `bearer`, `token-store`, `sync`); reset replays every migration.

- [ ] **Step 2: Browser check on the phone viewport**

`npm run dev:local`, 360 px wide, as Ada: `/settings` shows Identity, Notifications, Training profile (filled from the seed), Garmin (not connected). Edit coach notes, save, reload. As Linus: neither new card.

- [ ] **Step 3: The login script against the local stack, end to end**

With `npm run dev:local` running and Ada's session available: run the script with `SUPABASE_URL=http://127.0.0.1:55321`, `SUPABASE_PUBLISHABLE_KEY=<the local anon key from package.json's dev:local script>`, `APP_URL=http://localhost:3000`, using the owner's real Garmin login (this is the one place a real Garmin credential is used before production; the local database is disposable). Expected: "Done."; `/settings` now shows "Garmin connected". Then call the route with Ada's token and confirm two `garmin_daily_metrics` rows for today and yesterday:

```bash
token=$(curl -sS -X POST 'http://127.0.0.1:55321/auth/v1/token?grant_type=password' -H 'apikey: <local anon key>' -H 'Content-Type: application/json' --data '{"email":"ada@arena.test","password":"password123!"}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).access_token))')
curl -sS -X POST http://localhost:3000/api/planner/run -H "Authorization: Bearer $token" -H 'Content-Type: application/json' --data '{"trigger":"manual"}'
```
Expected: `{"status":"synced","daysUpserted":2,...}`. Then `npx supabase db reset` to discard the local copy of the tokens.

- [ ] **Step 4: roborev**

```bash
node .claude/hooks/roborev-open-findings.mjs
```
Expected: nothing open and failing for this repository. If there is, stop and report; the owner runs `/roborev-fix`.

- [ ] **Step 5: Rebase and PR**

If Wave 8 has merged: `git rebase main` (documents and new files only; conflicts are unlikely and small). Open the PR against `main` with the spec and this plan linked, and the Definition of Done from AGENTS.md checked off. End the description with the attribution line the session's system reminder requires.

- [ ] **Step 6: Owner — production, in this order, each step its own decision**

1. **Migrations.** Follow AGENTS.md "Migrations: deploying to production" exactly: local replay (done in step 1), show the six migration files, show the read-only `migration list --linked` and `db push --dry-run` output, and wait for an explicit yes before the deploy command runs with its approval marker. Afterwards confirm local and remote match.
2. **Vercel.** Confirm `TOKEN_ENCRYPTION_KEY` is set; redeploy `main`.
3. **Garmin.** Run `scripts/garmin-login.py` against production (README §5 step 2). Settings → Garmin shows "connected".
4. **GitHub.** Add the two secrets and three variables (README §5 step 3). Run the workflow once from the Actions tab; the step's output ends with `{"status":"synced",...}`.
5. **Next morning.** Settings → Garmin shows a "Last sync" after 08:00 Helsinki, and the credential row's `last_error` is null. That is Wave 1 done, and the input Wave 2's plan is written against.

---

## Self-review notes (already applied)

- Spec coverage: §3.1 clock → Task 11; §3.2 route → Task 11 (envelope) with Wave 2 owning the gates; §4 Garmin → Tasks 1, 5, 6, 7, 8; §5 data model → Task 2 (all six migrations, including the Wave 2 tables so the schema deploys once); §9.1 Settings → Tasks 9 and 10; §10 security → Tasks 4, 6, 10; §11 tests → every task; §12 → this plan is steps 1 and 2. §9.2 (Plan page), §6, §7, §8 are Wave 2 by the spec's own build order.
- One deliberate deviation from the spec: §4.3 lists a body-battery **range** endpoint. Its three values are already in the user summary payload, so Task 8 does not call it. The spec's column contract is unchanged.
- Type consistency: `SyncResult` (Task 8) is what Task 11 switches on; `DiTokens` (Task 5) is what Task 6's route parses and the store's `connect` takes; `TrainingProfile` (Task 9) is what the form takes and the page passes; `GarminConnection` (Task 10) is built in the page from the Task 2 columns.

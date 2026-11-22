# Sports Tracker

A mobile-first sports tracking web application built with Next.js (App Router), Tailwind CSS, Shadcn UI, and Supabase.

## Features
- **User Authentication:** Email/password signup and login via Supabase Auth.
- **Activity Logging:** Log your workouts with duration, optional distance, Aerobic/Anaerobic Training Effect (TE), and Load.
- **History Tracking:** View your past sessions grouped by ISO week with expandable/collapsible headers (state persisted in your browser!).
- **Analytics Dashboard:** Review weekly and monthly totals, activity breakdown charts, and a rolling 7/28-day load line chart.
- **Mobile-first UI:** Sleek, bottom-navigation design tailored for mobile browsers.
- **Morning Coach (owner):** every morning after the watch syncs, rewrites the next seven days of the plan from Garmin readiness with Claude, places the running plan's runs on days (softening one to an easy run on a poor-readiness morning), keeps Google Calendar in step, and sends a push with the day's focus. **Re-plan now** on `/plan` runs it on demand.
- **Running plan (owner):** a 5K, 10K or half-marathon plan built from a goal time, a race day and current fitness, or a maintenance plan between races. The Running tab on `/plan` shows the goal check, this week's runs and a weekly-distance chart. Treadmill runs from December to February, outdoor runs the rest of the year. The Morning Coach schedules each run; the Running tab shows the day it is on. Each morning a review reads the runs that synced: their laps, heart rate and pace against the athlete's own recent sessions. It then eases a run, holds progression, makes next week a cutback or adjusts fitness, within limits code enforces. The Running tab shows the latest review, with **Review my run**. With **Send runs to my watch** on, the next seven days of runs go to Garmin Connect as structured workouts. Each step has its HR or pace target. The plan keeps them up to date each morning and removes them two weeks after their day.

## Requirements
- Node.js 18+
- [Supabase](https://supabase.com/) project
- [Vercel](https://vercel.com/) account (optional, for deployment)

## Setup Instructions

### 1. Database Setup (Supabase)

Migrations are applied with the **Supabase CLI**, which ships as a devDependency. Docker must be running.

```bash
npx supabase link --project-ref <your-project-ref>   # once, per machine
npx supabase db push                                 # apply pending migrations
```

`supabase/migrations/` builds the full schema: `activity_types`, `sessions`, `profiles`, goals, weight logs, gym and home workouts, and the weekly planner — each with Row-Level Security so users can only reach their own rows.

To develop against a local database instead of the hosted project:

```bash
npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime
npx supabase db reset    # replays every migration from scratch, locally
```

> Migrations were historically applied by pasting SQL into the dashboard's SQL Editor. That is no longer the workflow — the remote migration history was reconciled with the CLI on 2026-08-19. If you are working with an AI agent, note that deploying to production is gated behind explicit human approval; see the Supabase Rules in `AGENTS.md`.

### 2. Local Environment Variables
Create a `.env.local` file in the root of your project:
```bash
NEXT_PUBLIC_SUPABASE_URL=your-project-url
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
```
You can find these keys in **Project Settings > API** inside Supabase.

### 3. Running Locally
```bash
npm install
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser. Upon your first login, standard activity types (Run, Cycling, Swim, etc.) will be automatically generated for your account.

### 4. Vercel Deployment
1. Push this repository to GitHub.
2. Go to Vercel and create a **New Project**.
3. Import your GitHub repository.
4. Under **Environment Variables**, add:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
5. Click **Deploy**. Vercel will automatically detect Next.js and build it.
6. Make sure to update your Supabase Auth settings to include your new Vercel production URL in the **Site URL** and **Redirect URLs** settings (so authentication redirects back to your live app).

### 5. Garmin connection (owner only)

Garmin has no personal API and blocks logins from cloud IP ranges, so the connection is made once from your own computer and the app keeps it alive from then on.

1. Deploy the app (the route that stores the tokens must exist) and set `TOKEN_ENCRYPTION_KEY` in Vercel if it is not set already.
2. On your computer, with Python 3.12 or newer:
   ```bash
   pip install --upgrade garminconnect curl_cffi
   APP_URL=https://<your-deployment> python scripts/garmin-login.py
   ```
   It asks for your Garmin login and MFA code, then for your app login, and stores the tokens encrypted. The local token file is deleted afterwards.
3. Set `ANTHROPIC_API_KEY` in Vercel (Production, server-only) and redeploy.
4. In the GitHub repository, add **secrets** `PLANNER_EMAIL` and `PLANNER_PASSWORD` (your app login) and **variables** `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `APP_URL`. The workflow in `.github/workflows/morning-planner.yml` then runs every 30 minutes from 05:07 to 10:37 UTC, which is 07:07–12:37 Europe/Helsinki in winter and 08:07–13:37 in summer (the 08:00–12:00 window in both daylight-saving states, bar its first seven minutes in summer, which do not matter because the plan waits for the watch to sync after waking). The route's local-time gate discards slots outside your 08:00–12:30 morning, and the rest run the Morning Coach, which plans once, on the first slot that sees last night's sleep, and answers `already_planned` afterwards. Trigger it by hand from the Actions tab to test. Scheduled workflows fire only from the default branch, so the clock starts after this branch is merged.
5. GitHub's schedule drops runs, so an external timer is the dependable clock (spec §3.1). Create a fine-grained personal access token (GitHub → Settings → Developer settings → Fine-grained tokens) with **Repository access: only this repository** and **Permissions → Actions: Read and write**, nothing else. Then create a job at [cron-job.org](https://cron-job.org):
   - URL: `https://api.github.com/repos/<owner>/<repo>/actions/workflows/morning-planner.yml/dispatches`, method `POST`
   - Headers: `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `Content-Type: application/json`
   - Body: `{"ref":"main"}`
   - Schedule (custom, time zone **UTC**): minutes `22,52`, hours `5-10`, every day
   - Notifications: on failure

   A successful call returns `204 No Content` and a `workflow_dispatch` run appears in the Actions tab. The token expires on the date you set; renew it and paste the new one into the job before then.
6. Settings → Garmin shows the connection, the last sync and the last error. If it says the connection expired, run step 2 again.

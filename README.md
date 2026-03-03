# Sports Tracker

A mobile-first sports tracking web application built with Next.js (App Router), Tailwind CSS, Shadcn UI, and Supabase.

## Features
- **User Authentication:** Email/password signup and login via Supabase Auth.
- **Activity Logging:** Log your workouts with duration, optional distance, Aerobic/Anaerobic Training Effect (TE), and Load.
- **History Tracking:** View your past sessions grouped by ISO week with expandable/collapsible headers (state persisted in your browser!).
- **Analytics Dashboard:** Review weekly and monthly totals, activity breakdown charts, and a rolling 7/28-day load line chart.
- **Mobile-first UI:** Sleek, bottom-navigation design tailored for mobile browsers.

## Requirements
- Node.js 18+
- [Supabase](https://supabase.com/) project
- [Vercel](https://vercel.com/) account (optional, for deployment)

## Setup Instructions

### 1. Database Setup (Supabase)
1. Create a new project in Supabase.
2. Go to the **SQL Editor** in your Supabase dashboard.
3. Copy the contents of `supabase/migrations/20260303000000_init.sql` and run it. This will:
   - Create `activity_types` and `sessions` tables.
   - Enforce constraints like `distance_km` step `0.01` and TE limits (0.0 to 5.0).
   - Enable Row-Level Security (RLS) so users can only access their own data.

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

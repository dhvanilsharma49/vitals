# Vitals: live health dashboard

A responsive dashboard for phone, iPad and desktop that shows readiness, sleep, strain, steps, activity, heart rate, HRV and insights. It updates in real time as new data arrives.

```
Fitbit / Pixel Watch / Android ─► Google Health API ─► sync job ─► Supabase ─(realtime)─► dashboard
                                              any other source ─► /ingest ─┘
```

- **Frontend:** plain HTML, CSS and JS with no build step. Host it on GitHub Pages.
- **Backend:** Supabase (free tier) for the Postgres database, realtime updates, email sign-in, and Edge Functions.
- **Privacy:** every table has row-level security, so only you can read your data after signing in. The public site shows a sign-in screen to everyone else.

## Navigating

- **Tabs:** Overview, Activity, Sleep, Heart, Recovery. On phones the tabs sit in a bar at the bottom.
- **Periods:** each tab has **D / W / M / Y**. Move back and forward with ‹ ›, by swiping left or right on a phone or iPad, or with the ← → keys. **Today** jumps back to now.
- **Drill down:** tap a bar or point. A day in Week or Month view opens that day; a month in Year view opens that month. Tiles and scores on the Overview open their tab for that day.
- **Links:** every view has its own address (for example `#/sleep/month/2026-11-01`), so the back button and bookmarks work.
- **History:** daily totals and sleep for up to 2 years; 5-minute heart rate and hourly steps for about 13 months.

## Run it locally (demo data)

```bash
cd ~/Projects/health-dashboard
python3 -m http.server 8787
# open http://localhost:8787
```

With `js/config.js` empty, the page uses **simulated** data that ticks up every few seconds, and shows a "Demo data" banner.

## Connect real data

1. **Create a Supabase project** at supabase.com (free).
2. **Create the tables:** in the SQL Editor, run `supabase/schema.sql`.
3. **Fill in `js/config.js`** with the Project URL and anon key from Project Settings → API.
4. **Sign in once:** open the dashboard and enter your email. Then find your user ID under Authentication → Users.
5. **Deploy the ingest function:**
   ```bash
   brew install supabase/tap/supabase
   supabase login
   supabase link --project-ref <your-ref>
   supabase secrets set INGEST_KEY=$(openssl rand -hex 32) OWNER_USER_ID=<your-user-id>
   supabase functions deploy ingest --no-verify-jwt
   ```
6. **Test it:**
   ```bash
   curl -X POST https://<ref>.supabase.co/functions/v1/ingest \
     -H "x-ingest-key: <INGEST_KEY>" -H "content-type: application/json" \
     -d '{"daily":[{"date":"2026-12-12","steps":5000,"resting_hr":58,"hrv":60}]}'
   ```
   The dashboard updates within a second.
7. **Google Health sync:** this is the next step (`supabase/functions/google-health-sync`). It signs in with Google OAuth, pulls steps, heart rate, HRV and sleep every few minutes, and posts them to the database.

## Scores (simple heuristics, not medical advice)

| Score | Inputs |
|---|---|
| **Readiness** (1–100) | HRV vs your 30-day baseline, resting HR vs baseline, last night's sleep score, yesterday's strain (weighted by how your own HRV responds to strain) |
| **Sleep** (0–100) | Duration vs your sleep goal (50), efficiency (20), deep + REM share (20), bedtime consistency (10) |
| **Strain** (0–21) | Whoop-style. Heart-rate load (Banister TRIMP) from minutes spent at each heart rate, relative to your resting and max HR, on a logarithmic 0–21 scale. Days the watch wasn't worn enough are estimated by a model trained on your own fully-worn days |

All the scoring is in `js/scores.js`, so it's easy to adjust.

### Personal models

Both refit from your full history every time the dashboard loads, so they sharpen as data builds up. The Recovery tab (Day view) shows what each has learned.

- **Max heart rate:** your Settings value, or else learned from your third-highest daily peak (limited to 175–215 bpm).
- **Strain estimate:** ridge regression from active calories, active minutes and steps to log heart-rate load. It is trained on days with 18+ hours of heart-rate data and used only for days with too little.
- **Recovery response:** ridge regression of next-morning HRV (vs baseline) on strain. It starts from a −1% per strain point estimate and moves to your own response as nights accumulate. Readiness uses it to weigh yesterday's strain.

### Publishing

Run `python3 tools/stamp.py` before each push. It tags every JS and CSS file in `index.html` with a version based on its content, so browsers (including home-screen apps) fetch changed files right away instead of serving a cached copy.

### Sharing

In **Settings → Share my data**, an account owner can add someone's email. That person signs in to Vitals with that email and picks the owner from the profile menu at the top. Access is read-only. Either side can end it, and it stops immediately.

Access is enforced by row-level security in the database, not just in the page:
- `private.can_view(owner)` allows your own rows, or rows whose owner shared with your **confirmed** email.
- Viewers can never write, can't see Google tokens, and can't create shares for someone else.
- `supabase/migrations/20261213000000_sharing.sql` and `…000100_private_helpers.sql` hold the rules.

Sign-in supports **Continue with Google** (Supabase Google provider, using the same OAuth client) and email/password. On iPhone, adding the site to the Home Screen keeps the session.

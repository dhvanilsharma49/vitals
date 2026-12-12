# Vitals: live health dashboard

A responsive dashboard for phone, iPad and desktop that shows readiness, sleep, drain, steps, activity, heart rate, HRV and insights. It updates in real time as new data arrives.

```
Fitbit / Pixel Watch / Android ─► Google Health API ─► sync job ─► Supabase ─(realtime)─► dashboard
                                              any other source ─► /ingest ─┘
```

- **Frontend:** plain HTML, CSS and JS with no build step. Host it on GitHub Pages.
- **Backend:** Supabase (free tier) for the Postgres database, realtime updates, email sign-in, and Edge Functions.
- **Privacy:** every table has row-level security, so only you can read your data after signing in. The public site shows a sign-in screen to everyone else.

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
| **Readiness** (1–100) | HRV vs your 30-day baseline, resting HR vs baseline, last night's sleep score, yesterday's drain |
| **Sleep** (0–100) | Duration (50), efficiency (20), deep + REM share (20), bedtime consistency (10) |
| **Drain** (0–100) | Active calories, active minutes and steps, on a saturating curve |

All the scoring is in `js/scores.js`, so it's easy to adjust.

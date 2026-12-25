# Vitals: live health dashboard

A responsive dashboard for phone, iPad and desktop that shows readiness, sleep, strain, steps, activity, heart rate, HRV and insights. It updates in real time as new data arrives.

```
Fitbit / Pixel Watch / Android ─► Google Health API ─► sync job ─► Supabase ─(realtime)─► dashboard
                                              any other source ─► /ingest ─┘
```

- **Frontend:** plain HTML, CSS and JS with no build step. Host it on GitHub Pages.
- **Backend:** Supabase (free tier) for the Postgres database, realtime updates, email sign-in, and Edge Functions.
- **Privacy:** every table has row-level security, so only you can read your data after signing in. The public site shows a sign-in screen to everyone else.

## Screenshots

Overview (demo data):

![Overview](docs/screenshots/overview.png)

| Activity | Sleep |
|---|---|
| ![Activity](docs/screenshots/activity.png) | ![Sleep](docs/screenshots/sleep.png) |

| Heart | Recovery |
|---|---|
| ![Heart](docs/screenshots/heart.png) | ![Recovery](docs/screenshots/recovery.png) |

Phone (390 px wide, demo data):

| Overview | Activity | Sleep |
|---|---|---|
| ![Overview on phone](docs/screenshots/phone-overview.png) | ![Activity on phone](docs/screenshots/phone-activity.png) | ![Sleep on phone](docs/screenshots/phone-sleep.png) |

| Heart | Recovery |
|---|---|
| ![Heart on phone](docs/screenshots/phone-heart.png) | ![Recovery on phone](docs/screenshots/phone-recovery.png) |

## Features

- **Look:** a two-tone headline on every tab, translucent cards over a dusk gradient (light theme too), and a floating tab bar.
- **Today:** one plain verdict; last night’s sleep, HRV and resting HR and yesterday’s steps against your previous 30 days (at least 14 days of data needed), with 14-day trends; what to do, from rules shown on the page; and how the readiness score was built. Missing or old data is labelled, not filled in. Rules are in `js/today.js`.
- **VO₂ max and blood oxygen:** on the Heart tab, with trends. Readings from an earlier day are labelled with their date. Only the owner can see them.
- **Training:** your logged workouts: this week against the same weekdays of the last 4 weeks, last workout, weekly minutes, month calendar and split by activity. Identical duplicate entries are counted once. Only the owner can see it.
- **Overview:** readiness, sleep and strain scores with plain-language summaries, key metric tiles (steps, active calories, active minutes, HRV, resting HR) with sparklines, and a short list of insights.
- **Activity:** hourly steps for any day, and weekly step totals against your goal.
- **Sleep:** sleep stages timeline, duration and score by night, and bedtime consistency.
- **Heart:** 5-minute heart rate, 30-day HRV and resting HR trends.
- **Recovery:** daily readiness and strain bars, "primed days" count, and the personal model status (see below).
- **Periods and drill-down:** Day, Week, Month and Year views with navigation, swipe gestures, and tap-to-open on any bar. On a touch screen, pull down from the top to sync.
- **Real-time updates:** new data from the sync or `/ingest` appears on screen without a reload.
- **Settings:** daily goals (steps, active calories, active minutes, sleep), share your data read-only with another email, and set a sign-in password.
- **Sign-in:** Google (same OAuth client as the sync), or email and password. Light and dark themes, with a toggle in the header.
- **Demo mode:** runs on simulated data with no account needed (see below).
- **Installable on iPhone:** add to Home Screen; the session is kept.
- **Privacy policy:** `privacy.html`, linked for Google OAuth branding.

## Navigating

- **Tabs:** Today, Overview, Activity, Training, Sleep, Heart, Recovery. On phones the tabs sit in a bar at the bottom.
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
7. **Google Health sync:** the Edge Functions `supabase/functions/google-oauth` (Google sign-in and token storage) and `supabase/functions/google-sync` (pulls steps, heart rate, HRV and sleep every few minutes and writes them to the database) do this. Shared helpers live in `supabase/functions/_shared/google.ts`. Deploy them with `supabase functions deploy google-oauth` and `supabase functions deploy google-sync`. Apply the migrations in `supabase/migrations/` in order, or use `supabase/schema.sql` for a fresh project.

## Ask Claude about your data (optional)

`supabase/functions/vitals-connector` is a **read-only** [MCP](https://modelcontextprotocol.io) server with nine tools: `data_overview`, `daily_summary`, `sleep_detail`, `compare_periods`, `intraday`, `workouts`, `nutrition`, `heart_rhythm` and `body_measurements`.

You sign in to use it. There is no secret in the URL, so the address alone gives no access. A request is answered only when its token is live, belongs to the owner and was issued to the one registered Claude client.

1. **Function secrets:** `supabase secrets set TOKEN_KEY=$(openssl rand -base64 32)`, and `OWNER_USER_ID` if the project has more than one user. Keep a safe copy of `TOKEN_KEY`: if it is lost, reconnect Google.
2. **Database:** `supabase db push`.
3. **Supabase → Authentication → OAuth Server:** turn it on, set the authorization path to `/consent.html`, and leave **dynamic client registration off**.
4. **Supabase → Authentication → OAuth Apps:** add a **public** client called Claude with the redirect URI `https://claude.ai/api/mcp/auth_callback`. Then `supabase secrets set MCP_CLIENT_ID=<its client ID>`.
5. **Google Cloud:** add the nutrition, ECG and irregular rhythm read-only scopes to the OAuth consent screen. Do not add location.
6. **Deploy:** `supabase functions deploy google-oauth google-sync --no-verify-jwt`, `supabase functions deploy vitals-connector --no-verify-jwt`, and publish the site (the new `google-oauth` needs the new dashboard code, so do both together).
7. **Claude → Settings → Connectors → Add custom connector:** URL `https://<project-ref>.supabase.co/functions/v1/vitals-connector`, and the client ID under advanced settings (no secret).
8. **Reconnect Google** in the dashboard, so it can ask for the new permissions.
9. **Retire the old connector:** `supabase functions delete mcp` and `supabase secrets unset MCP_TOKEN`, then delete `CONNECTOR-URL.txt`.

### Tests

- Today view rules: `node --test tests/*.test.mjs`
- Security and database: `cd supabase/tests && npm i && npm test`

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

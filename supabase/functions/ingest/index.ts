// POST health data here; it is written to your rows and the dashboard updates live.
// Any source can use it: the Google Health sync, an Android automation, or a script.
//
// Headers:  x-ingest-key: <INGEST_KEY secret>
// Body (every key optional):
// {
//   "source": "google-health",
//   "daily":   [{ "date": "2026-12-12", "steps": 8123, "active_kcal": 420, "active_min": 38, "resting_hr": 58, "hrv": 61 }],
//   "samples": [{ "metric": "heart_rate", "ts": "2026-12-12T14:05:00Z", "value": 72 },
//               { "metric": "steps", "ts": "2026-12-12T14:00:00Z", "value": 310 }],
//   "sleep":   [{ "id": "2026-12-12", "start": "...", "end": "...", "stages": [{ "stage": "deep", "start": "...", "end": "..." }] }]
// }
//
// Secrets (supabase secrets set ...): INGEST_KEY, and optionally OWNER_USER_ID (defaults to the only user).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
import { createClient } from 'npm:@supabase/supabase-js@2';

const STAGES = new Set(['awake', 'rem', 'light', 'deep']);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Constant-time comparison so the key can't be guessed byte by byte.
function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

// Server-side key: the legacy service_role JWT, or the newer secret key (sb_secret_...).
function serverKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? ''; } catch { return ''; }
}

// Whose data this is: OWNER_USER_ID if set, otherwise the project's only user.
let cachedOwner: string | null = null;
async function ownerId(sb: ReturnType<typeof createClient>) {
  const fixed = Deno.env.get('OWNER_USER_ID');
  if (fixed) return fixed;
  if (cachedOwner) return cachedOwner;
  const { data, error } = await sb.auth.admin.listUsers({ page: 1, perPage: 2 });
  if (error) throw new Error(`Could not list users: ${error.message}`);
  if (data.users.length !== 1) throw new Error(`Found ${data.users.length} users; set OWNER_USER_ID`);
  return (cachedOwner = data.users[0].id);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const key = Deno.env.get('INGEST_KEY');
  if (!key) return json({ error: 'Server not configured' }, 500);
  if (!safeEqual(req.headers.get('x-ingest-key') ?? '', key)) return json({ error: 'Unauthorized' }, 401);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
  const source = String(body.source ?? 'ingest').slice(0, 40);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, serverKey());
  let user: string;
  try { user = await ownerId(sb); } catch (e) { return json({ error: (e as Error).message }, 500); }
  const int = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Math.round(Number(v)));
  const out: Record<string, number> = {};

  if (Array.isArray(body.daily) && body.daily.length) {
    const rows = body.daily
      .filter((d: any) => /^\d{4}-\d{2}-\d{2}$/.test(d.date))
      .map((d: any) => {
        const r: Record<string, unknown> = { user_id: user, date: d.date, source, updated_at: new Date().toISOString() };
        // Only send fields that were provided, so partial updates don't erase other values.
        for (const k of ['steps', 'active_kcal', 'active_min', 'resting_hr', 'hrv']) if (k in d) r[k] = int(d[k]);
        return r;
      });
    const { error } = await sb.from('daily_metrics').upsert(rows, { onConflict: 'user_id,date' });
    if (error) return json({ error: error.message }, 500);
    out.daily = rows.length;
  }

  if (Array.isArray(body.samples) && body.samples.length) {
    const rows = body.samples
      .filter((s: any) => ['steps', 'heart_rate'].includes(s.metric) && !Number.isNaN(Date.parse(s.ts)) && s.value != null)
      .map((s: any) => ({ user_id: user, metric: s.metric, ts: new Date(s.ts).toISOString(), value: Number(s.value), source }));
    for (let i = 0; i < rows.length; i += 1000) {
      const { error } = await sb.from('samples').upsert(rows.slice(i, i + 1000), { onConflict: 'user_id,metric,ts' });
      if (error) return json({ error: error.message }, 500);
    }
    out.samples = rows.length;
  }

  if (Array.isArray(body.sleep) && body.sleep.length) {
    const rows = body.sleep
      .filter((s: any) => s.id && !Number.isNaN(Date.parse(s.start)) && !Number.isNaN(Date.parse(s.end)))
      .map((s: any) => ({
        user_id: user, id: String(s.id), start_ts: s.start, end_ts: s.end, source,
        stages: (s.stages ?? []).filter((x: any) => STAGES.has(x.stage)).map((x: any) => ({ stage: x.stage, start: x.start, end: x.end })),
      }));
    const { error } = await sb.from('sleep_sessions').upsert(rows, { onConflict: 'user_id,id' });
    if (error) return json({ error: error.message }, 500);
    out.sleep = rows.length;
  }

  return json({ ok: true, written: out });
});

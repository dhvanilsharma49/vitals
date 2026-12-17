// Vitals MCP connector. Add it to Claude as a custom connector using the URL in CONNECTOR-URL.txt.
// Read-only: it only ever runs SELECTs, for the one owner account.
// Secrets (supabase secrets set ...): MCP_TOKEN (long random string, part of the URL), optionally OWNER_USER_ID.
// Deploy with:  supabase functions deploy mcp --no-verify-jwt   (the token in the URL is the lock, not a Supabase login)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, type Deps } from './core.ts';

function serverKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? ''; } catch { return ''; }
}
const sb = createClient(Deno.env.get('SUPABASE_URL')!, serverKey(), { auth: { persistSession: false } });

let owner: string | null = Deno.env.get('OWNER_USER_ID') || null;
async function ownerId() {
  if (owner) return owner;
  const { data, error } = await sb.auth.admin.listUsers({ perPage: 2 });
  if (error) throw error;
  if (data.users.length !== 1) throw new Error('Set OWNER_USER_ID: this project has more than one user');
  return (owner = data.users[0].id);
}
const must = <T>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as T; };

const deps = (): Deps => ({
  token: Deno.env.get('MCP_TOKEN') ?? '',
  async latestDate() { const u = await ownerId(); const r = must(await sb.from('daily_metrics').select('date').eq('user_id', u).order('date', { ascending: false }).limit(1)); return r[0]?.date ?? null; },
  async overview() {
    const u = await ownerId();
    const count = async (t: string, f?: (q: any) => any) => { let q = sb.from(t).select('*', { count: 'exact', head: true }).eq('user_id', u); if (f) q = f(q); const r = await q; if (r.error) throw new Error(r.error.message); return r.count ?? 0; };
    const [first, last] = await Promise.all(['asc', 'desc'].map(async o => must(await sb.from('daily_metrics').select('date').eq('user_id', u).order('date', { ascending: o === 'asc' }).limit(1))[0]?.date ?? null));
    const hrFirst = must(await sb.from('samples').select('ts').eq('user_id', u).eq('metric', 'heart_rate').order('ts', { ascending: true }).limit(1))[0]?.ts ?? null;
    const conn = must(await sb.from('google_connections').select('last_sync_at').eq('user_id', u).limit(1))[0]?.last_sync_at ?? null;
    const goals = must(await sb.from('user_settings').select('goals').eq('user_id', u).limit(1))[0]?.goals ?? null;
    return { first, last, days: await count('daily_metrics'), sleep_sessions: await count('sleep_sessions'), hr_samples: await count('samples', q => q.eq('metric', 'heart_rate')), hr_first: hrFirst, last_sync_at: conn, goals };
  },
  async fetchDaily(from, to) { const u = await ownerId(); return must(await sb.from('daily_metrics').select('date,steps,active_kcal,active_min,resting_hr,hrv,hr_peak,hr_zones').eq('user_id', u).gte('date', from).lte('date', to).order('date').limit(1000)); },
  async fetchSleep(a, b) { const u = await ownerId(); return must(await sb.from('sleep_sessions').select('id,start_ts,end_ts,stages').eq('user_id', u).gte('end_ts', a).lt('end_ts', b).order('end_ts').limit(1000)); },
  async fetchSamples(metric, a, b) { const u = await ownerId(); return must(await sb.from('samples').select('ts,value').eq('user_id', u).eq('metric', metric).gte('ts', a).lt('ts', b).order('ts').limit(5000)); },
});

Deno.serve(req => { const d = deps(); return d.token ? handle(req, d) : new Response('Not configured', { status: 503 }); });

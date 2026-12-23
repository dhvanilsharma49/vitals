// Vitals connector for Claude. Read-only: it only ever runs SELECTs, for the one owner account.
//
// Sign-in is Supabase Auth's OAuth 2.1 server: Claude sends you to consent.html, you approve, and Claude gets a
// short-lived token. A request is answered only if that token is live, belongs to the owner, and was issued to
// the one registered Claude client.
// Secrets: MCP_CLIENT_ID (the OAuth app's client ID), OWNER_USER_ID (needed once the project has more than one user).
// Deploy with:  supabase functions deploy vitals-connector --no-verify-jwt   (this function checks sign-ins itself)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { tokenClientId } from '../_shared/crypto.ts';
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
  resource: `${Deno.env.get('SUPABASE_URL')}/functions/v1/vitals-connector`,
  authServer: `${Deno.env.get('SUPABASE_URL')}/auth/v1`,
  async verify(token) {
    const client = Deno.env.get('MCP_CLIENT_ID');
    if (!client) return false;
    const { data, error } = await sb.auth.getUser(token); // checks the signature, expiry and that the session still exists
    if (error || !data.user) return false;
    return tokenClientId(token) === client && data.user.id === (await ownerId());
  },
  async fetchRecords(kinds, a, b) {
    const u = await ownerId(), out: any[] = [];
    for (let i = 0; i < 10; i++) {
      const page = must(await sb.from('health_records').select('kind,ts,end_ts,data').eq('user_id', u).in('kind', kinds).gte('ts', a).lt('ts', b).order('ts').order('id').range(i * 1000, i * 1000 + 999));
      out.push(...page);
      if (page.length < 1000) break;
    }
    return out;
  },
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

Deno.serve(req => handle(req, deps()));

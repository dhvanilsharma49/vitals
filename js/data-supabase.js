// Live data from Supabase, refreshed whenever a row changes (Supabase Realtime).
// Daily totals and sleep load for the full history; intraday samples load per day on demand.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { iso, todayIso, addDays, setZone, wall, instant } from './periods.js';

const HISTORY_DAYS = 730;
const PAGE = 1000;

async function all(query) {
  // Page through results: Supabase returns at most 1000 rows per request.
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query().range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

function bucketSamples(rows) {
  const stepsByHour = Array(24).fill(0);
  const hr = [];
  for (const s of rows) {
    const t = wall(s.ts);
    if (s.metric === 'steps') stepsByHour[t.getHours()] += Number(s.value);
    if (s.metric === 'heart_rate') hr.push({ x: t, y: Number(s.value) });
  }
  return { stepsByHour, hr };
}

export function createSupabaseSource(url, key) {
  const sb = createClient(url, key);
  const cache = new Map();
  let me = null;       // signed-in user id
  let profile = null;  // whose data is shown: me, or someone who shared with me

  async function samplesFor(date) {
    const start = new Date(date + 'T00:00'), end = new Date(start); end.setDate(end.getDate() + 1);
    const rows = await all(() => sb.from('samples').select('metric,ts,value').eq('user_id', profile)
      .gte('ts', instant(start).toISOString()).lt('ts', instant(end).toISOString()).order('ts'));
    return bucketSamples(rows);
  }

  async function load() {
    const today = todayIso();
    const from = addDays(today, -HISTORY_DAYS);
    const [daily, sleep, live] = await Promise.all([
      all(() => sb.from('daily_metrics').select('*').eq('user_id', profile).gte('date', from).order('date')),
      all(() => sb.from('sleep_sessions').select('*').eq('user_id', profile).gte('end_ts', new Date(from + 'T00:00').toISOString()).order('end_ts')),
      samplesFor(today),
    ]);

    const byDate = Object.fromEntries(daily.map(d => [d.date, d]));
    // A night's sleep belongs to the day you woke up; keep the longest session if there are naps.
    const sleepByWake = {};
    for (const s of sleep) {
      const stages = (s.stages || []).map(x => ({ stage: x.stage, start: wall(x.start), end: wall(x.end) }));
      if (!stages.length) continue;
      const k = iso(wall(s.end_ts));
      const len = new Date(s.end_ts) - new Date(s.start_ts);
      if (!sleepByWake[k] || len > sleepByWake[k].end - sleepByWake[k].start) {
        sleepByWake[k] = { start: wall(s.start_ts), end: wall(s.end_ts), stages };
      }
    }

    // Start from the first day that has any data, so empty history isn't drawn as zeros.
    const first = [daily[0]?.date, Object.keys(sleepByWake).sort()[0]].filter(Boolean).sort()[0] || today;
    const days = [];
    for (let k = first; k <= today; k = addDays(k, 1)) {
      const row = byDate[k] || {};
      days.push({
        date: k,
        steps: row.steps ?? null,
        active_kcal: row.active_kcal ?? null,
        active_min: row.active_min ?? null,
        resting_hr: row.resting_hr ?? null,
        hrv: row.hrv ?? null,
        hr_zones: row.hr_zones ?? null,
        hr_peak: row.hr_peak ?? null,
        sleep: sleepByWake[k] || null,
      });
    }
    // Intraday steps are the most current count for today.
    const t = days[days.length - 1];
    const intraday = live.stepsByHour.reduce((a, b) => a + b, 0);
    if (intraday > (t.steps || 0)) t.steps = intraday;

    const stamps = [...daily.map(d => d.updated_at && wall(d.updated_at)), live.hr.at(-1)?.x].filter(Boolean);
    const updatedAt = stamps.sort((a, b) => b - a)[0] || null;
    cache.set(today, live);
    return { mode: 'live', days, today: live, updatedAt };
  }

  return {
    mode: 'live',
    async intraday(date) {
      if (!cache.has(date)) cache.set(date, await samplesFor(date));
      return cache.get(date);
    },
    async session() {
      const { data } = await sb.auth.getSession();
      if (!data.session) return null;
      // A stored session can outlive its server session (e.g. signed out elsewhere): confirm it.
      const { error } = await sb.auth.getUser();
      if (error) { await sb.auth.signOut({ scope: 'local' }); return null; }
      me = profile = data.session.user.id;
      return data.session;
    },
    get me() { return me; },
    get profile() { return profile; },
    setProfile(id) { profile = id; setZone(null); cache.clear(); },
    /** Your own profile: remember this device's time zone. Someone else's: show their data on their clock.
     *  Returns the zone in use for someone else, or null if theirs isn't known. */
    async syncZone() {
      if (profile === me) {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const { error } = await sb.from('user_settings').upsert({ user_id: me, timezone });
        if (error) throw error;
        return null;
      }
      const { data, error } = await sb.from('user_settings').select('timezone').eq('user_id', profile).maybeSingle();
      if (error) throw error;
      setZone(data?.timezone);
      return data?.timezone || null;
    },
    async signInWithGoogle() {
      return sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
    },
    /* Sharing: rows I own (people I share with) and rows addressed to me (people sharing with me). */
    async shares() {
      const { data, error } = await sb.from('shares').select('*').order('created_at');
      if (error) throw error;
      return { mine: data.filter(s => s.owner_id === me), withMe: data.filter(s => s.owner_id !== me) };
    },
    async addShare(email, name) {
      const { error } = await sb.from('shares').insert({ owner_id: me, viewer_email: email.trim().toLowerCase(), owner_name: name?.trim() || null });
      if (error) throw error;
    },
    async removeShare(ownerId, viewerEmail) {
      const { error } = await sb.from('shares').delete().eq('owner_id', ownerId).eq('viewer_email', viewerEmail);
      if (error) throw error;
    },
    async profileStatus() {
      const { data, error } = await sb.rpc('profile_status', { owner: profile });
      if (error) throw error;
      return data?.[0] || { connected: false };
    },
    onAuth(cb) { sb.auth.onAuthStateChange((_e, s) => cb(s)); },
    async signIn(email) {
      return sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
    },
    async signInWithPassword(email, password) {
      return sb.auth.signInWithPassword({ email, password });
    },
    async setPassword(password) {
      return sb.auth.updateUser({ password });
    },
    // 'local' signs out only this device; the default would end every device's session.
    async signOut() { await sb.auth.signOut({ scope: 'local' }); location.reload(); },
    /** Your logged workouts. The database lets only their owner read them, so this is null on a shared profile. */
    async workouts() {
      if (profile !== me) return null;
      return all(() => sb.from('health_records').select('ts,end_ts,data').eq('user_id', me).eq('kind', 'workout').order('ts'));
    },
    /** VO2 max and blood oxygen. Owner only, like workouts. */
    async measurements() {
      if (profile !== me) return null;
      return all(() => sb.from('health_records').select('kind,ts,data').eq('user_id', me).in('kind', ['vo2_max', 'spo2']).order('ts'));
    },
    async getGoals() {
      const { data, error } = await sb.from('user_settings').select('goals').eq('user_id', profile).maybeSingle();
      if (error) throw error;
      return data?.goals || null;
    },
    async saveGoals(goals) {
      if (profile !== me) throw new Error("Can't change someone else's goals");
      const { data: { session } } = await sb.auth.getSession();
      const { error } = await sb.from('user_settings').upsert({ user_id: session.user.id, goals, updated_at: new Date().toISOString() });
      if (error) throw error;
    },
    async googleStatus() {
      const { data, error } = await sb.rpc('google_status');
      if (error) throw error;
      return data?.[0] || { connected: false };
    },
    async connectGoogle() {
      const { data, error } = await sb.functions.invoke('google-oauth', { body: { action: 'start' } });
      if (error || !data?.url) throw error || new Error('Could not start Google sign-in');
      location.href = data.url;
    },
    /** Save the Google connection. The server accepts it only if this signed-in user started it. */
    async finishGoogle(code, state) {
      const { data, error } = await sb.functions.invoke('google-oauth', { body: { action: 'finish', code, state } });
      if (error) { const r = await error.context?.json?.().catch(() => null); return r?.status || 'failed'; }
      return data?.status || 'failed';
    },
    /** Read everything again, including past days' samples. */
    async reload() { cache.clear(); return load(); },
    async syncNow() {
      const { data, error } = await sb.functions.invoke('google-sync', { body: {} });
      if (error) throw error;
      return data;
    },
    async start(onData, onStatus) {
      let timer = null;
      const refresh = (payload) => {
        // A change to a past day's samples invalidates that day's cached intraday data.
        const ts = payload?.new?.ts || payload?.old?.ts;
        if (ts) cache.delete(iso(wall(ts)));
        clearTimeout(timer);
        timer = setTimeout(async () => {
          try { onData(await load()); } catch (e) { console.error(e); onStatus?.('error', e.message); }
        }, 400);
      };
      refresh();
      const filter = `user_id=eq.${profile}`;
      sb.channel('health')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_metrics', filter }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'samples', filter }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'sleep_sessions', filter }, refresh)
        .subscribe(status => onStatus?.(status === 'SUBSCRIBED' ? 'live' : status.toLowerCase()));
      document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    },
  };
}

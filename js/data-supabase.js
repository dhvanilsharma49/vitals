// Live data from Supabase, refreshed whenever a row changes (Supabase Realtime).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const iso = (d) => d.toLocaleDateString('en-CA');

export function createSupabaseSource(url, key) {
  const sb = createClient(url, key);

  async function load() {
    const now = new Date();
    const from = new Date(now); from.setDate(from.getDate() - 31); from.setHours(0, 0, 0, 0);
    const mid = new Date(now); mid.setHours(0, 0, 0, 0);

    const [daily, samples, sleep] = await Promise.all([
      sb.from('daily_metrics').select('*').gte('date', iso(from)).order('date'),
      sb.from('samples').select('metric,ts,value').gte('ts', mid.toISOString()).order('ts'),
      sb.from('sleep_sessions').select('*').gte('end_ts', from.toISOString()).order('end_ts'),
    ]);
    for (const r of [daily, samples, sleep]) if (r.error) throw r.error;

    // One row per calendar day for the last 31 days; the night's sleep belongs to the day you woke up.
    const byDate = Object.fromEntries(daily.data.map(d => [d.date, d]));
    const sleepByWake = {};
    for (const s of sleep.data) {
      const stages = (s.stages || []).map(x => ({ stage: x.stage, start: new Date(x.start), end: new Date(x.end) }));
      if (stages.length) sleepByWake[iso(new Date(s.end_ts))] = { start: new Date(s.start_ts), end: new Date(s.end_ts), stages };
    }
    const days = [];
    for (let i = 30; i >= 0; i--) {
      const d = new Date(now); d.setDate(d.getDate() - i);
      const k = iso(d), row = byDate[k] || {};
      days.push({
        date: k,
        steps: row.steps ?? 0,
        active_kcal: row.active_kcal ?? 0,
        active_min: row.active_min ?? 0,
        resting_hr: row.resting_hr ?? null,
        hrv: row.hrv ?? null,
        sleep: sleepByWake[k] || null,
      });
    }

    const stepsByHour = Array(24).fill(0);
    const hr = [];
    let latest = null;
    for (const s of samples.data) {
      const t = new Date(s.ts);
      if (!latest || t > latest) latest = t;
      if (s.metric === 'steps') stepsByHour[t.getHours()] += Number(s.value);
      if (s.metric === 'heart_rate') hr.push({ x: t, y: Number(s.value) });
    }
    // If intraday step samples exist, they are the most current count for today.
    const intraday = stepsByHour.reduce((a, b) => a + b, 0);
    if (intraday > days[days.length - 1].steps) days[days.length - 1].steps = intraday;

    const lastDaily = daily.data.reduce((m, d) => (d.updated_at && (!m || d.updated_at > m) ? d.updated_at : m), null);
    const updatedAt = [latest, lastDaily && new Date(lastDaily)].filter(Boolean).sort((a, b) => b - a)[0] || null;
    return { mode: 'live', days, stepsByHour, hr, updatedAt };
  }

  return {
    mode: 'live',
    client: sb,
    async session() {
      const { data } = await sb.auth.getSession();
      return data.session;
    },
    onAuth(cb) { sb.auth.onAuthStateChange((_e, s) => cb(s)); },
    async signIn(email) {
      return sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
    },
    async signOut() { await sb.auth.signOut(); location.reload(); },
    async start(onData, onStatus) {
      let timer = null;
      const refresh = () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          try { onData(await load()); } catch (e) { console.error(e); onStatus?.('error', e.message); }
        }, 400);
      };
      refresh();
      sb.channel('health')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_metrics' }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'samples' }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'sleep_sessions' }, refresh)
        .subscribe(status => onStatus?.(status === 'SUBSCRIBED' ? 'live' : status.toLowerCase()));
      // Refresh when the page comes back into view (phones pause background tabs).
      document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    },
  };
}

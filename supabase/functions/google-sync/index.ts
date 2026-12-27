// Pull Fitbit data from the Google Health API into Supabase.
//
// Each run: re-reads the last 3 days (catches late watch syncs), then imports older history in
// 30-day chunks until about a year is loaded. Called every 10 minutes by pg_cron, right after
// connecting Google, or from the dashboard's "Sync now".
//
// Auth (any one): x-sync-key (the cron key in Vault), x-ingest-key (INGEST_KEY), or a signed-in user session.
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, INGEST_KEY, TIMEZONE (fallback for users with no saved zone).
import { accessToken, admin, allPages, CORS, HEALTH, healthFetch, json, ReconnectRequired, safeEqual, storedRefreshToken, userFromRequest } from '../_shared/google.ts';
import { RECORDS, toRecords } from '../_shared/records.ts';

const TZ = Deno.env.get('TIMEZONE') || 'UTC';
const RECENT_DAYS = 3;
const CHUNK_DAYS = 30;
const HISTORY_DAYS = 365;
const INTRADAY_HISTORY_DAYS = 30;   // 5-minute heart rate and hourly steps
const TIME_BUDGET_MS = 100_000;     // stay well inside the function time limit

/* ---------- Dates in each user's time zone ---------- */
function addDays(d: string, n: number) {
  const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
}
function zoneTools(tz: string) {
  const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const localDate = (t: Date | string) => dateFmt.format(new Date(t));
  function offsetMs(at: number) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(new Date(at)).map(x => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
  }
  /** UTC instant of local midnight at the start of date d. */
  function midnight(d: string) {
    const guess = Date.parse(d + 'T00:00:00Z');
    let t = guess - offsetMs(guess);
    t = guess - offsetMs(t); // second pass handles DST edges
    return new Date(t).toISOString();
  }
  return { localDate, midnight };
}
type Zone = ReturnType<typeof zoneTools>;
const civil = (d: string) => { const [y, m, day] = d.split('-').map(Number); return { date: { year: y, month: m, day }, time: {} }; };
const civilToIso = (c: any) => { const d = c?.date ?? c; return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`; };
const num = (v: unknown) => (v == null || v === '' ? null : Number(v));

/* ---------- Health API readers ---------- */
type Daily = Record<string, Record<string, any>>;

const listUrl = (type: string, filter: string, pageSize: number, op = '') => (page?: string) =>
  `${HEALTH}/${type}/dataPoints${op}?` + new URLSearchParams({ filter, pageSize: String(pageSize), ...(page ? { pageToken: page } : {}) });

async function postPages(token: string, url: string, body: Record<string, unknown>) {
  const out: any[] = [];
  let pageToken: string | undefined;
  do {
    const res = await healthFetch(token, url, { method: 'POST', body: JSON.stringify({ ...body, ...(pageToken ? { pageToken } : {}) }) });
    out.push(...(res.rollupDataPoints ?? []));
    pageToken = res.nextPageToken || undefined;
  } while (pageToken);
  return out;
}

/** Daily totals computed by Google, split into the longest ranges each type allows (14 or 90 days). */
async function dailyRollup(token: string, type: string, from: string, to: string, maxDays: number) {
  const out: any[] = [];
  for (let s = from; s < to; s = addDays(s, maxDays)) {
    const e = addDays(s, maxDays) < to ? addDays(s, maxDays) : to;
    out.push(...await postPages(token, `${HEALTH}/${type}/dataPoints:dailyRollUp`, { range: { start: civil(s), end: civil(e) }, windowSizeDays: 1, pageSize: maxDays }));
  }
  return out;
}

/** Daily filters are documented in snake_case; one reference example is camelCase, so fall back. */
async function listDaily(token: string, type: string, snake: string, camel: string, from: string, to: string) {
  const f = (field: string) => `${field}.date >= "${from}" AND ${field}.date < "${to}"`;
  try { return await allPages(token, listUrl(type, f(snake), 1000)); }
  catch (e) { if ((e as any).status === 400) return await allPages(token, listUrl(type, f(camel), 1000)); throw e; }
}

const READERS: Record<string, (t: string, from: string, to: string, daily: Daily) => Promise<void>> = {
  async steps(token, from, to, daily) {
    for (const p of await dailyRollup(token, 'steps', from, to, 90)) (daily[civilToIso(p.civilStartTime)] ??= {}).steps = num(p.steps?.countSum) ?? 0;
  },
  async active_min(token, from, to, daily) {
    // Moderate + vigorous minutes, matching what most apps call exercise minutes.
    for (const p of await dailyRollup(token, 'active-minutes', from, to, 14)) {
      const levels = p.activeMinutes?.activeMinutesRollupByActivityLevel ?? [];
      (daily[civilToIso(p.civilStartTime)] ??= {}).active_min = levels
        .filter((x: any) => x.activityLevel === 'MODERATE' || x.activityLevel === 'VIGOROUS')
        .reduce((sum: number, x: any) => sum + (num(x.activeMinutesSum) ?? 0), 0);
    }
  },
  async active_kcal(token, from, to, daily) {
    for (const p of await dailyRollup(token, 'active-energy-burned', from, to, 90)) {
      const v = num(p.activeEnergyBurned?.kcalSum);
      (daily[civilToIso(p.civilStartTime)] ??= {}).active_kcal = v == null ? null : Math.round(v);
    }
  },
  async resting_hr(token, from, to, daily) {
    const pts = await listDaily(token, 'daily-resting-heart-rate', 'daily_resting_heart_rate', 'dailyRestingHeartRate', from, to);
    for (const p of pts) { const r = p.dailyRestingHeartRate; if (r) (daily[civilToIso(r.date)] ??= {}).resting_hr = num(r.beatsPerMinute); }
  },
  async hrv(token, from, to, daily) {
    const pts = await listDaily(token, 'daily-heart-rate-variability', 'daily_heart_rate_variability', 'dailyHeartRateVariability', from, to);
    for (const p of pts) {
      const r = p.dailyHeartRateVariability; if (!r) continue;
      const v = num(r.averageHeartRateVariabilityMilliseconds) ?? num(r.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds);
      if (v != null) (daily[civilToIso(r.date)] ??= {}).hrv = Math.round(v);
    }
  },
};

const STAGE: Record<string, string> = { AWAKE: 'awake', RESTLESS: 'awake', LIGHT: 'light', ASLEEP: 'light', DEEP: 'deep', REM: 'rem' };

async function readSleep(token: string, from: string, to: string, { midnight }: Zone) {
  const field = 'sleep.interval.end_time';
  const pts = await allPages(token, listUrl('sleep', `${field} >= "${midnight(from)}" AND ${field} < "${midnight(to)}"`, 25, ':reconcile'));
  return pts.filter(p => p.sleep?.interval).map(p => {
    const s = p.sleep;
    let stages = (s.stages ?? []).filter((x: any) => STAGE[x.type]).map((x: any) => ({ stage: STAGE[x.type], start: x.startTime, end: x.endTime }));
    if (!stages.length) stages = [{ stage: 'light', start: s.interval.startTime, end: s.interval.endTime }];
    return { id: String(p.dataPointName ?? p.name ?? s.interval.startTime), start_ts: s.interval.startTime, end_ts: s.interval.endTime, stages };
  });
}

async function readIntraday(token: string, from: string, to: string, { midnight }: Zone) {
  const start = midnight(from), end = midnight(to);
  const rows: { metric: string; ts: string; value: number }[] = [];
  if (!start || !end) return rows;
  // Hourly steps
  const steps = await postPages(token, `${HEALTH}/steps/dataPoints:rollUp`, { range: { startTime: start, endTime: end }, windowSize: '3600s', pageSize: 10000 });
  for (const p of steps) { const v = num(p.steps?.countSum); if (v) rows.push({ metric: 'steps', ts: p.startTime, value: v }); }
  return rows;
}

/** 5-minute heart-rate averages from Google. rollUp allows at most 14 days per request, and a
 *  14-day window that crosses a clock change is an hour too long, so use 13-day pieces. */
async function readHeart(token: string, from: string, to: string, { midnight }: Zone) {
  const out: any[] = [];
  for (let d = from; d < to; d = addDays(d, 13)) {
    const e = addDays(d, 13) < to ? addDays(d, 13) : to;
    out.push(...await postPages(token, `${HEALTH}/heart-rate/dataPoints:rollUp`, { range: { startTime: midnight(d), endTime: midnight(e) }, windowSize: '300s', pageSize: 10000 }));
  }
  return out;
}

function dates(from: string, to: string) { const out = []; for (let d = from; d < to; d = addDays(d, 1)) out.push(d); return out; }

/** Workouts, meals, drinks, ECG results, rhythm alerts and body measurements. Only kinds the user allowed are read. */
async function syncRecords(db: ReturnType<typeof admin>, user: string, token: string, from: string, to: string, granted: string, { midnight }: Zone) {
  const allowed = new Set(granted.split(' ')), start = midnight(from), end = midnight(to), errors: string[] = [];
  const kinds = Object.keys(RECORDS).filter(k => allowed.has(RECORDS[k].scope));
  const one = async (kind: string) => {
    const r = RECORDS[kind], stamp = new Date().toISOString();
    let points: any[] | null = null;
    const filters = r.filters({ from, to, start, end });
    for (const [i, f] of filters.entries()) {
      try { points = await allPages(token, page => `${HEALTH}/${r.type}/dataPoints?` + new URLSearchParams({ ...(f ? { filter: f } : {}), ...(page ? { pageToken: page } : {}) })); break; }
      catch (e) { if ((e as any).status !== 400 || i === filters.length - 1) throw e; }
    }
    const rows = toRecords(kind, points ?? [], start, end, midnight).map(x => ({ ...x, user_id: user, updated_at: stamp }));
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await db.from('health_records').upsert(rows.slice(i, i + 500), { onConflict: 'user_id,kind,id' });
      if (error) throw new Error(`write: ${error.message}`);
    }
    // Entries you deleted in Google since the last sync are deleted here too.
    const { error } = await db.from('health_records').delete().eq('user_id', user).eq('kind', kind).gte('ts', start).lt('ts', end).lt('updated_at', stamp);
    if (error) throw new Error(`cleanup: ${error.message}`);
  };
  for (let i = 0; i < kinds.length; i += 4) {
    const batch = kinds.slice(i, i + 4), done = await Promise.allSettled(batch.map(one));
    done.forEach((d, j) => { if (d.status === 'rejected') { if (d.reason instanceof ReconnectRequired) throw d.reason; errors.push(`${batch[j]}: ${d.reason?.message}`); } });
  }
  return errors;
}

/* ---------- One range: read everything, write to Supabase ---------- */
async function syncRange(db: ReturnType<typeof admin>, user: string, token: string, from: string, to: string, intraday: boolean, granted: string, zone: Zone) {
  const { localDate } = zone;
  const errors: string[] = await syncRecords(db, user, token, from, to, granted, zone);
  const daily: Daily = {};
  const ok: string[] = [];
  for (const [key, read] of Object.entries(READERS)) {
    try { await read(token, from, to, daily); ok.push(key); }
    catch (e) { if (e instanceof ReconnectRequired) throw e; errors.push(`${key}: ${(e as Error).message}`); }
  }
  // Heart rate: a per-day histogram (for strain) and, for recent days, the 5-minute samples.
  let heart: any[] = [];
  try {
    heart = await readHeart(token, from, to, zone);
    for (const p of heart) {
      const v = num(p.heartRate?.beatsPerMinuteAvg); if (!v) continue;
      const day = (daily[localDate(p.startTime)] ??= {}) as any;
      const band = String(Math.floor(v / 5) * 5);
      const mins = Math.round((Date.parse(p.endTime) - Date.parse(p.startTime)) / 60000) || 5;
      (day.hr_zones ??= {})[band] = (day.hr_zones[band] ?? 0) + mins;
      const peak = num(p.heartRate?.beatsPerMinuteMax) ?? v;
      day.hr_peak = Math.max(day.hr_peak ?? 0, Math.round(peak));
    }
    ok.push('hr_zones', 'hr_peak');
  } catch (e) { if (e instanceof ReconnectRequired) throw e; errors.push(`heart rate: ${(e as Error).message}`); }

  // Every row carries the same columns (only metrics that were read), so an upsert never blanks other values.
  const rows = dates(from, to).map(d => {
    const r: Record<string, unknown> = { user_id: user, date: d, source: 'google-health', updated_at: new Date().toISOString() };
    for (const k of ok) r[k] = daily[d]?.[k] ?? null;
    return r;
  });
  if (ok.length) {
    const { error } = await db.from('daily_metrics').upsert(rows, { onConflict: 'user_id,date' });
    if (error) errors.push(`daily write: ${error.message}`);
  }

  try {
    const sleep = await readSleep(token, from, to, zone);
    if (sleep.length) {
      const { error } = await db.from('sleep_sessions').upsert(sleep.map(s => ({ ...s, user_id: user, source: 'google-health' })), { onConflict: 'user_id,id' });
      if (error) errors.push(`sleep write: ${error.message}`);
    }
  } catch (e) { if (e instanceof ReconnectRequired) throw e; errors.push(`sleep: ${(e as Error).message}`); }

  if (intraday) {
    try {
      const samples = await readIntraday(token, from, to, zone);
      for (const p of heart) { const v = num(p.heartRate?.beatsPerMinuteAvg); if (v) samples.push({ metric: 'heart_rate', ts: p.startTime, value: Math.round(v) }); }
      for (let i = 0; i < samples.length; i += 1000) {
        const { error } = await db.from('samples').upsert(samples.slice(i, i + 1000).map(s => ({ ...s, user_id: user, source: 'google-health' })), { onConflict: 'user_id,metric,ts' });
        if (error) { errors.push(`samples write: ${error.message}`); break; }
      }
    } catch (e) { if (e instanceof ReconnectRequired) throw e; errors.push(`intraday: ${(e as Error).message}`); }
  }
  return errors;
}

async function syncUser(db: ReturnType<typeof admin>, conn: any, started: number) {
  const { data: settings } = await db.from('user_settings').select('timezone').eq('user_id', conn.user_id).maybeSingle();
  let zone: Zone;
  try { zone = zoneTools(settings?.timezone || TZ); } catch { zone = zoneTools(TZ); } // unknown zone name
  const today = zone.localDate(new Date());
  const tomorrow = addDays(today, 1);
  const report: Record<string, unknown> = { user: conn.user_id.slice(0, 8) };
  let token: string;
  try { token = await accessToken(await storedRefreshToken(db, conn.user_id, conn.refresh_token)); }
  catch (e) {
    const msg = e instanceof ReconnectRequired ? `reconnect_required: ${e.message}` : (e as Error).message;
    await db.from('google_connections').update({ last_error: msg }).eq('user_id', conn.user_id);
    return { ...report, error: msg };
  }
  try {
    const recentFrom = addDays(today, -(RECENT_DAYS - 1));
    const errors = await syncRange(db, conn.user_id, token, recentFrom, tomorrow, true, conn.scopes ?? '', zone);
    let oldest: string = conn.backfilled_to ?? recentFrom;
    const floor = addDays(today, -HISTORY_DAYS);
    const chunks: string[] = [];
    while (oldest > floor && Date.now() - started < TIME_BUDGET_MS) {
      const from = addDays(oldest, -CHUNK_DAYS) < floor ? floor : addDays(oldest, -CHUNK_DAYS);
      const intraday = oldest > addDays(today, -INTRADAY_HISTORY_DAYS);
      errors.push(...await syncRange(db, conn.user_id, token, from, oldest, intraday, conn.scopes ?? '', zone));
      chunks.push(`${from}..${oldest}`);
      oldest = from;
      await db.from('google_connections').update({ backfilled_to: oldest }).eq('user_id', conn.user_id);
    }
    await db.from('google_connections').update({
      last_sync_at: new Date().toISOString(), backfilled_to: oldest,
      last_error: errors.length ? errors.slice(0, 5).join(' | ').slice(0, 1000) : null,
    }).eq('user_id', conn.user_id);
    return { ...report, recent: `${recentFrom}..${today}`, backfilled: chunks, history_from: oldest, errors };
  } catch (e) {
    const msg = e instanceof ReconnectRequired ? `reconnect_required: ${e.message}` : (e as Error).message;
    await db.from('google_connections').update({ last_error: msg }).eq('user_id', conn.user_id);
    return { ...report, error: msg };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const started = Date.now();
  const db = admin();

  // Who may run a sync: the cron job, the owner's ingest key, or a signed-in user (for their own data).
  let onlyUser: string | null = null;
  const syncKey = req.headers.get('x-sync-key') ?? '';
  const ingestKey = req.headers.get('x-ingest-key') ?? '';
  let allowed = !!ingestKey && safeEqual(ingestKey, Deno.env.get('INGEST_KEY') ?? '');
  if (!allowed && syncKey) {
    const { data } = await db.rpc('sync_key');
    allowed = typeof data === 'string' && safeEqual(syncKey, data);
  }
  if (!allowed) { onlyUser = await userFromRequest(req); allowed = !!onlyUser; }
  if (!allowed) return json({ error: 'Unauthorized' }, 401);

  let q = db.from('google_connections').select('*');
  if (onlyUser) q = q.eq('user_id', onlyUser);
  const { data: conns, error } = await q;
  if (error) return json({ error: error.message }, 500);
  if (!conns?.length) return json({ ok: true, note: 'No Google account connected yet' });

  const results = [];
  for (const c of conns) results.push(await syncUser(db, c, started));
  return json({ ok: true, timezone: TZ, ms: Date.now() - started, results });
});

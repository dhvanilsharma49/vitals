// Read-only MCP server for Vitals (Streamable HTTP, stateless). Lets Claude look up your sleep, heart rate,
// HRV and activity when you ask about how you feel. Nothing here can change data.
// This file has no imports so it can be tested anywhere; index.ts wires it to the database.

export type DailyRow = { date: string; steps: number | null; active_kcal: number | null; active_min: number | null; resting_hr: number | null; hrv: number | null; hr_peak: number | null; hr_zones: Record<string, number> | null };
export type Stage = { stage: string; start: string; end: string };
export type SleepRow = { id: string; start_ts: string; end_ts: string; stages: Stage[] | null };
export type Sample = { ts: string; value: number };
export type Overview = { first: string | null; last: string | null; days: number; sleep_sessions: number; hr_samples: number; hr_first: string | null; last_sync_at: string | null; goals: unknown };
export interface Deps {
  token: string;
  overview(): Promise<Overview>;
  latestDate(): Promise<string | null>;
  fetchDaily(from: string, to: string): Promise<DailyRow[]>;
  fetchSleep(fromIso: string, toIso: string): Promise<SleepRow[]>;
  fetchSamples(metric: 'heart_rate' | 'steps', fromIso: string, toIso: string): Promise<Sample[]>;
}

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, accept', 'access-control-allow-methods': 'POST, GET, OPTIONS' };
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...CORS } });

export function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length || x.length === 0) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

/* ---------- Dates and time zones ---------- */
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: unknown): s is string => typeof s === 'string' && DATE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const addDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const validTz = (tz: unknown): string => { if (typeof tz !== 'string' || !tz) return 'UTC'; try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return tz; } catch { return 'UTC'; } };
const dayFmt = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = (tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function tzOffsetMs(tz: string, at: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(at)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
}
function midnight(tz: string, d: string) { const guess = Date.parse(d + 'T00:00:00Z'); let t = guess - tzOffsetMs(tz, guess); t = guess - tzOffsetMs(tz, t); return new Date(t).toISOString(); }
const minutes = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60000;
const round = (n: number, p = 0) => { const k = 10 ** p; return Math.round(n * k) / k; };

/* ---------- Sleep ---------- */
type Night = { date: string; asleep: number; deep: number; rem: number; light: number; awake: number; bed: string; wake: string; sessions: number };
function nights(rows: SleepRow[], tz: string): Map<string, Night> {
  const df = dayFmt(tz), tf = timeFmt(tz), out = new Map<string, Night>();
  const byDay = new Map<string, SleepRow[]>();
  for (const r of rows) { const d = df.format(new Date(r.end_ts)); (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(r); }
  for (const [date, list] of byDay) {
    const t = { deep: 0, rem: 0, light: 0, awake: 0 }; let longest = list[0];
    for (const r of list) {
      if (minutes(r.start_ts, r.end_ts) > minutes(longest.start_ts, longest.end_ts)) longest = r;
      if (r.stages?.length) for (const s of r.stages) { const m = minutes(s.start, s.end); if (s.stage in t) (t as any)[s.stage] += m; }
      else t.light += minutes(r.start_ts, r.end_ts); // no stage detail: count the whole session as light sleep
    }
    out.set(date, { date, asleep: round(t.deep + t.rem + t.light), deep: round(t.deep), rem: round(t.rem), light: round(t.light), awake: round(t.awake), bed: tf.format(new Date(longest.start_ts)), wake: tf.format(new Date(longest.end_ts)), sessions: list.length });
  }
  return out;
}

/* ---------- Output helpers ---------- */
const cell = (v: unknown) => (v == null || (typeof v === 'number' && Number.isNaN(v)) ? '' : String(v));
const csv = (head: string[], rows: unknown[][]) => [head.join(','), ...rows.map(r => r.map(cell).join(','))].join('\n');
const text = (t: string) => ({ content: [{ type: 'text', text: t }] });
const fail = (t: string) => ({ content: [{ type: 'text', text: t }], isError: true });
const mean = (xs: (number | null | undefined)[]) => { const v = xs.filter((x): x is number => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const NOTE = 'Source: a Fitbit/Pixel watch via the Google Health API. Dates are calendar days; sleep belongs to the day you woke up. Calories are Google Health\'s estimate and can differ a lot from other apps, so treat them as rough. HRV is overnight RMSSD in ms. This is not medical advice.';

async function window_(d: Deps, a: any, defDays = 14, maxDays = 366) {
  const latest = (await d.latestDate()) ?? new Date().toISOString().slice(0, 10);
  let to = isDate(a.to) ? a.to : latest;
  let from: string;
  if (isDate(a.from)) from = a.from;
  else { const n = Math.min(maxDays, Math.max(1, Math.floor(Number(a.days) || defDays))); from = addDays(to, -(n - 1)); }
  if (from > to) [from, to] = [to, from];
  if (minutesBetweenDays(from, to) > maxDays) from = addDays(to, -(maxDays - 1));
  return { from, to, latest };
}
const minutesBetweenDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;

/* ---------- Tools ---------- */
const DATE_PROPS = { from: { type: 'string', description: 'First day, YYYY-MM-DD' }, to: { type: 'string', description: 'Last day, YYYY-MM-DD (defaults to the latest day with data)' }, days: { type: 'integer', description: 'Or: number of days ending at "to" (default 14)' }, tz: { type: 'string', description: 'IANA time zone for sleep dates and times, e.g. America/Toronto (default UTC)' } };
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const TOOLS = [
  { name: 'data_overview', description: 'What Vitals data exists: first and last day, how many days, sleep sessions, heart-rate samples, when it last synced, and the person\'s goals. Call this first.', inputSchema: { type: 'object', properties: {} }, annotations: RO },
  { name: 'daily_summary', description: 'One row per day: steps, active calories, active minutes, resting heart rate, HRV, sleep (asleep/deep/REM/light/awake minutes, bedtime, wake time). Best starting point for "how have I been?" questions. Max 366 days.', inputSchema: { type: 'object', properties: DATE_PROPS }, annotations: RO },
  { name: 'sleep_detail', description: 'Sleep sessions in detail for a range: start/end, total asleep, time in each stage and number of awake periods. Use for questions about a specific night.', inputSchema: { type: 'object', properties: DATE_PROPS }, annotations: RO },
  { name: 'compare_periods', description: 'Compare the last N days with the N days before and with the 90 days before that, for steps, calories, active minutes, resting heart rate, HRV and sleep. Use for "am I improving / recovering / getting worse?".', inputSchema: { type: 'object', properties: { days: { type: 'integer', description: 'Window length in days (default 7, max 90)' }, to: DATE_PROPS.to, tz: DATE_PROPS.tz } }, annotations: RO },
  { name: 'intraday', description: 'Heart rate (average/min/max) or steps through one day in time buckets, plus that day\'s resting HR, HRV, peak HR and minutes in heart-rate zones. Use to see what happened at a particular time.', inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'Day, YYYY-MM-DD' }, metric: { type: 'string', enum: ['heart_rate', 'steps'], description: 'Default heart_rate' }, bucket_minutes: { type: 'integer', description: '5 to 120, default 30' }, tz: DATE_PROPS.tz }, required: ['date'] }, annotations: RO },
];

async function callTool(d: Deps, name: string, a: any) {
  const tz = validTz(a?.tz);
  if (name === 'data_overview') {
    const o = await d.overview();
    return text(JSON.stringify({ ...o, note: NOTE }, null, 2));
  }
  if (name === 'daily_summary') {
    const { from, to } = await window_(d, a);
    const [daily, sleep] = await Promise.all([d.fetchDaily(from, to), d.fetchSleep(new Date(Date.parse(from + 'T00:00:00Z') - 36 * 3600e3).toISOString(), new Date(Date.parse(to + 'T00:00:00Z') + 60 * 3600e3).toISOString())]);
    const n = nights(sleep, tz), dates = new Set<string>(daily.map(r => r.date)); for (const k of n.keys()) if (k >= from && k <= to) dates.add(k);
    const by = new Map(daily.map(r => [r.date, r]));
    const rows = [...dates].sort().map(date => { const r = by.get(date), s = n.get(date); return [date, r?.steps, r?.active_kcal, r?.active_min, r?.resting_hr, r?.hrv, s?.asleep, s?.deep, s?.rem, s?.light, s?.awake, s?.bed, s?.wake]; });
    return text(`${NOTE}\nTime zone for sleep: ${tz}. ${from} to ${to}, ${rows.length} days.\n` + csv(['date', 'steps', 'active_kcal', 'active_min', 'resting_hr', 'hrv_ms', 'asleep_min', 'deep_min', 'rem_min', 'light_min', 'awake_min', 'bedtime', 'wake'], rows));
  }
  if (name === 'sleep_detail') {
    const { from, to } = await window_(d, a, 7, 60);
    const sleep = await d.fetchSleep(new Date(Date.parse(from + 'T00:00:00Z') - 36 * 3600e3).toISOString(), new Date(Date.parse(to + 'T00:00:00Z') + 60 * 3600e3).toISOString());
    const df = dayFmt(tz), tf = timeFmt(tz);
    const rows = sleep.filter(r => { const k = df.format(new Date(r.end_ts)); return k >= from && k <= to; }).sort((x, y) => x.end_ts.localeCompare(y.end_ts)).map(r => {
      const t = { deep: 0, rem: 0, light: 0, awake: 0 }; let awakenings = 0;
      for (const s of r.stages ?? []) { const m = minutes(s.start, s.end); if (s.stage in t) (t as any)[s.stage] += m; if (s.stage === 'awake') awakenings++; }
      const inBed = minutes(r.start_ts, r.end_ts), asleep = (r.stages?.length ? t.deep + t.rem + t.light : inBed);
      return [df.format(new Date(r.end_ts)), tf.format(new Date(r.start_ts)), tf.format(new Date(r.end_ts)), round(inBed), round(asleep), round(t.deep), round(t.rem), round(t.light), round(t.awake), awakenings, r.stages?.length ? '' : 'no stage detail'];
    });
    return text(`${NOTE}\nTime zone: ${tz}. Sessions whose wake-up falls on ${from} to ${to}.\n` + csv(['wake_date', 'bedtime', 'wake', 'in_bed_min', 'asleep_min', 'deep_min', 'rem_min', 'light_min', 'awake_min', 'awake_periods', 'note'], rows));
  }
  if (name === 'compare_periods') {
    const n = Math.min(90, Math.max(2, Math.floor(Number(a?.days) || 7)));
    const latest = (await d.latestDate()) ?? new Date().toISOString().slice(0, 10), end = isDate(a?.to) ? a.to : latest;
    const aFrom = addDays(end, -(n - 1)), bTo = addDays(aFrom, -1), bFrom = addDays(bTo, -(n - 1)), cTo = addDays(bFrom, -1), cFrom = addDays(cTo, -89);
    const [daily, sleep] = await Promise.all([d.fetchDaily(cFrom, end), d.fetchSleep(new Date(Date.parse(cFrom + 'T00:00:00Z') - 36 * 3600e3).toISOString(), new Date(Date.parse(end + 'T00:00:00Z') + 60 * 3600e3).toISOString())]);
    const nt = nights(sleep, tz);
    const slice = (f: string, t: string) => ({ days: daily.filter(r => r.date >= f && r.date <= t), nights: [...nt.values()].filter(x => x.date >= f && x.date <= t) });
    const W = [['last ' + n + ' days', slice(aFrom, end)], ['previous ' + n + ' days', slice(bFrom, bTo)], ['90 days before that', slice(cFrom, cTo)]] as const;
    const M: [string, (w: ReturnType<typeof slice>) => number | null][] = [
      ['steps', w => mean(w.days.map(r => r.steps))], ['active_kcal', w => mean(w.days.map(r => r.active_kcal))], ['active_min', w => mean(w.days.map(r => r.active_min))],
      ['resting_hr', w => mean(w.days.map(r => r.resting_hr))], ['hrv_ms', w => mean(w.days.map(r => r.hrv))],
      ['sleep_min', w => mean(w.nights.map(x => x.asleep))], ['deep_min', w => mean(w.nights.map(x => x.deep))], ['rem_min', w => mean(w.nights.map(x => x.rem))],
    ];
    const rows = M.map(([k, f]) => { const v = W.map(([, w]) => f(w)); const pct = (x: number | null, y: number | null) => (x == null || y == null || y === 0 ? '' : round(((x - y) / y) * 100, 1) + '%'); return [k, ...v.map(x => (x == null ? '' : round(x, 1))), pct(v[0], v[1]), pct(v[0], v[2])]; });
    return text(`${NOTE}\nAverages per day. Windows: last ${n} days = ${aFrom}..${end}; previous = ${bFrom}..${bTo}; baseline = ${cFrom}..${cTo}. Days with data: ${W.map(([l, w]) => `${l}: ${w.days.length}`).join(', ')}.\n` + csv(['metric', 'last_' + n + '_days', 'previous_' + n + '_days', 'baseline_90_days', 'change_vs_previous', 'change_vs_baseline'], rows));
  }
  if (name === 'intraday') {
    if (!isDate(a?.date)) return fail('Give a date as YYYY-MM-DD.');
    const metric = a?.metric === 'steps' ? 'steps' : 'heart_rate';
    const bucket = Math.min(120, Math.max(5, Math.floor(Number(a?.bucket_minutes) || 30)));
    const start = midnight(tz, a.date), end = midnight(tz, addDays(a.date, 1));
    const [samples, daily] = await Promise.all([d.fetchSamples(metric, start, end), d.fetchDaily(a.date, a.date)]);
    const tf = timeFmt(tz), size = bucket * 60000, b = new Map<number, number[]>();
    for (const s of samples) { const k = Math.floor((Date.parse(s.ts) - Date.parse(start)) / size); (b.get(k) ?? b.set(k, []).get(k)!).push(s.value); }
    const rows = [...b.entries()].sort((x, y) => x[0] - y[0]).map(([k, v]) => { const label = tf.format(new Date(Date.parse(start) + k * size)); return metric === 'steps' ? [label, v.reduce((p, q) => p + q, 0)] : [label, round(mean(v)!), Math.min(...v), Math.max(...v), v.length]; });
    const r = daily[0];
    const head = r ? `Day totals: resting HR ${cell(r.resting_hr)}, HRV ${cell(r.hrv)} ms, peak HR ${cell(r.hr_peak)}, steps ${cell(r.steps)}, active min ${cell(r.active_min)}. Minutes by heart-rate band (bpm lower bound: minutes): ${r.hr_zones ? JSON.stringify(r.hr_zones) : 'n/a'}.` : 'No daily totals for that day.';
    return text(`${NOTE}\n${a.date} in ${tz}, ${bucket}-minute buckets, ${samples.length} samples.\n${head}\n` + (rows.length ? csv(metric === 'steps' ? ['time', 'steps'] : ['time', 'avg_bpm', 'min_bpm', 'max_bpm', 'samples'], rows) : 'No samples that day.'));
  }
  return fail('Unknown tool: ' + name);
}

/* ---------- JSON-RPC over HTTP ---------- */
async function rpc(d: Deps, m: any): Promise<unknown | null> {
  const id = m?.id, hasId = id !== undefined && id !== null;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id: hasId ? id : null, error: { code, message } });
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return err(-32600, 'Invalid request');
  if (!hasId) return null; // notifications get no reply
  try {
    if (m.method === 'initialize') {
      const want = m.params?.protocolVersion;
      return ok({ protocolVersion: SUPPORTED.includes(want) ? want : SUPPORTED[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'vitals', version: '1.0.0' },
        instructions: 'Read-only access to one person\'s watch data (sleep, heart rate, HRV, steps, activity). Start with data_overview, then daily_summary or compare_periods. Describe patterns and suggest things to try, but do not diagnose; suggest a doctor for anything worrying. Calorie figures are rough estimates.' });
    }
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') return ok({ tools: TOOLS });
    if (m.method === 'tools/call') {
      const name = m.params?.name;
      if (!TOOLS.some(t => t.name === name)) return err(-32602, 'Unknown tool: ' + name);
      try { return ok(await callTool(d, name, m.params?.arguments ?? {})); } catch (e) { return ok(fail('Could not read the data: ' + (e as Error).message)); }
    }
    return err(-32601, 'Method not found: ' + m.method);
  } catch (e) { return err(-32603, (e as Error).message); }
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  const seg = url.pathname.split('/').filter(Boolean).filter(s => s !== 'mcp').pop() ?? '';
  const bearer = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const given = [seg, bearer, url.searchParams.get('key') ?? ''].find(x => x && safeEqual(x, d.token));
  if (!given) return jsonRes({ error: 'Unauthorized' }, 401);
  if (req.method === 'GET' || req.method === 'DELETE') return new Response('Method Not Allowed', { status: 405, headers: { ...CORS, allow: 'POST, OPTIONS' } });
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: CORS });
  let body: unknown;
  try { body = await req.json(); } catch { return jsonRes({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(m => rpc(d, m)))).filter(x => x !== null);
    return out.length ? jsonRes(out) : new Response(null, { status: 202, headers: CORS });
  }
  const res = await rpc(d, body);
  return res === null ? new Response(null, { status: 202, headers: CORS }) : jsonRes(res);
}

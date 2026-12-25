// Simulated data for previewing the dashboard: about 13 months of history plus a live "today".
// Everything here is generated. The page shows a "Demo data (simulated)" banner while it is active.
import { iso, parse, addDays } from './periods.js';

const HISTORY_DAYS = 400;

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const hash = (str) => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

function makeSleep(r, wakeDate) {
  const start = parse(wakeDate); start.setDate(start.getDate() - 1);
  start.setHours(22, 40 + Math.round(r() * 80), 0, 0);
  let t = +start;
  const end = t + (390 + r() * 120) * 60000;
  const stages = [];
  const push = (stage, min) => { const s = t; t = Math.min(end, t + min * 60000); if (t > s) stages.push({ stage, start: new Date(s), end: new Date(t) }); };
  push('awake', 6 + r() * 10);
  let cycle = 0;
  while (t < end - 10 * 60000) {
    const early = cycle < 2;
    push('light', 15 + r() * 20);
    push('deep', early ? 25 + r() * 25 : 5 + r() * 12);
    push('light', 10 + r() * 15);
    push('rem', early ? 8 + r() * 10 : 20 + r() * 20);
    if (r() < 0.35) push('awake', 2 + r() * 6);
    cycle++;
  }
  push('awake', 4 + r() * 6);
  return { start: stages[0].start, end: stages[stages.length - 1].end, stages };
}

// Typical daily rhythm: commute bumps, lunch walk, evening gym.
const CURVE = [0, 0, 0, 0, 0, 0.1, 0.5, 1.4, 1.6, 0.8, 0.7, 0.9, 1.5, 1.1, 0.7, 0.8, 0.9, 1.6, 1.9, 1.3, 0.9, 0.5, 0.2, 0.05];
const CURVE_TOTAL = CURVE.reduce((a, b) => a + b, 0);

function makeDay(date) {
  const r = rng(hash(date));
  const d = parse(date);
  const dayIdx = Math.floor(+d / 86400000);
  const weekend = [0, 6].includes(d.getDay());
  const fitness = Math.sin(dayIdx / 9) * 0.5 + 0.5;            // multi-week training cycles
  const season = Math.cos(((d.getMonth() + 0.5) / 12) * 2 * Math.PI); // fewer steps in winter
  return {
    date,
    steps: Math.max(1500, Math.round((weekend ? 6800 : 9000) + r() * 5000 + fitness * 1500 - season * 1200)),
    active_kcal: Math.round(360 + r() * 420 + fitness * 60),
    active_min: Math.round(22 + r() * 65 + fitness * 8),
    resting_hr: Math.round(57 + r() * 6 - fitness * 3 + Math.max(0, season) * 1.5),
    hrv: Math.round(47 + r() * 18 + fitness * 8),
    sleep: makeSleep(r, date),
  };
}
// Simulated minutes per 5-bpm band, consistent with the day's resting HR and active minutes.
function addHeart(day, frac = 1) {
  const r = rng(hash(day.date + '/hr'));
  const z = {}, add = (bpm, m) => { const k = String(Math.floor(bpm / 5) * 5); z[k] = (z[k] || 0) + Math.round(m * frac); };
  add(day.resting_hr - 2, 460); add(day.resting_hr + 3, 200);
  for (let i = 0; i < 6; i++) add(day.resting_hr + 8 + i * 5, 110 - i * 15);
  const hard = day.active_min * (0.2 + r() * 0.5);
  add(105 + r() * 15, day.active_min - hard); add(135 + r() * 15, hard * 0.7); add(158 + r() * 14, hard * 0.3);
  day.hr_zones = z; day.hr_peak = Math.round(165 + r() * 22);
}

function makeIntraday(day, upTo) {
  const r = rng(hash(day.date + '/intraday'));
  const last = upTo ? upTo.getHours() : 23;
  const raw = CURVE.map((w, h) => (h > last ? 0 : w * (0.7 + r() * 0.6)));
  const scale = day.steps / (raw.reduce((a, b) => a + b, 0) || 1);
  const stepsByHour = raw.map(v => Math.round(v * scale));
  const hr = [];
  const mid = parse(day.date); mid.setHours(0, 0, 0, 0);
  const end = upTo ? +upTo : +mid + 86400000 - 1;
  for (let t = +mid; t <= end; t += 5 * 60000) {
    const h = new Date(t).getHours();
    const asleep = h < 7 || h >= 23;
    const base = asleep ? day.resting_hr - 2 : day.resting_hr + 12;
    hr.push({ x: new Date(t), y: Math.round(base + CURVE[h] * 14 * r() + r() * 6) });
  }
  return { stepsByHour, hr };
}

// Simulated workouts: a few strength days, walks and the odd run or ride each week.
function makeWorkouts(days) {
  const rows = [];
  for (const d of days.slice(-120)) {
    const r = rng(hash(d.date + '/workout')), dow = parse(d.date).getDay();
    const add = (type, name, hour, min, hr, extra = {}) => {
      const start = parse(d.date); start.setHours(hour, Math.floor(r() * 50), 0, 0);
      if (start > new Date()) return;
      rows.push({ ts: start.toISOString(), end_ts: new Date(+start + min * 60000).toISOString(), data: { type, name, active_sec: min * 60, avg_hr: hr, kcal: Math.round(min * (hr - 60) / 8), ...extra } });
    };
    if ([1, 3, 5].includes(dow) && r() < 0.85) add('STRENGTH_TRAINING', 'Strength training', 17, 40 + Math.round(r() * 40), 105 + Math.round(r() * 15));
    if (r() < 0.45) { const min = 18 + Math.round(r() * 35); add('WALKING', 'Walk', 12, min, 95 + Math.round(r() * 15), { distance_m: min * 80 }); }
    if (dow === 6 && r() < 0.6) { const min = 20 + Math.round(r() * 25); add('RUNNING', 'Run', 9, min, 140 + Math.round(r() * 20), { distance_m: min * 160 }); }
    if (dow === 0 && r() < 0.3) add('BIKING', 'Bike', 10, 50 + Math.round(r() * 40), 100 + Math.round(r() * 15));
  }
  return rows;
}

function makeMeasurements(days) {
  return days.slice(-120).flatMap((d, i) => {
    const r = rng(hash(d.date + '/measures')), avg = Math.round((96 + r() * 2.5) * 10) / 10;
    return [
      { kind: 'vo2_max', ts: d.date, data: { date: d.date, vo2_max: Math.round((41 + i / 40) * 10) / 10, level: 'AVERAGE' } },
      { kind: 'spo2', ts: d.date, data: { date: d.date, avg_pct: avg, low_pct: Math.round((avg - 2.5) * 10) / 10, high_pct: Math.min(100, Math.round((avg + 1.8) * 10) / 10) } },
    ];
  });
}

export function createDemoSource() {
  const now = new Date();
  const today = iso(now);
  const days = [];
  for (let i = HISTORY_DAYS - 1; i >= 0; i--) days.push(makeDay(addDays(today, -i)));
  days.forEach((d, i) => { if (i < days.length - 1 && i % 23 !== 5) addHeart(d); }); // a few unworn days

  // Today is partial: scale totals to the time of day so far.
  const t = days[days.length - 1];
  const frac = (now.getHours() + now.getMinutes() / 60) / 24;
  const full = t.steps;
  const curveSoFar = CURVE.slice(0, now.getHours()).reduce((a, b) => a + b, 0) + CURVE[now.getHours()] * (now.getMinutes() / 60);
  t.steps = Math.round(full * curveSoFar / CURVE_TOTAL);
  t.active_kcal = Math.round(t.active_kcal * frac);
  t.active_min = Math.round(t.active_min * frac);
  addHeart(t, frac);
  const live = makeIntraday(t, now);

  const cache = new Map();
  const r = rng(7);
  let emit = () => {};
  const snapshot = () => ({ mode: 'demo', days, today: live, updatedAt: new Date() });

  return {
    mode: 'demo',
    async measurements() { return makeMeasurements(days); },
    async workouts() { return makeWorkouts(days); },
    async intraday(date) {
      if (date === today) return live;
      if (!cache.has(date)) {
        const day = days.find(d => d.date === date);
        cache.set(date, day ? makeIntraday(day) : { stepsByHour: Array(24).fill(0), hr: [] });
      }
      return cache.get(date);
    },
    async start(onData) {
      emit = onData;
      emit(snapshot());
      // Simulated "live" ticks so the real-time wiring can be seen working.
      setInterval(() => {
        const n = new Date();
        const add = Math.round(r() * 60);
        live.stepsByHour[n.getHours()] += add;
        t.steps += add;
        if (r() < 0.4) t.active_kcal += 1;
        const lastHr = live.hr[live.hr.length - 1];
        if (!lastHr || n - lastHr.x > 60000) live.hr.push({ x: n, y: Math.round(t.resting_hr + 10 + r() * 20) });
        emit(snapshot());
      }, 4000);
    },
  };
}

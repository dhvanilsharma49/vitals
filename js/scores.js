import { G } from './goals.js';
// Scores are computed from raw metrics in one place, so demo and live data behave the same.
// They are simple, transparent heuristics, not medical measurements.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);

export function baselines(days) {
  const past = days.slice(0, -1).slice(-30);
  return {
    hrv: mean(past.map(d => d.hrv).filter(Boolean)),
    rhr: mean(past.map(d => d.resting_hr).filter(Boolean)),
    steps: mean(past.map(d => d.steps).filter(v => v != null)),
    sleepMin: mean(past.map(d => sleepMinutes(d.sleep)).filter(Boolean)),
    bedtime: mean(past.map(d => d.sleep && bedtimeMinutes(d.sleep.start)).filter(v => v != null)),
  };
}

export function stageMinutes(sleep) {
  const out = { awake: 0, rem: 0, light: 0, deep: 0 };
  if (!sleep) return out;
  for (const s of sleep.stages) out[s.stage] = (out[s.stage] || 0) + (s.end - s.start) / 60000;
  return out;
}
export function sleepMinutes(sleep) {
  if (!sleep) return 0;
  const m = stageMinutes(sleep);
  return m.rem + m.light + m.deep;
}
// Minutes after 18:00, so 23:30 -> 330 and 00:30 -> 390 compare sensibly.
function bedtimeMinutes(t) {
  const d = new Date(t);
  let m = d.getHours() * 60 + d.getMinutes() - 18 * 60;
  if (m < 0) m += 24 * 60;
  return m;
}

export function sleepScore(sleep, base) {
  if (!sleep) return null;
  const m = stageMinutes(sleep);
  const asleep = m.rem + m.light + m.deep;
  const inBed = asleep + m.awake;
  const duration = clamp(asleep / (G.sleepHours * 60), 0, 1) * 50; // measured against your sleep goal
  const efficiency = clamp((asleep / inBed - 0.75) / 0.2, 0, 1) * 20;
  const restorative = clamp(((m.deep + m.rem) / asleep) / 0.4, 0, 1) * 20;
  const drift = base.bedtime != null ? Math.abs(bedtimeMinutes(sleep.start) - base.bedtime) : 0;
  const consistency = clamp(1 - drift / 120, 0, 1) * 10;
  return Math.round(duration + efficiency + restorative + consistency);
}

export function drainScore(day) {
  if (!day || (day.steps == null && day.active_kcal == null && day.active_min == null)) return null;
  const load = (day.active_kcal || 0) / 10 + (day.active_min || 0) * 1.2 + (day.steps || 0) / 1000 * 2;
  return Math.round(100 * (1 - Math.exp(-load / 90)));
}

export function readinessScore(today, yesterday, base, sScore) {
  let s = 55;
  const parts = [];
  if (today.hrv && base.hrv) {
    const c = clamp((today.hrv / base.hrv - 1) * 120, -25, 25);
    s += c; parts.push({ name: 'HRV', delta: c });
  }
  if (today.resting_hr && base.rhr) {
    const c = clamp((base.rhr - today.resting_hr) * 2.5, -15, 15);
    s += c; parts.push({ name: 'Resting HR', delta: c });
  }
  if (sScore != null) {
    const c = clamp((sScore - 70) * 0.5, -15, 15);
    s += c; parts.push({ name: 'Sleep', delta: c });
  }
  if (yesterday && drainScore(yesterday) != null) {
    const c = -clamp((drainScore(yesterday) - 60) * 0.25, -5, 10);
    s += c; parts.push({ name: 'Yesterday’s drain', delta: c });
  }
  // Without HRV, resting HR or sleep there's nothing to base readiness on.
  if (!parts.some(p => p.name !== 'Yesterday’s drain')) return { score: null, parts: [] };
  return { score: Math.round(clamp(s, 1, 100)), parts };
}

// Status ships with a word, never color alone.
export function readinessState(v) {
  if (v == null) return { word: 'No data', status: 'none' };
  if (v >= 67) return { word: 'Primed', status: 'good' };
  if (v >= 34) return { word: 'Steady', status: 'warning' };
  return { word: 'Recover', status: 'critical' };
}
export function sleepState(v) {
  if (v == null) return { word: 'No data', status: 'none' };
  if (v >= 75) return { word: 'Restful', status: 'good' };
  if (v >= 55) return { word: 'Fair', status: 'warning' };
  return { word: 'Poor', status: 'critical' };
}
export function drainState(v) {
  if (v == null) return 'No data';
  if (v >= 80) return 'Very high';
  if (v >= 55) return 'High';
  if (v >= 30) return 'Moderate';
  return 'Light';
}

export function insights(days, base, scores) {
  const out = [];
  const today = days[days.length - 1];
  const last7 = days.slice(-8, -1);
  const prev7 = days.slice(-15, -8);
  const r = scores.readiness;

  if (!today) return out;
  const top = [...r.parts].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
  if (top) {
    out.push({
      ico: r.score >= 67 ? '↑' : r.score >= 34 ? '→' : '↓',
      title: r.score >= 67 ? 'Good day to push' : r.score >= 34 ? 'Train at a normal pace' : 'Prioritise recovery',
      body: `${top.name} is the biggest factor in today’s readiness (${top.delta >= 0 ? '+' : ''}${Math.round(top.delta)} pts).`,
    });
  }
  if (today.hrv && base.hrv) {
    const pct = Math.round((today.hrv / base.hrv - 1) * 100);
    out.push({ ico: '♥', title: `HRV ${pct >= 0 ? 'above' : 'below'} baseline`,
      body: `${today.hrv} ms vs your 30-day average of ${Math.round(base.hrv)} ms (${pct >= 0 ? '+' : ''}${pct}%).` });
  }
  const s7 = mean(last7.map(d => sleepMinutes(d.sleep))), p7 = mean(prev7.map(d => sleepMinutes(d.sleep)));
  if (s7 && p7) {
    const diff = Math.round(s7 - p7);
    out.push({ ico: '☾', title: `Sleep ${diff >= 0 ? 'up' : 'down'} ${Math.abs(diff)} min a night`,
      body: `You averaged ${Math.floor(s7 / 60)}h ${Math.round(s7 % 60)}m this week vs ${Math.floor(p7 / 60)}h ${Math.round(p7 % 60)}m the week before.` });
  }
  const st7 = mean(last7.map(d => d.steps)), stp = mean(prev7.map(d => d.steps));
  if (st7 && stp) {
    const pct = Math.round((st7 / stp - 1) * 100);
    out.push({ ico: '⚑', title: `Steps ${pct >= 0 ? 'up' : 'down'} ${Math.abs(pct)}% week over week`,
      body: `${Math.round(st7).toLocaleString()} a day on average, vs ${Math.round(stp).toLocaleString()} the week before.` });
  }
  return out.slice(0, 4);
}

/** Scores for every day, each using only the history up to that day. */
export function computeAll(days) {
  return days.map((d, i) => {
    const base = baselines(days.slice(Math.max(0, i - 30), i + 1));
    const sleep = sleepScore(d.sleep, base);
    return { sleep, readiness: readinessScore(d, days[i - 1], base, sleep), drain: drainScore(d), base };
  });
}

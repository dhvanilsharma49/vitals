import { G } from './goals.js';
import { todayIso, now as clockNow } from './periods.js';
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

/* ---------- Strain (0–21, Whoop-style) ----------
 * 1. Heart-rate load (Banister TRIMP): each minute counts by how hard your heart works above resting,
 *    as a share of your heart-rate reserve x = (HR − resting) / (max − resting), weighted
 *    0.64·x·e^(1.92·x) so hard minutes count far more than easy ones. Minutes below 30% of
 *    reserve (sitting, desk work) don't count.
 * 2. Strain = 21 · ln(1 + load) / ln(1 + 700): logarithmic, so each point is harder to earn.
 * 3. Days without enough heart-rate data are estimated by a model fitted to your own days that do
 *    have it (steps, active calories and minutes → load). It refits on every load, so it improves
 *    as history grows.
 */
export const STRAIN_MAX = 21;
const LOAD_AT_21 = 700;
const RESERVE_FLOOR = 0.3;
export const strainFromLoad = (t) => (t == null ? null : Math.min(STRAIN_MAX, STRAIN_MAX * Math.log1p(t) / Math.log1p(LOAD_AT_21)));

/** Max heart rate: your setting if given, else learned from your highest readings. */
export function maxHeartRate(days) {
  if (G.maxHr >= 120) return { value: G.maxHr, source: 'setting' };
  const peaks = days.map(d => d.hr_peak).filter(v => v >= 100 && v <= 230).sort((a, b) => b - a);
  if (peaks.length < 7) return { value: 190, source: 'default' };
  // 3rd-highest day ignores one-off sensor spikes; floor because a light-training year never reaches true max.
  return { value: Math.round(clamp(peaks[2], 175, 215)), source: 'learned' };
}

/** Banister load and minutes per zone (zones are % of max HR: 50–60, 60–70, 70–80, 80–90, 90+). */
export function heartLoad(zones, rhr, hrMax) {
  if (!zones) return null;
  let load = 0, minutes = 0;
  const zoneMin = [0, 0, 0, 0, 0];
  for (const [band, m] of Object.entries(zones)) {
    const bpm = Number(band) + 2.5;
    minutes += m;
    const x = clamp((bpm - rhr) / (hrMax - rhr), 0, 1);
    if (x >= RESERVE_FLOOR) load += m * x * 0.64 * Math.exp(1.92 * x);
    const z = Math.floor((bpm / hrMax - 0.5) * 10);
    if (z >= 0) zoneMin[Math.min(4, z)] += m;
  }
  return { load, minutes, zoneMin };
}

/* Small ridge regression (closed form), used by both personal models. */
function ridge(X, y, lambda, prior = null) {
  const k = X[0].length;
  const A = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j && i > 0 ? lambda : 0)));
  const b = Array.from({ length: k }, (_, i) => (prior && i > 0 ? lambda * prior[i] : 0));
  X.forEach((x, n) => { for (let i = 0; i < k; i++) { b[i] += x[i] * y[n]; for (let j = 0; j < k; j++) A[i][j] += x[i] * x[j]; } });
  for (let c = 0; c < k; c++) { // Gaussian elimination with partial pivoting
    let p = c; for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = 0; r < k; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let j = c; j < k; j++) A[r][j] -= f * A[c][j]; b[r] -= f * b[c]; }
  }
  return b.map((v, i) => v / A[i][i]);
}
const activityFeatures = (d) => [1, (d.active_kcal || 0) / 100, (d.active_min || 0) / 10, (d.steps || 0) / 1000];

/** Model 1: estimate heart-rate load from activity, trained on your fully-worn days. */
function fitLoadModel(rows) {
  const train = rows.filter(r => r.measured && r.minutes >= 1080 && r.day.steps != null);
  if (train.length < 14) return null;
  const X = train.map(r => activityFeatures(r.day)), y = train.map(r => Math.log1p(r.load));
  const w = ridge(X, y, 2);
  if (!w) return null;
  const pred = X.map(x => x.reduce((s, v, i) => s + v * w[i], 0));
  const my = mean(y), ssTot = y.reduce((s, v) => s + (v - my) ** 2, 0), ssRes = y.reduce((s, v, i) => s + (v - pred[i]) ** 2, 0);
  return { w, n: train.length, r2: ssTot ? 1 - ssRes / ssTot : 0, predict: (d) => Math.max(0, Math.expm1(activityFeatures(d).reduce((s, v, i) => s + v * w[i], 0))) };
}

/** Model 2: how your next-morning HRV responds to strain (shrunk toward −1% per point until there's data). */
function fitRecoveryModel(days, strains, bases) {
  const pairs = [];
  for (let i = 0; i < days.length - 1; i++) {
    const s = strains[i]?.value, h = days[i + 1].hrv, b = bases[i + 1]?.hrv;
    if (s != null && h && b) pairs.push([s, h / b - 1]);
  }
  const PRIOR = -0.01;
  if (pairs.length < 10) return { slope: PRIOR, n: pairs.length, mean: mean(strains.map(s => s?.value).filter(v => v != null)) ?? 10, learned: false };
  const m = mean(pairs.map(p => p[0]));
  const w = ridge(pairs.map(p => [1, p[0] - m]), pairs.map(p => p[1]), 150, [0, PRIOR]);
  return { slope: clamp(w ? w[1] : PRIOR, -0.04, 0.01), n: pairs.length, mean: m, learned: true };
}

export function strainState(v) {
  if (v == null) return 'No data';
  if (v >= 18) return 'All out';
  if (v >= 14) return 'Strenuous';
  if (v >= 10) return 'Moderate';
  return 'Light';
}
export const fmtStrain = (v) => (v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1));

export function readinessScore(today, yStrain, base, sScore, recovery) {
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
  if (yStrain != null && recovery) {
    // Expected HRV change from yesterday's strain (learned from your history), in the same points as HRV.
    const c = clamp(recovery.slope * (yStrain - recovery.mean) * 120, -10, 10);
    s += c; parts.push({ name: 'Yesterday’s strain', delta: c });
  }
  // Without HRV, resting HR or sleep there's nothing to base readiness on.
  if (!parts.some(p => p.name !== 'Yesterday’s strain')) return { score: null, parts: [] };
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

/** Scores for every day, each using only the history up to that day (the two models use all of it). */
export const model = { hrMax: null, load: null, recovery: null };
export function computeAll(days) {
  const bases = days.map((_, i) => baselines(days.slice(Math.max(0, i - 30), i + 1)));
  const hrMax = maxHeartRate(days);
  const today = todayIso(), now = clockNow();
  const rows = days.map((d, i) => {
    const rhr = d.resting_hr || bases[i].rhr || 60;
    const h = heartLoad(d.hr_zones, rhr, hrMax.value);
    const dayMinutes = d.date === today ? now.getHours() * 60 + now.getMinutes() : 1440;
    // "Measured" when the watch was worn for most of the day so far.
    return { day: d, ...(h || { load: null, minutes: 0, zoneMin: null }), measured: !!h && h.minutes >= 0.6 * dayMinutes };
  });
  const loadModel = fitLoadModel(rows);
  const strains = rows.map(r => {
    const d = r.day;
    const hasActivity = d.steps != null || d.active_kcal != null || d.active_min != null;
    if (r.measured) return { value: strainFromLoad(r.load), estimated: false, zoneMin: r.zoneMin, minutes: r.minutes };
    if (!hasActivity && r.load == null) return { value: null };
    // Not worn enough: estimate from activity, never below what the heart-rate data already shows.
    const est = loadModel ? loadModel.predict(d)
      : ((d.active_kcal || 0) / 10 + (d.active_min || 0) * 1.2 + (d.steps || 0) / 500) * 0.6;
    return { value: strainFromLoad(Math.max(r.load || 0, est)), estimated: true, zoneMin: r.zoneMin, minutes: r.minutes };
  });
  const recovery = fitRecoveryModel(days, strains, bases);
  Object.assign(model, { hrMax, load: loadModel && { n: loadModel.n, r2: loadModel.r2 }, recovery });
  return days.map((d, i) => {
    const sleep = sleepScore(d.sleep, bases[i]);
    return { sleep, readiness: readinessScore(d, strains[i - 1]?.value ?? null, bases[i], sleep, recovery), strain: strains[i], base: bases[i] };
  });
}

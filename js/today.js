// Logic for the Today view: how last night compares with your own previous 30 days, and what to do about it.
// No page code here, so it can be tested on its own. These are simple rules, not medical advice.
import { sleepMinutes, sleepScore } from './scores.js';
import { addDays } from './periods.js';

export const BASELINE_DAYS = 30;
export const MIN_BASELINE = 14;   // fewer days with data than this and there is no "normal" to compare with
export const TREND_DAYS = 14;

/** When a signal counts as "off". Shown on the page, so what you read is what runs. */
export const RULES = { sleepShortMin: 60, hrvBelow: 0.10, rhrAbove: 5 };

export const METRICS = {
  sleep: { label: 'Sleep', get: (d) => sleepMinutes(d.sleep) || null, offset: 0 },
  hrv: { label: 'HRV', get: (d) => d.hrv || null, offset: 0 },
  rhr: { label: 'Resting heart rate', get: (d) => d.resting_hr || null, offset: 0 },
  // Today's steps are still adding up, so activity compares the last full day.
  steps: { label: 'Steps yesterday', get: (d) => d.steps ?? null, offset: -1 },
};

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

/** One metric: its value, your normal, and the last 14 days. Days with no data stay null; nothing is filled in. */
export function compare(byDate, key, today) {
  const { get, offset } = METRICS[key];
  const date = addDays(today, offset);
  const at = (d) => { const day = byDate.get(d); return day ? get(day) : null; };
  const past = [];
  for (let k = BASELINE_DAYS; k >= 1; k--) { const v = at(addDays(date, -k)); if (v != null) past.push(v); }
  const base = past.length >= MIN_BASELINE ? Math.round(mean(past)) : null;
  const value = at(date);
  // If the day's value is missing, find the latest earlier one so the page can show it, clearly dated.
  let last = null;
  if (value == null) {
    for (let k = 1; k <= BASELINE_DAYS && !last; k++) { const d = addDays(date, -k), v = at(d); if (v != null) last = { date: d, value: v }; }
  }
  const trend = Array.from({ length: TREND_DAYS }, (_, i) => { const d = addDays(date, i - TREND_DAYS + 1); return { date: d, value: at(d) }; });
  return { key, date, value, base, baseDays: past.length, diff: value != null && base != null ? value - base : null, last, trend };
}

/** The three recovery checks. `off` is null when there is nothing to judge. */
export function checks(m) {
  const one = (c, limit, isOff) => ({ key: c.key, limit, off: c.value == null || c.base == null ? null : isOff(c.value, limit) });
  return [
    one(m.sleep, m.sleep.base == null ? null : m.sleep.base - RULES.sleepShortMin, (v, l) => v <= l),
    one(m.hrv, m.hrv.base == null ? null : m.hrv.base * (1 - RULES.hrvBelow), (v, l) => v <= l),
    one(m.rhr, m.rhr.base == null ? null : m.rhr.base + RULES.rhrAbove, (v, l) => v >= l),
  ];
}

const PHRASE = { sleep: 'you slept less than usual', hrv: 'your HRV is below your normal', rhr: 'your resting heart rate is up' };
const NAME = { sleep: 'sleep', hrv: 'HRV', rhr: 'resting heart rate' };
export const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** One plain sentence plus the advice, from how many checks are off. */
export function judge(m) {
  const all = checks(m);
  const usable = all.filter(c => c.off != null);
  const off = usable.filter(c => c.off);
  const skipped = all.filter(c => c.off == null).map(c => ({
    key: c.key, name: NAME[c.key], why: m[c.key].value == null ? 'no reading yet' : `needs ${MIN_BASELINE} days of history, has ${m[c.key].baseDays}`,
  }));
  const out = { checks: all, usable: usable.length, off: off.length, skipped };

  if (usable.length < 2) {
    return { ...out, level: 'unknown', headline: 'There isn’t enough data to judge how you’re doing today.',
      advice: 'No advice yet', detail: `This needs at least 2 of sleep, HRV and resting heart rate. ${cap(list(skipped.map(s => `${s.name}: ${s.why}`)))}.` };
  }
  const missing = skipped.length ? ` This leaves out ${list(skipped.map(s => s.name))}.` : '';
  if (off.length >= 2) {
    return { ...out, level: 'rest', headline: `Take it easy today: ${list(off.map(c => PHRASE[c.key]))}.`,
      advice: 'Rest or very light activity', detail: `${off.length} signals are off. A walk or stretching is plenty.${missing}` };
  }
  if (off.length === 1) {
    return { ...out, level: 'moderate', headline: `Go a bit easier today: ${PHRASE[off[0].key]}.`,
      advice: 'Keep it moderate', detail: `1 signal is off. Train if you like, but skip the hardest efforts.${missing}` };
  }
  return { ...out, level: 'normal', headline: `You look ready for a normal day: nothing in your ${list(usable.map(c => NAME[c.key]))} is off.`,
    advice: 'Normal training is fine', detail: `No signals are off.${missing}` };
}

/** How the app's existing readiness score was built, line by line. Null when HRV or its normal is missing. */
export function readinessBreakdown({ day, score, base, sleepGoalHours, yStrain, recovery, metrics }) {
  if (!day || score?.score == null || metrics.hrv.value == null || metrics.hrv.base == null) return null;
  const delta = (name) => score.parts.find(p => p.name === name)?.delta;
  const sScore = sleepScore(day.sleep, base);
  const days = (c) => (c.baseDays < MIN_BASELINE ? ` (normal from only ${c.baseDays} days)` : '');
  const rows = [
    { name: 'HRV', delta: delta('HRV'), how: `${day.hrv} ms against a normal of ${Math.round(base.hrv)} ms. (today ÷ normal − 1) × 120, limited to ±25.` },
    { name: 'Resting HR', delta: delta('Resting HR'), how: day.resting_hr && base.rhr
      ? `${day.resting_hr} bpm against ${Math.round(base.rhr)} bpm${days(metrics.rhr)}. (normal − today) × 2.5, limited to ±15.` : 'No reading today, so not counted.' },
    { name: 'Sleep', delta: delta('Sleep'), how: sScore != null
      ? `Sleep score ${sScore}, measured against your ${sleepGoalHours} h goal. (score − 70) × 0.5, limited to ±15.` : 'No sleep recorded, so not counted.' },
    { name: 'Yesterday’s strain', delta: delta('Yesterday’s strain'), how: yStrain?.value != null && recovery
      ? `Strain ${yStrain.value.toFixed(1)}${yStrain.estimated ? ' (estimated from activity)' : ''} against your usual ${recovery.mean.toFixed(1)}, times how your HRV ${recovery.learned ? 'has responded to strain' : 'is assumed to respond to strain (not enough nights to learn yet)'}. Limited to ±10.`
      : 'No strain figure for yesterday, so not counted.' },
  ];
  return { score: score.score, start: 55, rows };
}

/** Is what's on screen current? Times are Date objects or null. */
export function freshness({ now, lastSync, lastReading, error }) {
  const problems = [];
  if (/^reconnect_required/.test(error || '')) problems.push('Google needs you to sign in again, so nothing new is arriving.');
  if (lastSync && now - lastSync > 60 * 60000) problems.push('The last sync was over an hour ago.');
  if (!lastReading) problems.push('No heart-rate readings have arrived today. Yesterday’s totals may be incomplete too. Opening the Fitbit app syncs the watch.');
  else if (now - lastReading > 3 * 3600000) problems.push('The newest heart-rate reading is over 3 hours old, so the watch may not have synced.');
  return problems;
}

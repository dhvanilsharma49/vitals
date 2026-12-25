// Logic for the Training view: your logged workouts by week, month and activity. No page code here.
import { iso, addDays, bounds, dates } from './periods.js';

export const KINDS = ['Strength', 'Walk', 'Run', 'Ride', 'Other'];
const KIND = { STRENGTH_TRAINING: 'Strength', WALKING: 'Walk', POWER_WALKING: 'Walk', RUNNING: 'Run', TREADMILL: 'Run', BIKING: 'Ride' };
export const PRIOR_WEEKS = 4;
const SPLIT_DAYS = 90;

/** Stored rows ({ts, end_ts, data}) to sessions, oldest first. Identical entries are counted once;
 *  entries that only overlap are kept and marked, because we can't know which one is right. */
export function sessions(rows) {
  const seen = new Set(), out = [];
  for (const r of [...rows].sort((a, b) => new Date(a.ts) - new Date(b.ts))) {
    const d = r.data || {}, start = new Date(r.ts), end = r.end_ts ? new Date(r.end_ts) : null;
    const secs = d.active_sec ?? (end ? (end - start) / 1000 : 0);
    const key = [+start, d.type, secs, d.kcal].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    const prev = out[out.length - 1];
    out.push({
      start, end, date: iso(start), kind: KIND[d.type] || 'Other', name: d.name || 'Workout',
      min: Math.round(secs / 60), kcal: d.kcal ?? null, distanceM: d.distance_m || null, hr: d.avg_hr ?? null,
      overlaps: !!(prev?.end && prev.kind === (KIND[d.type] || 'Other') && start < prev.end),
    });
  }
  return out;
}

export const totals = (list) => ({ count: list.length, min: list.reduce((s, x) => s + x.min, 0), strength: list.filter(x => x.kind === 'Strength').length });
const between = (list, from, to) => list.filter(x => x.date >= from && x.date <= to);

/** This week so far against the same weekdays of earlier weeks, so a Tuesday isn't compared with a full week. */
export function weekCompare(list, today) {
  const { start } = bounds('week', today);
  const offset = dates(start, today).length - 1;
  const now = totals(between(list, start, today));
  const first = list[0]?.date;
  const prior = [];
  for (let k = 1; k <= PRIOR_WEEKS; k++) {
    const s = addDays(start, -7 * k);
    if (first && s >= first) prior.push(totals(between(list, s, addDays(s, offset))));
  }
  if (prior.length < 2) return { start, now, usual: null, weeks: prior.length, verdict: null };
  const avg = (key) => prior.reduce((s, w) => s + w[key], 0) / prior.length;
  const usual = { count: avg('count'), min: Math.round(avg('min')), strength: avg('strength') };
  const verdict = now.min > usual.min * 1.15 ? 'more' : now.min < usual.min * 0.85 ? 'less' : 'about';
  return { start, now, usual, weeks: prior.length, verdict };
}

/** Active minutes for each of the last `n` weeks (Monday start). Weeks before your first workout are null. */
export function weekly(list, today, n = 12) {
  const { start } = bounds('week', today), first = list[0]?.date;
  return Array.from({ length: n }, (_, i) => {
    const s = addDays(start, -7 * (n - 1 - i)), e = addDays(s, 6);
    return { start: s, ...(first && e >= first ? totals(between(list, s, e)) : { count: null, min: null, strength: null }) };
  });
}

/** Minutes by activity over the last 90 days. */
export function split(list, today) {
  const recent = between(list, addDays(today, -(SPLIT_DAYS - 1)), today);
  const all = totals(recent).min;
  return KINDS.map(kind => { const t = totals(recent.filter(x => x.kind === kind)); return { kind, ...t, share: all ? t.min / all : 0 }; })
    .filter(x => x.count).sort((a, b) => b.min - a.min);
}

/** Calendar weeks covering the month of `anchor`; null outside the month. */
export function monthGrid(list, anchor) {
  const { start, end } = bounds('month', anchor);
  const lead = dates(bounds('week', start).start, start).length - 1;
  const cells = [...Array(lead).fill(null), ...dates(start, end).map(date => ({ date, list: list.filter(x => x.date === date) }))];
  while (cells.length % 7) cells.push(null);
  return cells;
}

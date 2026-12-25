// VO2 max and blood oxygen: turning stored records into one value per day. No page code here.
export const KINDS = ['vo2_max', 'spo2'];
const LEVEL = { POOR: 'Poor', FAIR: 'Fair', AVERAGE: 'Average', GOOD: 'Good', VERY_GOOD: 'Very good', EXCELLENT: 'Excellent' };

/** One point per calendar day, oldest first. Days without a reading are simply absent. */
export function series(rows, kind) {
  const byDate = new Map();
  for (const r of rows) {
    if (r.kind !== kind) continue;
    const d = r.data || {}, value = kind === 'vo2_max' ? d.vo2_max : d.avg_pct;
    if (!d.date || !(value > 0)) continue;
    byDate.set(d.date, { date: d.date, value, level: LEVEL[d.level] || null, low: d.low_pct ?? null, high: d.high_pct ?? null });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** What to show for a span: the points inside it, and the latest reading on or before its last day. */
export function pick(points, start, end) {
  const upTo = points.filter(p => p.date <= end);
  return { points: upTo.filter(p => p.date >= start), latest: upTo[upTo.length - 1] || null };
}

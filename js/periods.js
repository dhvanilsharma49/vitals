// Calendar helpers for Day / Week / Month / Year navigation. Dates are local 'YYYY-MM-DD' strings.
export const iso = (d) => d.toLocaleDateString('en-CA');
export const parse = (s) => new Date(s + 'T12:00');
export const todayIso = () => iso(new Date());

export function addDays(s, n) { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); }

export function bounds(period, anchor) {
  const d = parse(anchor);
  if (period === 'day') return { start: anchor, end: anchor };
  if (period === 'week') {
    const dow = (d.getDay() + 6) % 7; // Monday = 0
    const start = addDays(anchor, -dow);
    return { start, end: addDays(start, 6) };
  }
  if (period === 'month') {
    const s = new Date(d.getFullYear(), d.getMonth(), 1, 12);
    const e = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12);
    return { start: iso(s), end: iso(e) };
  }
  return { start: `${d.getFullYear()}-01-01`, end: `${d.getFullYear()}-12-31` };
}

export function shift(period, anchor, dir) {
  if (period === 'day') return addDays(anchor, dir);
  if (period === 'week') return addDays(anchor, 7 * dir);
  const d = parse(anchor);
  if (period === 'month') return iso(new Date(d.getFullYear(), d.getMonth() + dir, 1, 12));
  return iso(new Date(d.getFullYear() + dir, 0, 1, 12));
}

export function label(period, anchor) {
  const { start, end } = bounds(period, anchor);
  const s = parse(start), e = parse(end);
  const today = todayIso();
  if (period === 'day') {
    if (anchor === today) return 'Today';
    if (anchor === addDays(today, -1)) return 'Yesterday';
    return s.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: s.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });
  }
  if (period === 'week') {
    if (start <= today && today <= end) return 'This week';
    const sameMonth = s.getMonth() === e.getMonth();
    return `${s.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${e.toLocaleDateString([], sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
  }
  if (period === 'month') return s.toLocaleDateString([], { month: 'long', year: 'numeric' });
  return String(s.getFullYear());
}

/** Every date in [start, end] inclusive. */
export function dates(start, end) {
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

export const mean = (a) => { const v = a.filter(x => x != null && !Number.isNaN(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
export const sum = (a) => a.reduce((s, x) => s + (x || 0), 0);

// Activity / Sleep / Heart / Recovery tabs for any Day, Week, Month or Year.
import * as C from './charts.js';
import * as S from './scores.js';
import { bounds, shift, dates, parse, todayIso, now, mean, sum } from './periods.js';
import { G } from './goals.js';
import * as H from './headline.js';
import { heroHtml } from './hero.js';
import { renderMeasures } from './measures-view.js';

const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const hourLabel = (h) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);
const hm = (min) => (min == null ? '–' : `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`);
const hrs = (v) => (v == null ? '–' : `${Math.round(v * 10) / 10}h`);
const fmtDate = (d, o) => parse(d).toLocaleDateString([], o);
const PERIOD_WORD = { day: 'day', week: 'week', month: 'month', year: 'year' };

// Bedtime as minutes after 18:00 so averages across midnight work.
const bedMin = (t) => { const d = new Date(t); let m = d.getHours() * 60 + d.getMinutes() - 1080; if (m < 0) m += 1440; return m; };
const wakeMin = (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
const clock = (m) => { if (m == null) return '–'; const t = new Date(2000, 0, 1, 18, 0); t.setMinutes(t.getMinutes() + Math.round(m)); return time(t); };
const clockFromMidnight = (m) => (m == null ? '–' : time(new Date(2000, 0, 1, 0, Math.round(m))));

/* ---------- Row building ---------- */
function rowsFor(ctx, start, end) {
  const today = todayIso();
  return dates(start, end).filter(d => d <= today).map(date => {
    const i = ctx.idx.get(date);
    return { date, day: i != null ? ctx.data.days[i] : null, sc: i != null ? ctx.scores[i] : null };
  });
}
function monthBuckets(ctx, year) {
  const today = todayIso();
  return Array.from({ length: 12 }, (_, m) => {
    const anchor = `${year}-${String(m + 1).padStart(2, '0')}-01`;
    const { start, end } = bounds('month', anchor);
    return { anchor, label: fmtDate(anchor, { month: 'narrow' }), name: fmtDate(anchor, { month: 'long' }), future: start > today, rows: rowsFor(ctx, start, end) };
  });
}

const val = (rows, f) => rows.map(r => (r.day ? f(r) : null));
const avg = (rows, f) => mean(val(rows, f));

function delta(cur, prev, { unit = '', lowerIsBetter = false, period, digits = 0 } = {}) {
  if (cur == null || prev == null) return { text: '&nbsp;' };
  const d = cur - prev;
  const r = Math.round(d * 10 ** digits) / 10 ** digits;
  if (r === 0) return { text: `Same as last ${PERIOD_WORD[period]}` };
  const good = lowerIsBetter ? d < 0 : d > 0;
  return { text: `${r > 0 ? '+' : ''}${r.toLocaleString()}${unit} vs last ${PERIOD_WORD[period]}`, good };
}

function tile(label, value, unit = '', { sub = '&nbsp;', good, goal, raw } = {}) {
  const meter = goal ? `<div class="meter" style="background:color-mix(in srgb, var(--series-1) 18%, transparent)"><span style="width:${Math.min(100, (raw ?? 0) / goal * 100)}%;background:var(--series-1)"></span></div>` : '';
  return `<div class="tile"><div class="label">${label}</div><div class="value">${value}<span class="unit">${unit}</span></div>
    <div class="delta ${good ? 'good' : ''}">${sub}</div>${meter}</div>`;
}

function card(id, title, { span = 12, h = 240, sub = '', extra = '' } = {}) {
  return `<section class="card span-${span}"><div class="card-head"><h2>${title}</h2><span class="subtle">${sub}</span></div>
    <div class="chart" id="${id}" style="--h:${h}px"></div>${extra}
    <details class="table-view" id="${id}-table"><summary>View as table</summary></details></section>`;
}

const tipHtml = (head, rows) => `<div class="t-h">${head}</div>` + rows.map(([color, v, unit]) =>
  `<div class="t-row">${color ? `<i style="background:${color}"></i>` : ''}<b>${v}</b>&nbsp;${unit}</div>`).join('');

/* ---------- Generic period column chart ---------- */
// Draw a per-day (week/month) or per-month (year) column chart of one metric.
function periodColumns(ctx, el, { period, rows, months, f, unit, color, ref, yFormat, digits = 0 }) {
  const fmtV = (v) => (v == null ? '–' : yFormat ? yFormat(v) : C.fmt(Math.round(v * 10 ** digits) / 10 ** digits));
  let data, onPick, tickEvery = 1, headers, tableRows;
  if (period === 'year') {
    data = months.map(mb => {
      const v = mb.future ? null : avg(mb.rows, f);
      return { label: mb.label, value: v, tip: tipHtml(mb.name + (v != null ? ' · daily avg' : ''), [[color, fmtV(v), unit]]) };
    });
    onPick = (i) => ctx.go({ period: 'month', date: months[i].anchor });
    headers = ['Month', `Daily avg ${unit}`]; tableRows = months.map((mb, i) => [mb.name, fmtV(data[i].value)]);
  } else {
    const all = dates(...Object.values(bounds(period, rows[0]?.date || todayIso())));
    const byDate = Object.fromEntries(rows.map(r => [r.date, r]));
    data = all.map(d => {
      const r = byDate[d];
      const v = r && r.day ? f(r) : null;
      return { label: period === 'week' ? fmtDate(d, { weekday: 'short' }) : String(parse(d).getDate()), value: v,
        tip: tipHtml(fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' }), [[color, fmtV(v), unit]]) };
    });
    tickEvery = period === 'month' ? (innerWidth < 640 ? 7 : 5) : 1;
    onPick = (i) => all[i] <= todayIso() && ctx.go({ period: 'day', date: all[i] });
    headers = ['Date', unit]; tableRows = all.filter(d => byDate[d]).map((d, i) => [fmtDate(d, { month: 'short', day: 'numeric' }), fmtV(data[all.indexOf(d)].value)]);
  }
  // Mark the current day or month so "now" is easy to find.
  const hi = period === 'year' ? months.findIndex(m => todayIso().startsWith(m.anchor.slice(0, 7)))
    : dates(...Object.values(bounds(period, rows[0]?.date || todayIso()))).indexOf(todayIso());
  C.columns(el, data, { color, ref, onPick, tickEvery, yFormat, highlight: hi >= 0 ? hi : undefined, valueLabel: false, label: unit });
  C.table(document.getElementById(el.id + '-table'), headers, tableRows);
}

/* ---------- Tabs ---------- */
const TABS = {};

TABS.activity = {
  title: 'Activity',
  async day(ctx, date, root) {
    const r = rowsFor(ctx, date, date)[0];
    const d = r.day || {};
    const intra = await ctx.source.intraday(date);
    const isToday = date === todayIso();
    root.innerHTML = `<section class="tiles tiles-4 span-12">${[
      tile('Steps', C.fmt(d.steps), '', { goal: G.steps, raw: d.steps, sub: d.steps != null ? `${Math.round(d.steps / G.steps * 100)}% of goal` : 'No data' }),
      tile('Active calories', C.fmt(d.active_kcal), 'kcal', { goal: G.kcal, raw: d.active_kcal, sub: `Goal ${G.kcal}${G.kcalAuto ? ' · auto' : ''}` }),
      tile('Active minutes', C.fmt(d.active_min), 'min', { goal: G.activeMin, raw: d.active_min, sub: `Goal ${G.activeMin}` }),
      tile('Strain', S.fmtStrain(r.sc?.strain?.value), '/21', { sub: S.strainState(r.sc?.strain?.value) + (r.sc?.strain?.estimated ? ' · est.' : '') }),
    ].join('')}</section>` + card('a-hour', 'Steps by hour', { sub: isToday ? 'so far today' : '', h: 260 });
    const color = C.css('--series-1');
    C.columns(document.getElementById('a-hour'), intra.stepsByHour.map((v, h) => ({ label: hourLabel(h), value: v,
      tip: tipHtml(`${hourLabel(h)}–${hourLabel((h + 1) % 24)}`, [[color, C.fmt(v), 'steps']]) })),
      { color, tickEvery: innerWidth < 640 ? 6 : 3, highlight: isToday ? now().getHours() : undefined, label: 'Steps by hour' });
    C.table(document.getElementById('a-hour-table'), ['Hour', 'Steps'], intra.stepsByHour.map((v, h) => [hourLabel(h), C.fmt(v)]));
  },
  range(ctx, period, date, root, prevRows, rows, months) {
    const days = rows.filter(r => r.day && r.day.steps != null);
    const goalDays = days.filter(r => r.day.steps >= G.steps).length;
    const a = avg(rows, r => r.day.steps), p = avg(prevRows, r => r.day.steps);
    const dl = delta(a, p, { period, unit: '' });
    root.innerHTML = `<section class="tiles tiles-4 span-12">${[
      tile('Avg steps / day', C.fmt(a), '', { sub: dl.text, good: dl.good }),
      tile('Total steps', C.fmt(sum(val(rows, r => r.day.steps))), ''),
      tile('Avg active calories', C.fmt(avg(rows, r => r.day.active_kcal)), 'kcal', (x => ({ sub: x.text, good: x.good }))(delta(avg(rows, r => r.day.active_kcal), avg(prevRows, r => r.day.active_kcal), { period }))),
      tile('Goal reached', `${goalDays}`, `/ ${days.length} days`, { sub: `${C.fmt(G.steps)} steps` }),
    ].join('')}</section>`
      + card('a-steps', period === 'year' ? 'Steps · daily average by month' : 'Steps per day', { h: 260, sub: 'Tap a bar to open it' })
      + card('a-kcal', 'Active calories', { span: 6, h: 180 })
      + card('a-min', 'Active minutes', { span: 6, h: 180 });
    const color = C.css('--series-1');
    const base = { period, rows, months, color };
    periodColumns(ctx, document.getElementById('a-steps'), { ...base, f: r => r.day.steps, unit: 'steps', ref: { value: G.steps, label: 'Goal' } });
    periodColumns(ctx, document.getElementById('a-kcal'), { ...base, f: r => r.day.active_kcal, unit: 'kcal', ref: { value: G.kcal, label: 'Goal' } });
    periodColumns(ctx, document.getElementById('a-min'), { ...base, f: r => r.day.active_min, unit: 'min', ref: { value: G.activeMin, label: 'Goal' } });
  },
};

TABS.sleep = {
  title: 'Sleep',
  async day(ctx, date, root) {
    const r = rowsFor(ctx, date, date)[0];
    const sl = r.day?.sleep;
    const m = S.stageMinutes(sl);
    const st = S.sleepState(r.sc?.sleep);
    root.innerHTML = `<section class="tiles tiles-4 span-12">${[
      tile('Sleep score', r.sc?.sleep ?? '–', '', { sub: st.word }),
      tile('Time asleep', sl ? hm(S.sleepMinutes(sl)) : '–', ''),
      tile('Bedtime', sl ? time(sl.start) : '–', ''),
      tile('Woke up', sl ? time(sl.end) : '–', ''),
    ].join('')}</section>` + (sl
      ? card('s-hyp', 'Sleep stages', { h: 190, sub: `${time(sl.start)} – ${time(sl.end)}`, extra: '<div class="split" id="s-split"></div>' })
      : `<section class="card span-12"><p class="subtle">No sleep recorded for the night before ${fmtDate(date, { weekday: 'long', month: 'short', day: 'numeric' })}.</p></section>`);
    if (!sl) return;
    C.hypnogram(document.getElementById('s-hyp'), sl.stages, { timeFormat: time });
    C.segmented(document.getElementById('s-split'), C.STAGES.map(s => ({ ...s, value: m[s.key], display: hm(m[s.key]) })));
    C.table(document.getElementById('s-hyp-table'), ['Stage', 'Start', 'End', 'Minutes'],
      sl.stages.map(x => [C.STAGES.find(s => s.key === x.stage)?.name, time(x.start), time(x.end), Math.round((x.end - x.start) / 60000)]));
  },
  range(ctx, period, date, root, prevRows, rows, months) {
    const asleep = r => (r.day.sleep ? S.sleepMinutes(r.day.sleep) : null);
    const a = avg(rows, asleep), p = avg(prevRows, asleep);
    const dl = delta(a, p, { period, unit: ' min' });
    const sc = avg(rows, r => r.sc?.sleep), psc = avg(prevRows, r => r.sc?.sleep);
    const dsc = delta(sc, psc, { period });
    root.innerHTML = `<section class="tiles tiles-4 span-12">${[
      tile('Avg time asleep', hm(a), '', { sub: dl.text, good: dl.good }),
      tile('Avg sleep score', sc == null ? '–' : Math.round(sc), '', { sub: dsc.text, good: dsc.good }),
      tile('Avg bedtime', clock(avg(rows, r => r.day.sleep && bedMin(r.day.sleep.start))), ''),
      tile('Avg wake time', clockFromMidnight(avg(rows, r => r.day.sleep && wakeMin(r.day.sleep.end))), ''),
    ].join('')}</section>`
      + card('s-stages', period === 'year' ? 'Sleep stages · nightly average by month' : 'Sleep stages per night', { h: 260, sub: 'Tap a bar to open it', extra: '<div class="legend" id="s-legend"></div>' })
      + card('s-score', 'Sleep score', { h: 180 });

    // Stacked columns, deepest stage at the base; hours on the axis.
    const order = ['deep', 'light', 'rem', 'awake'];
    const stage = k => C.STAGES.find(s => s.key === k);
    const partsFor = (mins) => order.map(k => ({ value: mins ? mins[k] / 60 : 0, color: C.css(stage(k).var) }));
    const tipFor = (head, mins) => tipHtml(head, mins ? order.slice().reverse().map(k => [C.css(stage(k).var), hm(mins[k]), stage(k).name]) : [['', 'No data', '']]);
    let data, onPick, tickEvery = 1, tableRows;
    if (period === 'year') {
      data = months.map(mb => {
        const nights = mb.rows.filter(r => r.day?.sleep);
        const mins = nights.length ? Object.fromEntries(order.map(k => [k, mean(nights.map(r => S.stageMinutes(r.day.sleep)[k]))])) : null;
        return { label: mb.label, parts: partsFor(mins), tip: tipFor(mb.name + ' · nightly avg', mins), mins, name: mb.name };
      });
      onPick = i => ctx.go({ period: 'month', date: months[i].anchor });
    } else {
      const all = dates(...Object.values(bounds(period, date)));
      const byDate = Object.fromEntries(rows.map(r => [r.date, r]));
      data = all.map(d => {
        const sl = byDate[d]?.day?.sleep;
        const mins = sl ? S.stageMinutes(sl) : null;
        return { label: period === 'week' ? fmtDate(d, { weekday: 'short' }) : String(parse(d).getDate()), parts: partsFor(mins),
          tip: tipFor(fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' }), mins), mins, name: fmtDate(d, { month: 'short', day: 'numeric' }) };
      });
      tickEvery = period === 'month' ? (innerWidth < 640 ? 7 : 5) : 1;
      onPick = i => all[i] <= todayIso() && ctx.go({ period: 'day', date: all[i] });
    }
    C.columns(document.getElementById('s-stages'), data, { onPick, tickEvery, yFormat: v => `${Math.round(v * 10) / 10}h`, ref: { value: G.sleepHours, label: 'Goal' }, label: 'Sleep stages', valueLabel: false });
    document.getElementById('s-legend').innerHTML = order.slice().reverse().map(k => `<span><i style="background:${C.css(stage(k).var)}"></i>${stage(k).name}</span>`).join('');
    tableRows = data.filter(d => d.mins).map(d => [d.name, ...['deep', 'light', 'rem', 'awake'].map(k => hm(d.mins[k]))]);
    C.table(document.getElementById('s-stages-table'), ['Night', 'Deep', 'Light', 'REM', 'Awake'], tableRows);
    periodColumns(ctx, document.getElementById('s-score'), { period, rows, months, color: C.css('--series-1'), f: r => r.sc?.sleep, unit: 'score' });
  },
};

TABS.heart = {
  title: 'Heart',
  async day(ctx, date, root) {
    const r = rowsFor(ctx, date, date)[0];
    const d = r.day || {};
    const intra = await ctx.source.intraday(date);
    const ys = intra.hr.map(p => p.y);
    const base = r.sc?.base || {};
    const rd = delta(d.resting_hr, base.rhr, { lowerIsBetter: true, unit: ' bpm' });
    const hd = delta(d.hrv, base.hrv, { unit: ' ms' });
    const vsAvg = (x) => x.text.replace(/vs last .*/, 'vs 30-day avg');
    root.innerHTML = `<section class="tiles tiles-4 span-12">${[
      tile('Resting HR', d.resting_hr ?? '–', 'bpm', { sub: vsAvg(rd), good: rd.good }),
      tile('HRV', d.hrv ?? '–', 'ms', { sub: vsAvg(hd), good: hd.good }),
      tile('Lowest', ys.length ? Math.min(...ys) : '–', 'bpm'),
      tile('Highest', ys.length ? Math.max(...ys) : '–', 'bpm'),
    ].join('')}</section>` + card('h-day', 'Heart rate', { h: 280 });
    C.line(document.getElementById('h-day'), intra.hr, { color: C.css('--series-1'), unit: 'bpm', xFormat: time, label: 'Heart rate',
      refs: d.resting_hr ? [{ value: d.resting_hr, label: 'Resting' }] : [] });
    C.table(document.getElementById('h-day-table'), ['Time', 'bpm'], intra.hr.map(p => [time(p.x), p.y]));
  },
  range(ctx, period, date, root, prevRows, rows, months) {
    const rhr = avg(rows, r => r.day.resting_hr), hrv = avg(rows, r => r.day.hrv);
    const dr = delta(rhr, avg(prevRows, r => r.day.resting_hr), { period, unit: ' bpm', lowerIsBetter: true, digits: 1 });
    const dh = delta(hrv, avg(prevRows, r => r.day.hrv), { period, unit: ' ms', digits: 1 });
    const rhrVals = val(rows, r => r.day.resting_hr).filter(v => v != null), hrvVals = val(rows, r => r.day.hrv).filter(v => v != null);
    root.innerHTML = `<section class="tiles tiles-4 span-12">${[
      tile('Avg resting HR', rhr == null ? '–' : Math.round(rhr), 'bpm', { sub: dr.text, good: dr.good }),
      tile('Avg HRV', hrv == null ? '–' : Math.round(hrv), 'ms', { sub: dh.text, good: dh.good }),
      tile('Lowest resting HR', rhrVals.length ? Math.min(...rhrVals) : '–', 'bpm'),
      tile('Highest HRV', hrvVals.length ? Math.max(...hrvVals) : '–', 'ms'),
    ].join('')}</section>` + card('h-rhr', 'Resting heart rate', { span: 6, h: 220, sub: 'bpm · tap a point to open it' }) + card('h-hrv', 'HRV', { span: 6, h: 220, sub: 'ms · tap a point to open it' });
    const color = C.css('--series-1');
    // Separate charts on their own scales: never a dual axis.
    for (const [id, key, unit] of [['h-rhr', 'resting_hr', 'bpm'], ['h-hrv', 'hrv', 'ms']]) {
      let pts, onPick, xFormat, tipFormat, table;
      if (period === 'year') {
        pts = months.filter(mb => !mb.future).map(mb => ({ x: parse(mb.anchor), y: avg(mb.rows, r => r.day[key]), anchor: mb.anchor })).filter(p => p.y != null).map(p => ({ ...p, y: Math.round(p.y * 10) / 10 }));
        xFormat = t => new Date(t).toLocaleDateString([], { month: 'short' });
        tipFormat = t => new Date(t).toLocaleDateString([], { month: 'long' }) + ' · avg';
        onPick = p => ctx.go({ period: 'month', date: p.anchor });
        table = pts.map(p => [tipFormat(+p.x).replace(' · avg', ''), p.y]);
      } else {
        pts = rows.filter(r => r.day?.[key] != null).map(r => ({ x: parse(r.date), y: r.day[key], date: r.date }));
        xFormat = t => new Date(t).toLocaleDateString([], period === 'week' ? { weekday: 'short' } : { month: 'short', day: 'numeric' });
        tipFormat = t => new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
        onPick = p => ctx.go({ period: 'day', date: p.date });
        table = pts.map(p => [tipFormat(+p.x), p.y]);
      }
      C.line(document.getElementById(id), pts, { color, unit, xFormat, tipFormat, onPick, label: id });
      C.table(document.getElementById(id + '-table'), ['Date', unit], table);
    }
  },
};

TABS.recovery = {
  title: 'Recovery',
  async day(ctx, date, root) {
    const r = rowsFor(ctx, date, date)[0];
    const rd = r.sc?.readiness || { score: null, parts: [] };
    const rs = S.readinessState(rd.score);
    const i = ctx.idx.get(date);
    root.innerHTML = `<section class="tiles tiles-4 span-12">${[
      tile('Readiness', rd.score ?? '–', '', { sub: rs.word }),
      tile('Strain', S.fmtStrain(r.sc?.strain?.value), '/21', { sub: S.strainState(r.sc?.strain?.value) + (r.sc?.strain?.estimated ? ' · est.' : '') }),
      tile('Sleep score', r.sc?.sleep ?? '–', '', { sub: S.sleepState(r.sc?.sleep).word }),
      tile('HRV', r.day?.hrv ?? '–', 'ms', { sub: r.sc?.base?.hrv ? `30-day avg ${Math.round(r.sc.base.hrv)} ms` : '&nbsp;' }),
    ].join('')}</section>
    <section class="card span-6"><div class="card-head"><h2>What shaped readiness</h2><span class="subtle">points vs neutral</span></div>
      <ul class="contrib" id="r-contrib"></ul>
      <p class="hint">Readiness starts at 55 and moves with HRV and resting heart rate against your 30-day averages, last night's sleep, and yesterday's strain (weighted by how your own HRV responds to strain).</p></section>
    <section class="card span-6"><div class="card-head"><h2>Insights</h2></div><ul class="insights" id="r-insights"></ul></section>
    <section class="card span-12"><div class="card-head"><h2>Strain: time in heart-rate zones</h2><span class="subtle" id="r-zone-sub"></span></div>
      <ul class="zones" id="r-zones"></ul><p class="hint" id="r-model"></p></section>`;
    renderZones(r.sc?.strain);
    const max = 25;
    document.getElementById('r-contrib').innerHTML = rd.parts.map(p => {
      const w = Math.min(50, Math.abs(p.delta) / max * 50);
      const color = p.delta >= 0 ? 'var(--series-1)' : 'var(--div-neg)';
      return `<li><span>${p.name}</span><span class="track"><span class="fill" style="${p.delta >= 0 ? `left:50%` : `right:50%`};width:${w}%;background:${color}"></span></span>
        <span class="num">${Math.round(p.delta) > 0 ? '+' : Math.round(p.delta) < 0 ? '−' : ''}${Math.abs(Math.round(p.delta))}</span></li>`;
    }).join('') || '<li><span class="subtle">Not enough data for this day.</span></li>';
    const ins = i != null ? S.insights(ctx.data.days.slice(0, i + 1), r.sc.base, { readiness: rd }) : [];
    document.getElementById('r-insights').innerHTML = ins.map(x => `<li><span class="ico" aria-hidden="true">${x.ico}</span><div><b>${x.title}</b><p>${x.body}</p></div></li>`).join('')
      || '<li><div><p>Insights appear after a few days of data.</p></div></li>';
  },
  range(ctx, period, date, root, prevRows, rows, months) {
    const ra = avg(rows, r => r.sc?.readiness.score), dra = delta(ra, avg(prevRows, r => r.sc?.readiness.score), { period });
    const da = avg(rows, r => r.sc?.strain?.value);
    const primed = rows.filter(r => r.sc?.readiness.score >= 67).length;
    const scored = rows.filter(r => r.sc?.readiness.score != null).length;
    root.innerHTML = `<section class="tiles tiles-4 span-12">${[
      tile('Avg readiness', ra == null ? '–' : Math.round(ra), '', { sub: dra.text, good: dra.good }),
      tile('Primed days', primed, `/ ${scored}`, { sub: 'readiness 67+' }),
      tile('Avg strain', S.fmtStrain(da), '/21', { sub: S.strainState(da) }),
      tile('Avg sleep score', avg(rows, r => r.sc?.sleep) == null ? '–' : Math.round(avg(rows, r => r.sc?.sleep)), ''),
    ].join('')}</section>` + card('r-ready', 'Readiness', { h: 230, sub: 'Tap a bar to open it' }) + card('r-drain', 'Strain', { h: 190, sub: '0–21' });
    const base = { period, rows, months };
    periodColumns(ctx, document.getElementById('r-ready'), { ...base, color: C.css('--series-1'), f: r => r.sc?.readiness.score, unit: 'readiness' });
    periodColumns(ctx, document.getElementById('r-drain'), { ...base, color: C.css('--series-2'), f: r => r.sc?.strain?.value, unit: 'strain', digits: 1 });
  },
};

function renderZones(st) {
  const m = S.model, hrMax = m.hrMax?.value;
  const names = ['Zone 1 · 50–60%', 'Zone 2 · 60–70%', 'Zone 3 · 70–80%', 'Zone 4 · 80–90%', 'Zone 5 · 90%+'];
  const zm = st?.zoneMin;
  const top = zm ? Math.max(1, ...zm) : 1;
  document.getElementById('r-zone-sub').textContent = hrMax ? `% of max HR ${hrMax} bpm (${m.hrMax.source === 'setting' ? 'your setting' : m.hrMax.source === 'learned' ? 'learned from your data' : 'default'})` : '';
  document.getElementById('r-zones').innerHTML = zm
    ? zm.map((v, i) => `<li><span>${names[i]}</span><span class="track"><span class="fill" style="width:${v / top * 100}%;background:var(--series-2)"></span></span><span class="num">${hm(v)}</span></li>`).join('')
    : '<li><span class="subtle">No heart-rate data for this day.</span></li>';
  const parts = [];
  if (st?.estimated) parts.push('This day had too little heart-rate data, so strain is estimated from steps, active calories and active minutes.');
  if (m.load) parts.push(`Estimate model: trained on ${m.load.n} fully-worn days; explains ${Math.round(m.load.r2 * 100)}% of the day-to-day variation in heart-rate load.`);
  const rec = m.recovery;
  if (rec) parts.push(rec.learned
    ? `Recovery model: from ${rec.n} nights, each strain point above your average (${S.fmtStrain(rec.mean)}) changes your next-morning HRV by ${(rec.slope * 100).toFixed(1)}%.`
    : `Recovery model: needs 10 nights with HRV to learn your response (has ${rec.n}); using a −1% HRV per strain point starting estimate.`);
  document.getElementById('r-model').textContent = parts.join(' ');
}

export const TAB_TITLES = Object.fromEntries(Object.entries(TABS).map(([k, v]) => [k, v.title]));

/** The headline for one tab and period, from the same numbers the cards show. */
function headline(ctx, tab, period, date, rows) {
  const r = rows[0] || {}, day = r.day || {};
  if (tab === 'activity') {
    if (period === 'day') return H.activityDay({ steps: day.steps, goal: G.steps, today: date === todayIso(), kcal: day.active_kcal, activeMin: day.active_min });
    const days = rows.filter(x => x.day?.steps != null);
    return H.activityRange({ period, avg: avg(rows, x => x.day.steps), goalDays: days.filter(x => x.day.steps >= G.steps).length, days: days.length, total: sum(val(rows, x => x.day.steps)) });
  }
  if (tab === 'sleep') {
    if (period === 'day') return H.sleepDay({ sleepMin: S.sleepMinutes(day.sleep), score: r.sc?.sleep, word: S.sleepState(r.sc?.sleep).word, bed: day.sleep && time(day.sleep.start), wake: day.sleep && time(day.sleep.end) });
    return H.sleepRange({ period, avgMin: avg(rows, x => (x.day.sleep ? S.sleepMinutes(x.day.sleep) : null)), score: avg(rows, x => x.sc?.sleep) });
  }
  if (tab === 'heart') {
    return period === 'day' ? H.heart({ period, rhr: day.resting_hr, hrv: day.hrv })
      : H.heart({ period, rhr: avg(rows, x => x.day.resting_hr), hrv: avg(rows, x => x.day.hrv) });
  }
  if (period === 'day') { const score = r.sc?.readiness.score; return H.recoveryDay({ readiness: score, word: S.readinessState(score).word }); }
  const scores = rows.map(x => x.sc?.readiness.score).filter(v => v != null);
  return H.recoveryRange({ period, avg: mean(scores), primed: scores.filter(v => v >= 67).length, scored: scores.length });
}

export async function renderDetail(ctx, tab, period, date, root) {
  const T = TABS[tab];
  const span = bounds(period, date), shown = rowsFor(ctx, span.start, span.end);
  const label = period === 'day' ? fmtDate(date, { weekday: 'long', month: 'long', day: 'numeric' })
    : period === 'week' ? `${fmtDate(span.start, { month: 'short', day: 'numeric' })} – ${fmtDate(span.end, { month: 'short', day: 'numeric' })}`
    : period === 'month' ? fmtDate(date, { month: 'long', year: 'numeric' }) : String(parse(date).getFullYear());
  const addHero = () => {
    root.querySelector(':scope > .hero')?.remove(); // two quick redraws must not stack two headlines
    root.insertAdjacentHTML('afterbegin', heroHtml(headline(ctx, tab, period, date, shown), label));
  };
  const extras = () => { if (tab === 'heart') renderMeasures(ctx, period, date, root); };
  if (period === 'day') { await T.day(ctx, date, root); addHero(); extras(); return; }
  const { start, end } = bounds(period, date);
  const rows = rowsFor(ctx, start, end);
  const pb = bounds(period, shift(period, date, -1));
  const prevRows = rowsFor(ctx, pb.start, pb.end);
  const months = period === 'year' ? monthBuckets(ctx, parse(date).getFullYear()) : null;
  T.range(ctx, period, date, root, prevRows, rows, months);
  addHero();
  extras();
}

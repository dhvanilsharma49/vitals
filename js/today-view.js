// Draws the Today view. The numbers and rules come from today.js.
import * as C from './charts.js';
import * as S from './scores.js';
import * as T from './today.js';
import { todayIso, addDays, parse, wall, now as clockNow } from './periods.js';
import { G } from './goals.js';
import { sentence, todayLabel } from './hero.js';
import { split } from './headline.js';

const $ = (id) => document.getElementById(id);
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const shortDate = (d) => parse(d).toLocaleDateString([], { month: 'short', day: 'numeric' });
const hm = (min) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`;
const signed = (v) => { const n = Math.round(v); return `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n)}`; };

const SHOW = {
  sleep: { fmt: hm, diff: (d) => `${d < 0 ? '−' : '+'}${Math.round(Math.abs(d))} min`, tab: 'sleep', better: 1 },
  hrv: { fmt: (v) => `${Math.round(v)} ms`, diff: (d) => `${signed(d)} ms`, tab: 'heart', better: 1 },
  rhr: { fmt: (v) => `${Math.round(v)} bpm`, diff: (d) => `${signed(d)} bpm`, tab: 'heart', better: -1 },
  steps: { fmt: (v) => Math.round(v).toLocaleString(), diff: (d) => `${d < 0 ? '−' : '+'}${Math.abs(Math.round(d)).toLocaleString()}`, tab: 'activity', better: 1 },
};
const LEVEL = { normal: 'good', moderate: 'warning', rest: 'critical', unknown: null };

export const ago = (t, now) => {
  const m = Math.round((now - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

function metricCard(c, m, today, check) {
  const s = SHOW[c.key];
  const lines = [];
  let value = c.value != null ? s.fmt(c.value) : '–';
  if (c.value == null) {
    lines.push(c.key === 'steps' ? 'No steps recorded yesterday.' : c.key === 'sleep' ? 'No sleep recorded for last night.' : 'No reading for today yet.');
    if (c.last) lines.push(`Last reading: ${s.fmt(c.last.value)} on ${shortDate(c.last.date)}.`);
  }
  if (c.base == null) lines.push(`Your normal needs ${T.MIN_BASELINE} days of data; it has ${c.baseDays}.`);
  else {
    const vs = c.diff == null ? '' : `${s.diff(c.diff)} vs `;
    lines.push(`${vs}30-day average of ${s.fmt(c.base)}${c.baseDays < T.BASELINE_DAYS ? ` (${c.baseDays} days with data)` : ''}`);
  }
  const good = c.diff != null && c.diff * s.better > 0;
  const flag = check?.off ? '<span class="flag">Off</span>' : '';
  return `<a class="tile today-metric" href="#/${s.tab}/day/${c.key === 'steps' ? addDays(today, -1) : today}">
    <div class="label">${m.label}${flag}</div>
    <div class="value">${value}</div>
    ${lines.map((l, i) => `<div class="delta ${i === 0 && good ? 'good' : ''}">${l}</div>`).join('')}
    <div class="trend-slot" data-trend="${c.key}"></div></a>`;
}

/** Sync times come from the same calls the rest of the app uses. Kept for a minute so live ticks don't repeat them. */
let status = { at: 0, profile: null, value: null };
export async function syncStatus(source) {
  if (source.mode !== 'live') return null;
  if (status.profile === source.profile && Date.now() - status.at < 60000) return status.value;
  let value;
  try { value = source.profile === source.me ? await source.googleStatus() : await source.profileStatus(); }
  catch (e) { console.error(e); value = { failed: true }; }
  status = { at: Date.now(), profile: source.profile, value };
  return value;
}

export async function renderToday(ctx, token, isCurrent) {
  const { data, scores, idx, source } = ctx;
  const today = todayIso(), now = clockNow();
  const byDate = new Map(data.days.map(d => [d.date, d]));
  const metrics = Object.fromEntries(Object.keys(T.METRICS).map(k => [k, T.compare(byDate, k, today)]));
  const verdict = T.judge(metrics);
  const day = byDate.get(today) || null;
  const color = LEVEL[verdict.level] ? C.css('--' + LEVEL[verdict.level]) : C.css('--axis');

  $('today-headline').innerHTML = sentence(split(verdict.headline));
  $('today-date').textContent = todayLabel();
  $('today-level').style.background = color;

  $('today-advice').textContent = verdict.advice;
  $('today-advice-detail').textContent = verdict.detail;
  const rule = {
    sleep: (l) => `Sleep of ${hm(l)} or less (${T.RULES.sleepShortMin} min under your average)`,
    hrv: (l) => `HRV of ${Math.floor(l * 10) / 10} ms or less (${T.RULES.hrvBelow * 100}% under your average)`,
    rhr: (l) => `Resting heart rate of ${l} bpm or more (${T.RULES.rhrAbove} bpm over your average)`,
  };
  $('today-rules').innerHTML = verdict.checks.map(c => {
    const name = T.METRICS[c.key].label;
    const state = c.off == null ? 'Not checked' : c.off ? 'Off' : 'OK';
    const text = c.limit == null ? `${name}: not enough history yet` : `${rule[c.key](c.limit)}. Yours: ${metrics[c.key].value == null ? 'no reading' : SHOW[c.key].fmt(metrics[c.key].value)}`;
    return `<li><span class="rule-state ${c.off ? 'is-off' : ''}">${state}</span><span>${text}</span></li>`;
  }).join('');

  $('today-metrics').innerHTML = Object.values(metrics).map(c =>
    metricCard(c, T.METRICS[c.key], today, verdict.checks.find(x => x.key === c.key))).join('');
  for (const c of Object.values(metrics)) {
    C.trend($('today-metrics').querySelector(`[data-trend="${c.key}"]`), c.trend, {
      base: c.base, color: C.css('--series-1'), label: `${T.METRICS[c.key].label}, last ${T.TREND_DAYS} days`,
    });
  }
  const cell = (k, v) => (v == null ? '–' : SHOW[k].fmt(v));
  C.table($('today-table'), ['Date', 'Sleep', 'HRV', 'Resting HR', 'Steps'], metrics.sleep.trend.map(({ date }) => {
    const d = byDate.get(date);
    return [shortDate(date), ...['sleep', 'hrv', 'rhr', 'steps'].map(k => cell(k, d ? T.METRICS[k].get(d) : null))];
  }));
  $('today-steps-now').textContent = day?.steps != null
    ? `Today so far: ${day.steps.toLocaleString()} steps (goal ${G.steps.toLocaleString()}). Not compared, because the day isn’t over.`
    : 'No steps recorded yet today.';

  const i = idx.get(today);
  const b = i == null ? null : T.readinessBreakdown({
    day, score: scores[i].readiness, base: scores[i].base, metrics, sleepGoalHours: G.sleepHours,
    yStrain: scores[i - 1]?.strain, recovery: S.model.recovery,
  });
  if (b) {
    $('today-score').textContent = b.score;
    $('today-score-note').textContent = `Starts at ${b.start}, then adds or subtracts the points below (rounded, total kept within 1–100). This is supporting detail; the advice above comes from the three checks.`;
    $('today-score-parts').innerHTML = b.rows.map(r =>
      `<li><b>${r.delta == null ? '–' : signed(r.delta)}</b><span><strong>${r.name}</strong> ${r.how}</span></li>`).join('');
  } else {
    $('today-score').textContent = '–';
    $('today-score-note').textContent = `Not shown: it needs today’s HRV and at least ${T.MIN_BASELINE} earlier days of HRV to compare with.`;
    $('today-score-parts').innerHTML = '';
  }

  // Freshness last: it may wait on the network, and the rest of the page shouldn't.
  const box = $('today-fresh');
  if (source.mode !== 'live') { box.textContent = 'Simulated demo data.'; box.classList.remove('stale'); return; }
  const st = await syncStatus(source);
  if (!isCurrent(token)) return;
  const lastSync = st?.last_sync_at ? wall(st.last_sync_at) : null;
  const lastReading = data.today.hr.at(-1)?.x || null;
  const problems = T.freshness({ now, lastSync, lastReading, error: st?.last_error });
  if (st?.failed) problems.unshift('Couldn’t check when the last sync ran.');
  const facts = [
    lastSync ? `Last sync ${ago(lastSync, now)}` : null,
    lastReading ? `newest heart-rate reading ${time(lastReading)}` : null,
  ].filter(Boolean).join(' · ');
  box.textContent = [facts && facts + '.', ...problems].filter(Boolean).join(' ');
  box.classList.toggle('stale', problems.length > 0);
}

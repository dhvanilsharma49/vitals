import { SUPABASE_URL, SUPABASE_ANON_KEY, STEP_GOAL, ACTIVE_KCAL_GOAL, ACTIVE_MIN_GOAL } from './config.js';
import { createDemoSource } from './data-demo.js';
import * as C from './charts.js';
import * as S from './scores.js';

const $ = (id) => document.getElementById(id);
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const hourLabel = (h) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);
const dayLabel = (iso) => new Date(iso + 'T12:00').toLocaleDateString([], { weekday: 'short' });
const shortDate = (iso) => new Date(iso + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric' });
const hm = (min) => `${Math.floor(min / 60)}h ${Math.round(min % 60)}m`;

let state = null;
let trendRange = 30;

/* ---------- Theme toggle (wins over OS setting both ways) ---------- */
const savedTheme = localStorage.getItem('theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
$('theme-btn').addEventListener('click', () => {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const cur = document.documentElement.dataset.theme || (dark ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('theme', next);
  if (state) render(state);
});

document.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-selected', x === b));
  trendRange = Number(b.dataset.range);
  if (state) renderTrends(state);
}));

function setStatus(kind, text) {
  const pill = $('live-pill');
  pill.classList.remove('live', 'demo');
  if (kind === 'live') pill.classList.add('live');
  if (kind === 'demo') pill.classList.add('demo');
  $('live-text').textContent = text;
}

/* ---------- Rendering ---------- */
function render(s) {
  state = s;
  const days = s.days;
  const today = days[days.length - 1];
  const yesterday = days[days.length - 2];
  const base = S.baselines(days);
  const sleepScore = S.sleepScore(today.sleep, base);
  const readiness = S.readinessScore(today, yesterday, base, sleepScore);
  const drain = S.drainScore(today);

  $('today-label').textContent = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  // Scores (one hero figure: readiness)
  const statusColor = (st) => (st === 'none' ? 'var(--axis)' : C.css('--' + st));
  const rs = S.readinessState(readiness.score);
  const topWhy = readiness.parts.slice().sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 2)
    .map(p => `${p.name} ${p.delta >= 0 ? '+' : ''}${Math.round(p.delta)}`).join(' · ');
  $('score-readiness').innerHTML = `${C.ring(readiness.score, 100, statusColor(rs.status), 112, 11)}
    <div><div class="label">Readiness</div><div class="value">${readiness.score}</div>
    <div class="state"><i style="background:${statusColor(rs.status)}"></i>${rs.word}</div>
    <div class="why">${topWhy}</div></div>`;
  const ss = S.sleepState(sleepScore);
  $('score-sleep').innerHTML = `${C.ring(sleepScore ?? 0, 100, statusColor(ss.status))}
    <div><div class="label">Sleep</div><div class="value">${sleepScore ?? '–'}</div>
    <div class="state"><i style="background:${statusColor(ss.status)}"></i>${ss.word}</div>
    <div class="why">${today.sleep ? hm(S.sleepMinutes(today.sleep)) + ' asleep' : ''}</div></div>`;
  $('score-drain').innerHTML = `${C.ring(drain, 100, C.css('--series-2'))}
    <div><div class="label">Drain</div><div class="value">${drain}</div>
    <div class="state">${S.drainState(drain)}</div>
    <div class="why">${today.active_min} active min · ${C.fmt(today.active_kcal)} kcal</div></div>`;

  // Stat tiles
  const last7 = days.slice(-8, -1);
  const tile = (label, value, unit, opts = {}) => {
    const meter = opts.goal ? `<div class="meter" style="background:color-mix(in srgb, var(--series-1) 18%, transparent)"><span style="width:${Math.min(100, value / opts.goal * 100)}%;background:var(--series-1)"></span></div>` : '';
    return `<div class="tile"><div class="label">${label}</div>
      <div class="value">${C.fmt(value)}<span class="unit">${unit}</span></div>
      <div class="delta ${opts.good ? 'good' : ''}">${opts.delta || '&nbsp;'}</div>
      ${meter}${opts.spark ? C.sparkline(opts.spark, C.css('--series-1')) : ''}</div>`;
  };
  const vsBase = (v, b, lowerIsBetter, unit) => {
    if (!v || !b) return { delta: '' };
    const d = Math.round(v - b);
    const good = lowerIsBetter ? d < 0 : d > 0;
    return { delta: `${d > 0 ? '+' : ''}${d}${unit} vs 30-day avg`, good };
  };
  const hrvD = vsBase(today.hrv, base.hrv, false, ' ms');
  const rhrD = vsBase(today.resting_hr, base.rhr, true, ' bpm');
  $('tiles').innerHTML = [
    tile('Steps', today.steps, '', { goal: STEP_GOAL, delta: `${Math.round(today.steps / STEP_GOAL * 100)}% of ${C.fmt(STEP_GOAL)} goal` }),
    tile('Active calories', today.active_kcal, 'kcal', { goal: ACTIVE_KCAL_GOAL, delta: `Goal ${ACTIVE_KCAL_GOAL}` }),
    tile('Active minutes', today.active_min, 'min', { goal: ACTIVE_MIN_GOAL, delta: `Goal ${ACTIVE_MIN_GOAL}` }),
    tile('HRV', today.hrv, 'ms', { ...hrvD, spark: days.slice(-12).map(d => d.hrv).filter(Boolean) }),
    tile('Resting HR', today.resting_hr, 'bpm', { ...rhrD, spark: days.slice(-12).map(d => d.resting_hr).filter(Boolean) }),
  ].join('');

  // Steps by hour (single series, no legend)
  const nowH = new Date().getHours();
  C.columns($('chart-steps-hour'), s.stepsByHour.map((v, h) => ({
    label: hourLabel(h), value: v,
    tip: `<div class="t-h">${hourLabel(h)}–${hourLabel((h + 1) % 24)}</div><div class="t-row"><i style="background:${C.css('--series-1')}"></i><b>${C.fmt(v)}</b>&nbsp;steps</div>`,
  })), { color: C.css('--series-1'), highlight: nowH, label: 'Steps per hour today', tickEvery: innerWidth < 640 ? 6 : 3 });
  $('steps-hour-sub').textContent = `${C.fmt(today.steps)} so far`;
  C.table($('table-steps-hour'), ['Hour', 'Steps'], s.stepsByHour.map((v, h) => [hourLabel(h), C.fmt(v)]));

  // Heart rate
  if (s.hr.length) {
    const ys = s.hr.map(p => p.y);
    C.line($('chart-hr'), s.hr, { color: C.css('--series-1'), unit: 'bpm', label: 'Heart rate today', xFormat: time,
      refs: today.resting_hr ? [{ value: today.resting_hr, label: 'Resting' }] : [] });
    $('hr-sub').textContent = `${Math.min(...ys)}–${Math.max(...ys)} bpm`;
    C.table($('table-hr'), ['Time', 'bpm'], s.hr.map(p => [time(p.x), p.y]));
  } else {
    $('chart-hr').innerHTML = '<p class="subtle">No heart-rate samples yet today.</p>';
  }

  // Sleep
  if (today.sleep) {
    C.hypnogram($('chart-hypno'), today.sleep.stages, { timeFormat: time });
    const m = S.stageMinutes(today.sleep);
    C.segmented($('sleep-split'), C.STAGES.map(st => ({ ...st, value: m[st.key], display: hm(m[st.key]) })));
    $('sleep-sub').textContent = `${time(today.sleep.start)} – ${time(today.sleep.end)}`;
    C.table($('table-sleep'), ['Stage', 'Start', 'End', 'Minutes'],
      today.sleep.stages.map(x => [C.STAGES.find(s => s.key === x.stage)?.name || x.stage, time(x.start), time(x.end), Math.round((x.end - x.start) / 60000)]));
  } else {
    $('chart-hypno').innerHTML = '<p class="subtle">No sleep recorded last night.</p>';
    $('sleep-split').innerHTML = '';
  }

  // Week
  const week = days.slice(-7);
  C.columns($('chart-week'), week.map(d => ({
    label: dayLabel(d.date), value: d.steps,
    tip: `<div class="t-h">${shortDate(d.date)}</div><div class="t-row"><i style="background:${C.css('--series-1')}"></i><b>${C.fmt(d.steps)}</b>&nbsp;steps</div>`,
  })), { color: C.css('--series-1'), highlight: 6, ref: { value: STEP_GOAL, label: 'Goal' }, label: 'Steps per day, last 7 days' });
  const avg7 = Math.round(last7.reduce((a, d) => a + d.steps, 0) / last7.length);
  $('week-sub').textContent = `${C.fmt(avg7)} avg`;
  C.table($('table-week'), ['Day', 'Steps', 'Active kcal', 'Active min'], week.map(d => [shortDate(d.date), C.fmt(d.steps), d.active_kcal, d.active_min]));

  renderTrends(s);

  // Insights
  $('insights').innerHTML = S.insights(days, base, { readiness }).map(i =>
    `<li><span class="ico" aria-hidden="true">${i.ico}</span><div><b>${i.title}</b><p>${i.body}</p></div></li>`).join('') ||
    '<li><div><p>Insights appear after a few days of data.</p></div></li>';

  $('foot').textContent = s.updatedAt ? `Last update ${time(s.updatedAt)}` : 'Waiting for first sync';
}

function renderTrends(s) {
  const span = s.days.slice(-trendRange);
  const pts = (key) => span.filter(d => d[key]).map(d => ({ x: new Date(d.date + 'T12:00'), y: d[key] }));
  const xf = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  C.line($('chart-hrv'), pts('hrv'), { color: C.css('--series-1'), unit: 'ms', label: 'HRV trend', xFormat: xf });
  C.line($('chart-rhr'), pts('resting_hr'), { color: C.css('--series-1'), unit: 'bpm', label: 'Resting heart rate trend', xFormat: xf });
  C.table($('table-trends'), ['Date', 'HRV (ms)', 'Resting HR (bpm)'], span.map(d => [shortDate(d.date), d.hrv ?? '–', d.resting_hr ?? '–']));
}

let resizeT;
addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => state && render(state), 150); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => state && render(state));

/* ---------- Boot ---------- */
async function boot() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    $('demo-banner').classList.remove('hidden');
    $('dashboard').classList.remove('hidden');
    setStatus('demo', 'Demo · live');
    createDemoSource().start(render);
    return;
  }
  const { createSupabaseSource } = await import('./data-supabase.js');
  const src = createSupabaseSource(SUPABASE_URL, SUPABASE_ANON_KEY);
  const session = await src.session();
  if (!session) {
    setStatus('', 'Signed out');
    $('signin-card').classList.remove('hidden');
    $('signin-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const { error } = await src.signIn($('signin-email').value);
      $('signin-msg').textContent = error ? error.message : 'Check your email for the sign-in link.';
    });
    src.onAuth(s => { if (s) location.reload(); });
    return;
  }
  $('signout-btn').classList.remove('hidden');
  $('signout-btn').addEventListener('click', () => src.signOut());
  $('dashboard').classList.remove('hidden');
  setStatus('', 'Connecting…');
  src.start(render, (st, msg) => setStatus(st === 'live' ? 'live' : '', st === 'live' ? 'Live' : st === 'error' ? 'Error: ' + msg : 'Reconnecting…'));
}
boot();

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { G, LIMITS, AUTO_KCAL, autoKcal, refreshAuto, apply as applyGoals, loadLocal as loadLocalGoals, saveLocal as saveLocalGoals } from './goals.js';
import { createDemoSource } from './data-demo.js';
import * as C from './charts.js';
import * as S from './scores.js';
import { bounds, shift, label as periodLabel, todayIso, addDays, parse, now } from './periods.js';
import { renderDetail } from './detail.js';
import { renderToday } from './today-view.js';
import { renderTraining } from './training-view.js';
import * as H from './headline.js';
import { sentence, factsHtml } from './hero.js';
import { attachPull } from './pull.js';
import { expireWorkouts } from './training-view.js';
import { expireMeasures } from './measures-view.js';

const $ = (id) => document.getElementById(id);
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const hourLabel = (h) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);
const dayLabel = (iso) => parse(iso).toLocaleDateString([], { weekday: 'short' });
const shortDate = (iso) => parse(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
const hm = (min) => `${Math.floor(min / 60)}h ${Math.round(min % 60)}m`;

const ctx = { data: null, scores: [], idx: new Map(), source: null, go };
let route = { tab: 'overview', period: 'day', date: todayIso() };
let renderToken = 0;

/* ---------- Routing: #/tab/period/date ---------- */
const TABS = ['today', 'overview', 'activity', 'training', 'sleep', 'heart', 'recovery'];
const NO_PERIOD = ['today', 'training']; // these always show the present, so they have no period bar
const DAY_ONLY = ['overview', ...NO_PERIOD];
const PERIODS = ['day', 'week', 'month', 'year'];
function parseHash() {
  const [tab, period, date] = location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  const t = TABS.includes(tab) ? tab : 'overview';
  const p = DAY_ONLY.includes(t) ? 'day' : PERIODS.includes(period) ? period : (sessionStorage.getItem('period') || 'day');
  let d = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : route.date || todayIso();
  if (d > todayIso()) d = todayIso();
  return { tab: t, period: p, date: d };
}
function go(next, dir = 0) {
  const r = { ...route, ...next };
  if (DAY_ONLY.includes(r.tab)) r.period = 'day';
  const hash = `#/${r.tab}/${r.period}/${r.date}`;
  slideDir = dir;
  if (location.hash === hash) show(); else location.hash = hash;
}
let slideDir = 0;
addEventListener('hashchange', () => show());

/* ---------- Theme toggle (wins over OS setting both ways) ---------- */
const savedTheme = localStorage.getItem('theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
$('theme-btn').addEventListener('click', () => {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const cur = document.documentElement.dataset.theme || (dark ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('theme', next);
  show();
});

function setStatus(kind, text) {
  const pill = $('live-pill');
  pill.classList.remove('live', 'demo');
  if (kind) pill.classList.add(kind);
  $('live-text').textContent = text;
}

/* ---------- Period bar ---------- */
document.querySelectorAll('#period-seg button').forEach(b => b.addEventListener('click', () => {
  sessionStorage.setItem('period', b.dataset.period);
  go({ period: b.dataset.period });
}));
const canGo = (dir) => {
  if (!ctx.data || NO_PERIOD.includes(route.tab)) return false;
  const n = shift(route.period, route.date, dir);
  const { start, end } = bounds(route.period, n);
  return dir > 0 ? start <= todayIso() : end >= ctx.data.days[0].date;
};
function step(dir) {
  if (!canGo(dir)) return;
  let n = shift(route.period, route.date, dir);
  if (n > todayIso()) n = todayIso();
  go({ date: n }, dir);
}
$('prev-btn').addEventListener('click', () => step(-1));
$('next-btn').addEventListener('click', () => step(1));
$('today-btn').addEventListener('click', () => go({ date: todayIso() }));
addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea')) return;
  if (e.key === 'ArrowLeft') step(-1);
  if (e.key === 'ArrowRight') step(1);
});
// Swipe left/right on phones and iPads.
for (const el of document.querySelectorAll('.swipe')) {
  let sx = 0, sy = 0, st = 0;
  el.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); }, { passive: true });
  el.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 50 && Date.now() - st < 600) step(dx < 0 ? 1 : -1);
  }, { passive: true });
}

function updatePeriodBar() {
  $('period-bar').classList.toggle('hidden', NO_PERIOD.includes(route.tab));
  $('period-seg').classList.toggle('hidden', route.tab === 'overview');
  document.querySelectorAll('#period-seg button').forEach(b => b.setAttribute('aria-selected', b.dataset.period === route.period));
  $('period-label').textContent = periodLabel(route.period, route.date);
  $('prev-btn').disabled = !canGo(-1);
  $('next-btn').disabled = !canGo(1);
  const { start, end } = bounds(route.period, route.date);
  const t = todayIso();
  $('today-btn').classList.toggle('hidden', start <= t && t <= end);
  document.querySelectorAll('#tabs a').forEach(a => {
    const tab = a.dataset.tab;
    a.href = NO_PERIOD.includes(tab) ? `#/${tab}` : tab === 'overview' ? `#/overview/day/${route.date}` : `#/${tab}/${DAY_ONLY.includes(route.tab) ? (sessionStorage.getItem('period') || 'day') : route.period}/${route.date}`;
    if (tab === route.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

/* ---------- Data ---------- */
function onData(data, redraw = false) {
  const firstLoad = !ctx.data;
  ctx.data = data;
  document.documentElement.classList.add('can-pull');
  refreshAuto(data.days, todayIso());
  ctx.scores = S.computeAll(data.days);
  ctx.idx = new Map(data.days.map((d, i) => [d.date, i]));
  $('foot').textContent = data.updatedAt ? `Last update ${time(data.updatedAt)}` : 'Waiting for first sync';
  // Live updates only redraw a view that includes today; past periods stay put while you read them.
  const { start, end } = bounds(route.period, route.date);
  const t = todayIso();
  if (firstLoad || redraw || NO_PERIOD.includes(route.tab) || (start <= t && t <= end)) show({ quiet: !firstLoad });
}

/* ---------- Pull down to sync ---------- */
let refreshSyncLine = async () => {};
attachPull({
  enabled: () => !!ctx.data,
  async onRefresh() {
    const src = ctx.source;
    let note = src.mode === 'live' ? 'Updated' : 'Demo data redrawn';
    // Only the owner can ask for a new sync; a shared profile just reloads what has already synced.
    if (src.mode === 'live' && src.profile === src.me) {
      try {
        if ((await src.googleStatus()).connected) {
          const failed = (await src.syncNow())?.results?.find(r => r.error);
          if (failed) note = /reconnect_required/.test(failed.error) ? 'Reconnect Google to sync' : 'Couldn’t sync with Fitbit';
        }
      } catch (e) { console.error(e); note = 'Couldn’t sync with Fitbit'; }
    }
    expireWorkouts(); expireMeasures();
    if (src.mode === 'live') { onData(await src.reload(), true); await refreshSyncLine(); }
    else await show({ quiet: true });
    return note;
  },
});

async function show({ quiet = false } = {}) {
  route = parseHash();
  if (!ctx.data) return;
  updatePeriodBar();
  const token = ++renderToken;
  const name = DAY_ONLY.includes(route.tab) ? route.tab : 'detail';
  const view = $(`view-${name}`);
  for (const v of [...DAY_ONLY, 'detail']) $(`view-${v}`).classList.toggle('hidden', v !== name);
  if (!quiet) C.hideTip();
  if (route.tab === 'today') await renderToday(ctx, token, (t) => t === renderToken);
  else if (route.tab === 'training') await renderTraining(ctx, token, (t) => t === renderToken);
  else if (route.tab === 'overview') await renderOverview(route.date, token);
  else await renderDetail({ ...ctx, token }, route.tab, route.period, route.date, $('view-detail'));
  if (slideDir && !quiet) {
    view.classList.remove('slide-left', 'slide-right');
    void view.offsetWidth;
    view.classList.add(slideDir > 0 ? 'slide-left' : 'slide-right');
    slideDir = 0;
  }
}

/* ---------- Overview (one day) ---------- */
async function renderOverview(date, token) {
  const i = ctx.idx.get(date);
  const days = ctx.data.days;
  const day = i != null ? days[i] : { date, steps: null, active_kcal: null, active_min: null, resting_hr: null, hrv: null, sleep: null };
  const sc = i != null ? ctx.scores[i] : { sleep: null, readiness: { score: null, parts: [] }, strain: { value: null }, base: {} };
  const base = sc.base;
  const isToday = date === todayIso();
  const link = (tab) => `#/${tab}/day/${date}`;

  const head = H.overview({ readiness: sc.readiness.score, sleepMin: S.sleepMinutes(day.sleep), hrv: day.hrv, hrvBase: base.hrv, rhr: day.resting_hr });
  $('ov-date').textContent = parse(date).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  $('ov-headline').innerHTML = sentence(head);
  $('ov-facts').innerHTML = factsHtml(head.facts);

  // Scores (one hero figure: readiness)
  const statusColor = (st) => (st === 'none' ? 'var(--axis)' : C.css('--' + st));
  const rd = sc.readiness;
  const rs = S.readinessState(rd.score);
  const topWhy = rd.parts.slice().sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 2)
    .map(p => `${p.name} ${p.delta >= 0 ? '+' : ''}${Math.round(p.delta)}`).join(' · ');
  $('score-readiness').href = link('recovery');
  $('score-readiness').innerHTML = `${C.ring(rd.score ?? 0, 100, statusColor(rs.status), 112, 11)}
    <div><div class="label">Readiness</div><div class="value">${rd.score ?? '–'}</div>
    <div class="state"><i style="background:${statusColor(rs.status)}"></i>${rs.word}</div>
    <div class="why">${topWhy}</div></div>`;
  const ss = S.sleepState(sc.sleep);
  $('score-sleep').href = link('sleep');
  $('score-sleep').innerHTML = `${C.ring(sc.sleep ?? 0, 100, statusColor(ss.status))}
    <div><div class="label">Sleep</div><div class="value">${sc.sleep ?? '–'}</div>
    <div class="state"><i style="background:${statusColor(ss.status)}"></i>${ss.word}</div>
    <div class="why">${day.sleep ? hm(S.sleepMinutes(day.sleep)) + ' asleep' : ''}</div></div>`;
  const st = sc.strain || { value: null };
  const hardMin = st.zoneMin ? Math.round(st.zoneMin[2] + st.zoneMin[3] + st.zoneMin[4]) : null;
  $('score-drain').href = link('recovery');
  $('score-drain').innerHTML = `${C.ring(st.value ?? 0, S.STRAIN_MAX, C.css('--series-2'))}
    <div><div class="label">Strain</div><div class="value">${S.fmtStrain(st.value)}</div>
    <div class="state">${S.strainState(st.value)}</div>
    <div class="why">${st.value == null ? '' : st.estimated ? 'Estimated from activity' : `${hardMin} min at 70%+ max HR`}</div></div>`;

  // Stat tiles: each opens its tab on this day
  const tile = (label, value, unit, href, opts = {}) => {
    const meter = opts.goal ? `<div class="meter" style="background:color-mix(in srgb, var(--series-1) 18%, transparent)"><span style="width:${Math.min(100, (value || 0) / opts.goal * 100)}%;background:var(--series-1)"></span></div>` : '';
    return `<a class="tile" href="${href}"><div class="label">${label}</div>
      <div class="value">${C.fmt(value)}<span class="unit">${unit}</span></div>
      <div class="delta ${opts.good ? 'good' : ''}">${opts.delta || '&nbsp;'}</div>
      ${meter}${opts.spark ? C.sparkline(opts.spark, C.css('--series-1')) : ''}</a>`;
  };
  const vsBase = (v, b, lowerIsBetter, unit) => {
    if (!v || !b) return { delta: '' };
    const d = Math.round(v - b);
    return { delta: `${d > 0 ? '+' : ''}${d}${unit} vs 30-day avg`, good: lowerIsBetter ? d < 0 : d > 0 };
  };
  const recent = days.slice(Math.max(0, (i ?? 0) - 11), (i ?? 0) + 1);
  $('tiles').innerHTML = [
    tile('Steps', day.steps, '', link('activity'), { goal: G.steps, delta: day.steps != null ? `${Math.round(day.steps / G.steps * 100)}% of ${C.fmt(G.steps)} goal` : '' }),
    tile('Active calories', day.active_kcal, 'kcal', link('activity'), { goal: G.kcal, delta: `Goal ${G.kcal}${G.kcalAuto ? ' · auto' : ''}` }),
    tile('Active minutes', day.active_min, 'min', link('activity'), { goal: G.activeMin, delta: `Goal ${G.activeMin}` }),
    tile('HRV', day.hrv, 'ms', link('heart'), { ...vsBase(day.hrv, base.hrv, false, ' ms'), spark: recent.map(d => d.hrv).filter(Boolean) }),
    tile('Resting HR', day.resting_hr, 'bpm', link('heart'), { ...vsBase(day.resting_hr, base.rhr, true, ' bpm'), spark: recent.map(d => d.resting_hr).filter(Boolean) }),
  ].join('');

  // Sleep (the night that ended this morning)
  if (day.sleep) {
    C.hypnogram($('chart-hypno'), day.sleep.stages, { timeFormat: time });
    const m = S.stageMinutes(day.sleep);
    C.segmented($('sleep-split'), C.STAGES.map(st => ({ ...st, value: m[st.key], display: hm(m[st.key]) })));
    $('sleep-sub').textContent = `${time(day.sleep.start)} – ${time(day.sleep.end)}`;
    C.table($('table-sleep'), ['Stage', 'Start', 'End', 'Minutes'],
      day.sleep.stages.map(x => [C.STAGES.find(s => s.key === x.stage)?.name || x.stage, time(x.start), time(x.end), Math.round((x.end - x.start) / 60000)]));
  } else {
    $('chart-hypno').innerHTML = '<p class="subtle">No sleep recorded.</p>';
    $('sleep-split').innerHTML = '';
    $('sleep-sub').textContent = '';
  }

  // 7 days ending on this day; tap a bar to jump to it
  const week = Array.from({ length: 7 }, (_, k) => addDays(date, k - 6)).map(d => ({ date: d, day: days[ctx.idx.get(d)] }));
  const blue = C.css('--series-1');
  C.columns($('chart-week'), week.map(w => ({
    label: dayLabel(w.date), value: w.day?.steps ?? null,
    tip: `<div class="t-h">${shortDate(w.date)}</div><div class="t-row"><i style="background:${blue}"></i><b>${C.fmt(w.day?.steps)}</b>&nbsp;steps</div>`,
  })), { color: blue, highlight: 6, ref: { value: G.steps, label: 'Goal' }, label: 'Steps per day, 7 days', onPick: k => go({ date: week[k].date }) });
  const wv = week.map(w => w.day?.steps).filter(v => v != null);
  $('week-sub').textContent = wv.length ? `${C.fmt(Math.round(wv.reduce((a, b) => a + b, 0) / wv.length))} avg` : '';
  C.table($('table-week'), ['Day', 'Steps', 'Active kcal', 'Active min'], week.map(w => [shortDate(w.date), C.fmt(w.day?.steps), w.day?.active_kcal ?? '–', w.day?.active_min ?? '–']));

  // 30 days ending on this day
  const span = days.slice(Math.max(0, (i ?? days.length - 1) - 29), (i ?? days.length - 1) + 1);
  const pts = (key) => span.filter(d => d[key]).map(d => ({ x: parse(d.date), y: d[key], date: d.date }));
  const xf = (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  C.line($('chart-hrv'), pts('hrv'), { color: blue, unit: 'ms', label: 'HRV trend', xFormat: xf, onPick: p => go({ date: p.date }) });
  C.line($('chart-rhr'), pts('resting_hr'), { color: blue, unit: 'bpm', label: 'Resting heart rate trend', xFormat: xf, onPick: p => go({ date: p.date }) });
  C.table($('table-trends'), ['Date', 'HRV (ms)', 'Resting HR (bpm)'], span.map(d => [shortDate(d.date), d.hrv ?? '–', d.resting_hr ?? '–']));

  // Insights for this day
  $('insights').innerHTML = (i != null ? S.insights(days.slice(0, i + 1), base, { readiness: rd }) : []).map(x =>
    `<li><span class="ico" aria-hidden="true">${x.ico}</span><div><b>${x.title}</b><p>${x.body}</p></div></li>`).join('') ||
    '<li><div><p>Insights appear after a few days of data.</p></div></li>';

  // Intraday charts load per day (from cache when already fetched)
  const intra = await ctx.source.intraday(date);
  if (token !== renderToken) return;
  C.columns($('chart-steps-hour'), intra.stepsByHour.map((v, h) => ({
    label: hourLabel(h), value: v,
    tip: `<div class="t-h">${hourLabel(h)}–${hourLabel((h + 1) % 24)}</div><div class="t-row"><i style="background:${blue}"></i><b>${C.fmt(v)}</b>&nbsp;steps</div>`,
  })), { color: blue, highlight: isToday ? now().getHours() : undefined, label: 'Steps per hour', tickEvery: innerWidth < 640 ? 6 : 3 });
  $('steps-hour-sub').textContent = `${C.fmt(day.steps)} ${isToday ? 'so far' : 'total'}`;
  C.table($('table-steps-hour'), ['Hour', 'Steps'], intra.stepsByHour.map((v, h) => [hourLabel(h), C.fmt(v)]));
  if (intra.hr.length) {
    const ys = intra.hr.map(p => p.y);
    C.line($('chart-hr'), intra.hr, { color: blue, unit: 'bpm', label: 'Heart rate', xFormat: time,
      refs: day.resting_hr ? [{ value: day.resting_hr, label: 'Resting' }] : [] });
    $('hr-sub').textContent = `${Math.min(...ys)}–${Math.max(...ys)} bpm`;
    C.table($('table-hr'), ['Time', 'bpm'], intra.hr.map(p => [time(p.x), p.y]));
  } else {
    $('chart-hr').innerHTML = '<p class="subtle">No heart-rate samples for this day.</p>';
    $('hr-sub').textContent = '';
  }
}

let resizeT;
addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => show({ quiet: true }), 150); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => show({ quiet: true }));

/* ---------- Boot ---------- */
async function boot() {
  // Coming back from Google: take the one-time code out of the address (and history) straight away.
  {
    const q = new URLSearchParams(location.hash.split('?')[1] || '');
    if (q.get('google') === 'finish') {
      sessionStorage.setItem('googleFinish', JSON.stringify({ code: q.get('code'), state: q.get('state') }));
      history.replaceState(null, '', location.pathname + location.search + '#/overview');
    }
  }
  // Opening the dashboard always lands on today's Day view. An old link or bookmark to an earlier day, week or month,
  // and the period remembered from earlier in the session, are reset; switching afterwards works as usual.
  sessionStorage.removeItem('period');
  {
    const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
    const [tab, period] = path.split('/');
    if (period) history.replaceState(null, '', `#/${TABS.includes(tab) ? tab : 'overview'}/day/${todayIso()}${query ? '?' + query : ''}`);
  }
  route = parseHash();
  // ?demo shows the simulated data even when Supabase is configured.
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || new URLSearchParams(location.search).has('demo')) {
    $('demo-banner').classList.remove('hidden');
    loadLocalGoals();
    setStatus('demo', 'Demo · live');
    ctx.source = createDemoSource();
    ctx.source.start(onData);
    return;
  }
  const { createSupabaseSource } = await import('./data-supabase.js');
  const src = createSupabaseSource(SUPABASE_URL, SUPABASE_ANON_KEY);
  ctx.source = src;
  if (!(await src.session())) {
    setStatus('', 'Signed out');
    $('goals-btn').classList.add('hidden'); // settings need a signed-in account
    $('signin-card').classList.remove('hidden');
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    $('ios-tip').classList.toggle('hidden', !ios || standalone);
    $('google-signin-btn').addEventListener('click', async () => {
      $('google-signin-btn').disabled = true;
      const { error } = await src.signInWithGoogle();
      if (error) { $('signin-msg').textContent = /provider is not enabled/i.test(error.message) ? 'Google sign-in is not switched on yet. Use email for now.' : error.message; $('google-signin-btn').disabled = false; }
    });
    $('signin-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = $('signin-password').value;
      if (!pw) { $('signin-msg').textContent = 'Enter your password, or use "Email me a link instead".'; return; }
      $('signin-msg').textContent = 'Signing in…';
      const { error } = await src.signInWithPassword($('signin-email').value, pw);
      $('signin-msg').textContent = error
        ? (/invalid/i.test(error.message) ? 'Wrong email or password. If you have not set a password yet, set one in Settings on a device where you are signed in.' : error.message)
        : 'Signed in.';
    });
    $('signin-link-btn').addEventListener('click', async () => {
      if (!$('signin-email').reportValidity()) return;
      const { error } = await src.signIn($('signin-email').value);
      $('signin-msg').textContent = error
        ? (/rate limit/i.test(error.message) ? 'Too many sign-in emails were sent in the last hour. Use your password, or try again later.' : error.message)
        : 'Check your email for the sign-in link.';
    });
    src.onAuth(s => { if (s) location.reload(); });
    return;
  }
  const pending = sessionStorage.getItem('googleFinish');
  if (pending) {
    sessionStorage.removeItem('googleFinish');
    const { code, state } = JSON.parse(pending);
    const status = await src.finishGoogle(code, state).catch(() => 'failed');
    history.replaceState(null, '', `${location.pathname}${location.search}#/overview?google=${encodeURIComponent(status)}`);
  }
  // Whose data: your own, or a profile someone shared with you (remembered per device).
  let shares = { mine: [], withMe: [] };
  try { shares = await src.shares(); } catch (e) { console.error('shares', e); }
  const profiles = [{ id: src.me, label: 'You' }, ...shares.withMe.map(s => ({ id: s.owner_id, label: s.owner_name || s.owner_email, email: s.owner_email }))];
  const saved = localStorage.getItem('profile');
  const current = profiles.find(p => p.id === saved) || profiles[0];
  src.setProfile(current.id);
  const viewingOther = current.id !== src.me;
  if (profiles.length > 1) {
    const sel = $('profile-select');
    sel.innerHTML = profiles.map(p => `<option value="${p.id}">${esc(p.label)}</option>`).join('');
    sel.value = current.id;
    sel.classList.remove('hidden');
    sel.addEventListener('change', () => { localStorage.setItem('profile', sel.value); location.reload(); });
  }
  // Before any data loads, so dates and times are read on the right clock.
  let zone = null;
  try { zone = await src.syncZone(); } catch (e) { console.error('time zone', e); }
  if (viewingOther) {
    const clock = zone ? `Times are theirs (${esc(zone.replace(/_/g, ' '))}).` : 'Their time zone isn’t saved yet, so times are yours.';
    $('viewing-banner').innerHTML = `Viewing <strong>${esc(current.label)}</strong>'s data (shared by ${esc(current.email)}). Read-only. ${clock}`;
    $('viewing-banner').classList.remove('hidden');
    $('goals-box').classList.add('hidden'); $('goals-reset').classList.add('hidden'); $('goals-save').classList.add('hidden');
    $('goals-readonly').classList.remove('hidden');
  }
  setupSharing(src, shares);

  try { applyGoals(await src.getGoals()); } catch (e) { console.error('goals', e); }
  goalStore = { save: (g) => src.saveGoals(g) };
  $('account-box').classList.remove('hidden');
  $('set-password-btn').addEventListener('click', async () => {
    const pw = $('new-password').value;
    if (pw.length < 8) { $('password-msg').textContent = 'Use at least 8 characters.'; return; }
    const { error } = await src.setPassword(pw);
    if (error && /session/i.test(error.message)) { $('password-msg').textContent = 'Your sign-in has ended. Reloading so you can sign in again…'; setTimeout(() => location.reload(), 1500); return; }
    $('password-msg').textContent = error ? 'Could not set password: ' + error.message : 'Password set. Sign in on your phone with your email and this password.';
    if (!error) $('new-password').value = '';
  });
  if (viewingOther) setupViewedSync(src); else setupGoogle(src);
  $('signout-btn').classList.remove('hidden');
  $('signout-btn').addEventListener('click', () => src.signOut());
  setStatus('', 'Connecting…');
  src.start(onData, (st, msg) => setStatus(st === 'live' ? 'live' : '', st === 'live' ? 'Live' : st === 'error' ? 'Error: ' + msg : 'Reconnecting…'));
}
/* ---------- Goals ---------- */
let goalStore = { save: async () => saveLocalGoals() };
function autoNote() {
  const v = ctx.data ? autoKcal(ctx.data.days, todayIso()) : null;
  return v ? `Right now that is ${v} kcal. It updates as new days arrive.` : `Needs ${AUTO_KCAL.minDays} days of data. Until then ${G.kcal} kcal is used.`;
}
function openGoals() {
  $('goals-fields').innerHTML = Object.entries(LIMITS).map(([k, l]) => `
    <label for="goal-${k}"><span>${l.label}<small>${l.unit}</small></span>
      <input id="goal-${k}" name="${k}" type="number" inputmode="decimal" min="${l.min}" max="${l.max}" step="${l.step}" value="${G[k]}"${k === 'kcal' && G.kcalAuto ? ' readonly' : ''} required></label>
    ${k === 'kcal' ? `<label class="goal-auto"><input type="checkbox" id="goal-kcalAuto" name="kcalAuto"${G.kcalAuto ? ' checked' : ''}><span>Set automatically from my last ${AUTO_KCAL.days} days<small>${autoNote()}</small></span></label>` : ''}`).join('');
  $('goal-kcalAuto').addEventListener('change', (e) => { $('goal-kcal').readOnly = e.target.checked; });
  $('goals-msg').textContent = '';
  $('goals-dlg').showModal();
}
$('goals-btn').addEventListener('click', openGoals);
$('goals-cancel').addEventListener('click', () => $('goals-dlg').close());
$('goals-reset').addEventListener('click', () => {
  const defaults = { steps: 10000, kcal: 600, activeMin: 45, sleepHours: 8, maxHr: 0 };
  for (const [k, v] of Object.entries(defaults)) $('goal-' + k).value = v;
  $('goal-kcalAuto').checked = true; $('goal-kcal').readOnly = true;
});
$('goals-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!$('goals-save').offsetParent) return; // read-only while viewing someone else's profile
  const form = new FormData(e.target);
  const next = Object.fromEntries([...form].map(([k, v]) => [k, Number(v)]));
  next.kcalAuto = form.has('kcalAuto');
  const before = { ...G };
  applyGoals(next);
  if (ctx.data) refreshAuto(ctx.data.days, todayIso());
  $('goals-save').disabled = true;
  try {
    await goalStore.save({ ...G });
    $('goals-dlg').close();
    if (ctx.data) ctx.scores = S.computeAll(ctx.data.days); // sleep score and strain depend on settings
    show({ quiet: true });
  } catch (err) {
    Object.assign(G, before);
    $('goals-msg').textContent = 'Could not save: ' + err.message;
  } finally { $('goals-save').disabled = false; }
});

/* ---------- Sharing ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function setupSharing(src, shares) {
  $('sharing-box').classList.remove('hidden');
  const render = () => {
    $('share-out').innerHTML = shares.mine.map(s => `<li><span>${esc(s.viewer_email)}${s.owner_name ? ` <span class="subtle">· sees you as ${esc(s.owner_name)}</span>` : ''}</span>
      <button type="button" class="chip" data-out="${esc(s.viewer_email)}">Stop sharing</button></li>`).join('')
      || '<li><span class="subtle">Not shared with anyone.</span></li>';
    $('share-in-box').classList.toggle('hidden', !shares.withMe.length);
    $('share-in').innerHTML = shares.withMe.map(s => `<li><span>${esc(s.owner_name || s.owner_email)} <span class="subtle">· ${esc(s.owner_email)}</span></span>
      <button type="button" class="chip" data-in="${esc(s.owner_id)}" data-email="${esc(s.viewer_email)}">Remove</button></li>`).join('');
  };
  const reload = async () => { shares = await src.shares(); render(); };
  $('share-out').onclick = async (e) => {
    const email = e.target.dataset?.out; if (!email) return;
    if (!confirm(`Stop sharing your data with ${email}? They lose access immediately.`)) return;
    try { await src.removeShare(src.me, email); await reload(); $('share-msg').textContent = `Stopped sharing with ${email}.`; }
    catch (err) { $('share-msg').textContent = 'Could not stop sharing: ' + err.message; }
  };
  $('share-in').onclick = async (e) => {
    const owner = e.target.dataset?.in; if (!owner) return;
    if (!confirm('Remove this shared profile? The owner would have to share again for you to see it.')) return;
    try {
      await src.removeShare(owner, e.target.dataset.email);
      if (localStorage.getItem('profile') === owner) localStorage.removeItem('profile');
      location.reload();
    } catch (err) { $('share-msg').textContent = 'Could not remove: ' + err.message; }
  };
  for (const id of ['share-email', 'share-name']) $(id).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('share-add').click(); } };
  $('new-password').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('set-password-btn').click(); } };
  $('share-add').onclick = async () => {
    const input = $('share-email');
    const email = input.value.trim().toLowerCase();
    if (!input.checkValidity() || !email.includes('@')) { $('share-msg').textContent = 'Enter a valid email address.'; return; }
    $('share-add').disabled = true;
    try {
      await src.addShare(email, $('share-name').value);
      input.value = ''; await reload();
      $('share-msg').textContent = `Shared. ${email} can now sign in to Vitals with that email and pick your name from the menu at the top.`;
    } catch (err) {
      $('share-msg').textContent = /duplicate|unique/i.test(err.message) ? 'Already shared with that email.' : 'Could not share: ' + err.message;
    } finally { $('share-add').disabled = false; }
  };
  render();
}

/* Viewing someone else's profile: show how fresh their data is, but none of their account controls. */
async function setupViewedSync(src) {
  $('google-banner').classList.add('hidden');
  $('sync-btn').classList.add('hidden'); $('reconnect-btn').classList.add('hidden'); $('expiry-text').textContent = '';
  const refresh = async () => {
    try {
      const st = await src.profileStatus();
      $('sync-line').classList.remove('hidden');
      $('sync-text').textContent = st.connected ? (st.last_sync_at ? `Their data synced ${ago(st.last_sync_at)}` : 'Their first sync is running…') : 'They have not connected their watch data yet.';
    } catch (e) { console.error(e); }
  };
  refreshSyncLine = refresh;
  await refresh();
  setInterval(refresh, 60000);
}

/* ---------- Google (Fitbit) connection ---------- */
function ago(t) {
  const m = Math.round((Date.now() - new Date(t)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}
async function setupGoogle(src) {
  const banner = $('google-banner'), btn = $('google-btn'), text = $('google-text');
  let notice = new URLSearchParams(location.hash.split('?')[1] || '').get('google');
  if (notice) setTimeout(() => { notice = null; refresh(); }, 20000);
  const messages = {
    connected: 'Fitbit connected. Importing your data now: today first, then about a year of history over the next hour or so.',
    partial: 'Connected, but not all data types were allowed. Reconnect and tick every box to get sleep, heart and activity.',
    expired: 'That sign-in link expired, or was started from a different account. Please try again from here.',
    failed: 'Google sign-in did not finish. Please try again.',
    access_denied: 'Google access was not granted.',
  };
  $('reconnect-btn').onclick = async () => { $('reconnect-btn').disabled = true; try { await src.connectGoogle(); } catch (e) { console.error(e); $('reconnect-btn').disabled = false; } };
  btn.onclick = async () => { btn.disabled = true; try { await src.connectGoogle(); } catch (e) { text.textContent = e.message; btn.disabled = false; } };
  $('sync-btn').onclick = async () => {
    $('sync-btn').disabled = true; $('sync-text').textContent = 'Syncing…';
    try { await src.syncNow(); } catch (e) { console.error(e); }
    $('sync-btn').disabled = false; refresh();
  };
  async function refresh() {
    let st;
    try { st = await src.googleStatus(); } catch (e) { console.error(e); return; }
    const reconnect = st.connected && /^reconnect_required/.test(st.last_error || '');
    banner.classList.toggle('hidden', st.connected && !reconnect && !notice);
    banner.classList.toggle('warn', reconnect || ['partial', 'expired', 'failed', 'access_denied'].includes(notice));
    if (!st.connected) { text.textContent = messages[notice] || 'Connect your Fitbit Air through Google to start filling this dashboard.'; btn.textContent = 'Connect Fitbit (Google)'; btn.classList.remove('hidden'); }
    else if (reconnect) { text.textContent = 'Google needs you to sign in again (this happens weekly while the app is in testing).'; btn.textContent = 'Reconnect Google'; btn.classList.remove('hidden'); }
    else if (notice) { text.textContent = messages[notice] || ''; btn.textContent = 'Reconnect Google'; btn.classList.toggle('hidden', notice === 'connected'); }
    $('sync-line').classList.toggle('hidden', !st.connected);
    if (st.connected) {
      const hist = st.backfilled_to ? ` · history from ${parse(st.backfilled_to).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}` : '';
      $('sync-text').textContent = (st.last_sync_at ? `Fitbit synced ${ago(st.last_sync_at)}` : 'Fitbit: first sync running…') + hist;
      $('sync-text').title = st.last_error && !reconnect ? `Last sync notes: ${st.last_error}` : '';
      if (st.refresh_expires_at) {
        const days = Math.max(0, Math.round((new Date(st.refresh_expires_at) - Date.now()) / 86400000));
        $('expiry-text').textContent = `Google connection expires ${new Date(st.refresh_expires_at).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} (${days} d). Publish the Google app to remove this limit, then reconnect.`;
      } else {
        $('expiry-text').textContent = st.expiry_known ? 'Google connection does not expire.' : 'Testing-mode connections expire after 7 days. Reconnect after publishing the Google app.';
      }
    }
  }
  refreshSyncLine = refresh;
  await refresh();
  setInterval(refresh, 60000);
}

boot();

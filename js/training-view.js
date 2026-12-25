// Draws the Training view. The numbers come from training.js.
import * as C from './charts.js';
import * as T from './training.js';
import { todayIso, parse, shift, bounds } from './periods.js';
import { syncStatus, ago } from './today-view.js';
import { sentence, todayLabel } from './hero.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const time = (t) => t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const day = (d, o = { weekday: 'short', month: 'short', day: 'numeric' }) => parse(d).toLocaleDateString([], o);
const dur = (min) => (min >= 60 ? `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m` : `${Math.round(min)} min`);
const km = (m) => (m ? `${(m / 1000).toFixed(1)} km` : '–');
const dot = (kind) => `<i class="kind kind-${kind.toLowerCase()}"></i>`;

let month = null, picked = null, redraw = () => {};
let cache = { at: 0, profile: null, value: null };
export const expireWorkouts = () => { cache.at = 0; };
async function load(source) {
  if (cache.profile === source.profile && Date.now() - cache.at < 60000) return cache.value;
  const rows = await source.workouts();
  cache = { at: Date.now(), profile: source.profile, value: rows && T.sessions(rows) };
  return cache.value;
}

function message(headline, detail = '') {
  $('tr-headline').textContent = headline;
  $('tr-date').textContent = todayLabel();
  $('tr-sub').textContent = detail;
  $('tr-body').classList.add('hidden');
}

export async function renderTraining(ctx, token, isCurrent) {
  const { source } = ctx;
  if (source.mode === 'live' && source.profile !== source.me) return message('Workouts are private to their owner.', 'They aren’t part of what’s shared with you.');
  if (cache.profile !== source.profile) message('Loading your workouts…');
  let list;
  try { list = await load(source); }
  catch (e) { console.error(e); if (isCurrent(token)) message('Couldn’t load your workouts.', e.message); return; }
  if (!isCurrent(token)) return;
  if (!list?.length) return message('No workouts recorded yet.', 'Workouts appear here after your watch syncs. If you expected some, reconnect Google and allow activity data.');
  $('tr-body').classList.remove('hidden');
  redraw = () => draw(list);
  draw(list);

  if (source.mode !== 'live') return;
  const st = await syncStatus(source);
  if (isCurrent(token) && st?.last_sync_at) $('tr-sub').textContent += ` Last sync ${ago(new Date(st.last_sync_at), new Date())}.`;
}

function draw(list) {
  const today = todayIso();
  const w = T.weekCompare(list, today);
  const n = w.now.count, sessions = `${n} workout${n === 1 ? '' : 's'}`;
  const phrase = { more: 'more than usual', less: 'less than usual', about: 'about your usual' }[w.verdict];
  $('tr-date').textContent = todayLabel();
  $('tr-headline').innerHTML = sentence(n === 0 ? { lead: 'No workouts yet this week.' }
    : { lead: `${sessions} so far this week.`, accent: `${dur(w.now.min).replace(' ', '\u00a0')}${phrase ? `, ${phrase}` : ''}.` });
  $('tr-sub').textContent = w.usual
    ? `By this day of the week you usually have ${dur(w.usual.min)} (average of the last ${w.weeks} weeks). Strength sessions: ${w.now.strength}, usually ${Math.round(w.usual.strength * 10) / 10}.`
    : 'A “usual week” needs at least 2 earlier weeks of workouts.';

  const last = list[list.length - 1];
  $('tr-last-when').textContent = `${day(last.date)}, ${time(last.start)}`;
  $('tr-last').innerHTML = `<p class="advice">${dot(last.kind)} ${esc(last.name)}</p>
    <dl class="facts">${[['Active time', dur(last.min)], ['Calories', last.kcal == null ? '–' : `${C.fmt(last.kcal)} kcal`], ['Avg heart rate', last.hr == null ? '–' : `${last.hr} bpm`], ['Distance', km(last.distanceM)]]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

  const parts = T.split(list, today);
  $('tr-split').innerHTML = parts.map(p => `<li><span>${dot(p.kind)} ${p.kind} <span class="subtle">${p.count}</span></span>
    <span class="track"><span class="fill kind-${p.kind.toLowerCase()}" style="width:${p.share * 100}%"></span></span>
    <span class="num">${p.min < 60 ? `${p.min} min` : `${Math.round(p.min / 60)} h`}</span></li>`).join('') || '<li><span class="subtle">Nothing in the last 90 days.</span></li>';

  const weeks = T.weekly(list, today), blue = C.css('--series-1');
  C.columns($('tr-weeks'), weeks.map(x => ({
    label: day(x.start, { month: 'short', day: 'numeric' }), value: x.min,
    tip: `<div class="t-h">Week of ${day(x.start, { month: 'short', day: 'numeric' })}</div><div class="t-row"><i style="background:${blue}"></i><b>${x.min == null ? '–' : dur(x.min)}</b>&nbsp;${x.count ?? 0} workouts</div>`,
  })), { color: blue, highlight: weeks.length - 1, label: 'Active workout minutes per week', tickEvery: innerWidth < 640 ? 4 : 2, yFormat: C.fmt });
  C.table($('tr-weeks-table'), ['Week of', 'Workouts', 'Active time', 'Strength'], weeks.map(x => [day(x.start, { month: 'short', day: 'numeric' }), x.count ?? '–', x.min == null ? '–' : dur(x.min), x.strength ?? '–']));

  // Month calendar; tap a day to list it underneath.
  month ||= today;
  $('tr-month').textContent = day(month, { month: 'long', year: 'numeric' });
  $('tr-prev').disabled = bounds('month', month).start <= list[0].date;
  $('tr-next').disabled = bounds('month', month).end >= today;
  $('tr-prev').onclick = () => { month = shift('month', month, -1); picked = null; redraw(); };
  $('tr-next').onclick = () => { month = shift('month', month, 1); picked = null; redraw(); };
  $('tr-cal').innerHTML = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<span class="cal-head">${d}</span>`).join('')
    + T.monthGrid(list, month).map(c => {
      if (!c) return '<span></span>';
      const t = T.totals(c.list), kinds = [...new Set(c.list.map(x => x.kind))];
      return `<button type="button" class="cal-day${c.date === today ? ' is-today' : ''}" data-date="${c.date}" aria-pressed="${c.date === picked}"
        aria-label="${day(c.date)}: ${t.count ? `${t.count} workouts, ${dur(t.min)}, ${kinds.join(', ')}` : 'no workouts'}">
        <span>${parse(c.date).getDate()}</span><span class="cal-dots">${kinds.map(dot).join('')}</span><small>${t.count ? `${t.min}m` : ''}</small></button>`;
    }).join('');
  $('tr-cal').onclick = (e) => { const b = e.target.closest('[data-date]'); if (b) { picked = b.dataset.date; redraw(); } };
  $('tr-legend').innerHTML = T.KINDS.map(k => `<span>${dot(k)}${k}</span>`).join('');
  const onDay = picked ? list.filter(x => x.date === picked) : [];
  $('tr-picked').innerHTML = !picked ? 'Tap a day to see its workouts.' : `<b>${day(picked)}:</b> ${onDay.length
    ? onDay.map(x => `${esc(x.name)} at ${time(x.start)}, ${dur(x.min)}`).join(' · ') : 'no workouts recorded.'}`;

  const recent = list.slice(-20).reverse();
  $('tr-list').innerHTML = recent.map(x => `<li>
    <span>${dot(x.kind)} <b>${esc(x.name)}</b> <span class="subtle">${day(x.date)}, ${time(x.start)}${x.overlaps ? ' · overlaps the entry before it' : ''}</span></span>
    <span class="subtle">${[dur(x.min), x.distanceM ? km(x.distanceM) : null, x.hr ? `${x.hr} bpm` : null, x.kcal != null ? `${C.fmt(x.kcal)} kcal` : null].filter(Boolean).join(' · ')}</span></li>`).join('');
}

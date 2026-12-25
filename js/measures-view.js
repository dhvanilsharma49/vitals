// The VO2 max and blood oxygen cards on the Heart tab.
import * as C from './charts.js';
import * as M from './measures.js';
import { bounds, addDays, parse, todayIso } from './periods.js';

const day = (d) => parse(d).toLocaleDateString([], { month: 'short', day: 'numeric', year: d.slice(0, 4) === todayIso().slice(0, 4) ? undefined : 'numeric' });
const one = (v) => (Math.round(v * 10) / 10).toFixed(1);

let cache = { at: 0, profile: null, value: null };
export const expireMeasures = () => { cache.at = 0; };
async function load(source) {
  if (cache.profile === source.profile && Date.now() - cache.at < 60000) return cache.value;
  cache = { at: Date.now(), profile: source.profile, value: await source.measurements() };
  return cache.value;
}

const CARDS = [
  { kind: 'vo2_max', title: 'VO₂ max', unit: 'mL/kg/min', dayDays: 90, note: (p) => (p.level ? `Fitness level: ${p.level}` : 'An estimate from your watch.') },
  { kind: 'spo2', title: 'Blood oxygen', unit: '%', dayDays: 30, note: (p) => (p.low != null && p.high != null ? `Overnight range ${one(p.low)}–${one(p.high)}%` : 'Overnight average.') },
];

export async function renderMeasures(ctx, period, date, root) {
  // A placeholder added now; if the tab is redrawn while we wait, it is thrown away and we stop.
  const slot = document.createElement('div');
  slot.className = 'grid span-12';
  root.appendChild(slot);
  const message = (text) => { slot.innerHTML = `<section class="card span-12"><p class="subtle">${text}</p></section>`; };
  let rows;
  try { rows = await load(ctx.source); }
  catch (e) { console.error(e); if (slot.isConnected) message('Couldn’t load VO₂ max and blood oxygen.'); return; }
  if (!slot.isConnected) return;
  if (!rows) return message('VO₂ max and blood oxygen are private to their owner.');

  slot.innerHTML = CARDS.map(c => `<section class="card span-6">
    <div class="card-head"><h2>${c.title}</h2><span class="subtle" id="m-${c.kind}-when"></span></div>
    <p class="measure"><b id="m-${c.kind}-value">–</b> <span class="subtle">${c.unit}</span></p>
    <p class="subtle" id="m-${c.kind}-note"></p>
    <div class="chart" id="m-${c.kind}" style="--h:180px"></div>
    <details class="table-view" id="m-${c.kind}-table"><summary>View as table</summary></details></section>`).join('');

  const $ = (id) => document.getElementById(id);
  const span = bounds(period, date);
  for (const c of CARDS) {
    const start = period === 'day' ? addDays(date, -(c.dayDays - 1)) : span.start;
    const { points, latest } = M.pick(M.series(rows, c.kind), start, span.end);
    if (latest) {
      $(`m-${c.kind}-value`).textContent = one(latest.value);
      // Say when the reading is from, so an old one is never taken for today's.
      $(`m-${c.kind}-when`).textContent = latest.date === date ? (date === todayIso() ? 'today' : day(date)) : `last reading ${day(latest.date)}`;
      $(`m-${c.kind}-note`).textContent = c.note(latest);
    } else $(`m-${c.kind}-note`).textContent = 'No readings yet.';
    C.line($(`m-${c.kind}`), points.map(p => ({ x: parse(p.date), y: p.value, date: p.date })), {
      color: C.css('--series-1'), unit: c.unit, label: `${c.title} trend`, yFormat: one,
      xFormat: t => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }),
      onPick: p => ctx.go({ period: 'day', date: p.date }),
    });
    C.table($(`m-${c.kind}-table`), ['Date', c.unit], points.slice().reverse().map(p => [day(p.date), one(p.value)]));
  }
}

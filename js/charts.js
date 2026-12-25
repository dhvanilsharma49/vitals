// Small, dependency-free SVG chart helpers. Each chart re-renders on resize.
const NS = 'http://www.w3.org/2000/svg';
const tip = () => document.getElementById('tooltip');

export const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() ||
  getComputedStyle(document.querySelector('.viz-root')).getPropertyValue(name).trim();

export const fmt = (n) => {
  if (n == null || Number.isNaN(n)) return '–';
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, '') + 'M';
  if (Math.abs(n) >= 10000) return (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'K';
  return Math.round(n).toLocaleString();
};

function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

function svgFor(container) {
  container.innerHTML = '';
  const w = container.clientWidth || 300;
  const h = container.clientHeight || 200;
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img' }, container);
  return { svg, w, h };
}

export function showTip(evt, html) {
  const t = tip();
  t.innerHTML = html;
  t.classList.add('on');
  const pad = 14;
  const r = t.getBoundingClientRect();
  let x = evt.clientX + pad, y = evt.clientY - r.height - pad;
  if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - pad;
  if (y < 8) y = evt.clientY + pad;
  t.style.left = x + 'px';
  t.style.top = y + 'px';
}
export const hideTip = () => tip().classList.remove('on');

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

// Path for a column with a 4px rounded top and square baseline.
function colPath(x, y, w, h, r = 4) {
  if (h <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/**
 * Column chart. data: [{label, value, tip}] or, stacked, [{label, parts: [{value, color}], tip}].
 * Missing values (null) draw nothing. onPick(i) makes each column tappable (drill down).
 */
export function columns(container, data, { color, ref, highlight, label = 'Columns', tickEvery = 1, yFormat = fmt, onPick, valueLabel = true } = {}) {
  const { svg, w, h } = svgFor(container);
  svg.setAttribute('aria-label', label);
  const total = d => (d.parts ? d.parts.reduce((a, p) => a + (p.value || 0), 0) : d.value);
  const m = { t: 16, r: ref ? 48 : 8, b: 22, l: 40 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const max = niceMax(Math.max(1, ...data.map(d => total(d) || 0), ref ? ref.value : 0));
  const y = v => m.t + ih - (v / max) * ih;
  [0, max / 2, max].forEach(t => {
    el('line', { x1: m.l, x2: m.l + iw, y1: y(t), y2: y(t), class: t === 0 ? 'base-line' : 'grid-line' }, svg);
    el('text', { x: m.l - 6, y: y(t) + 4, 'text-anchor': 'end' }, svg).textContent = yFormat(t);
  });
  const band = iw / data.length;
  const bw = Math.min(24, Math.max(3, band - 2));
  const g = el('g', {}, svg);
  data.forEach((d, i) => {
    const x = m.l + i * band + (band - bw) / 2;
    const grp = el('g', { class: 'bar' + (i === highlight ? ' on' : '') }, g);
    if (d.parts) {
      // Stacked: 2px surface gap between segments; only the top segment gets the rounded end.
      let acc = 0;
      const live = d.parts.filter(p => p.value > 0);
      live.forEach((p, k) => {
        const y0 = y(acc), y1 = y(acc + p.value);
        const top = k === live.length - 1;
        const hgt = Math.max(0, y0 - y1 - (k > 0 ? 2 : 0));
        el('path', { d: top ? colPath(x, y1, bw, hgt) : `M${x},${y1}h${bw}v${hgt}h${-bw}Z`, fill: p.color }, grp);
        acc += p.value;
      });
    } else if (d.value != null) {
      el('path', { d: colPath(x, y(d.value), bw, m.t + ih - y(d.value)), fill: color }, grp);
    }
    if (i % tickEvery === 0 || (tickEvery === 1 && i === data.length - 1)) {
      el('text', { x: x + bw / 2, y: h - 6, 'text-anchor': 'middle' }, svg).textContent = d.label;
    }
    const hit = el('rect', { x: m.l + i * band, y: m.t, width: band, height: ih, class: 'hit' + (onPick ? ' pick' : '') }, svg);
    hit.addEventListener('pointermove', e => { g.classList.add('dim'); grp.classList.add('on'); showTip(e, d.tip); });
    hit.addEventListener('pointerleave', () => { g.classList.remove('dim'); if (i !== highlight) grp.classList.remove('on'); hideTip(); });
    if (onPick) hit.addEventListener('click', () => { hideTip(); onPick(i); });
  });
  if (valueLabel && highlight != null && data[highlight] && total(data[highlight]) > 0) {
    const v = total(data[highlight]);
    el('text', { x: m.l + highlight * band + band / 2, y: y(v) - 5, 'text-anchor': 'middle', style: 'fill:var(--text-primary);font-weight:600' }, svg).textContent = yFormat(v);
  }
  if (ref) {
    const ry = y(ref.value);
    el('line', { x1: m.l, x2: m.l + iw, y1: ry, y2: ry, class: 'ref-line' }, svg);
    el('text', { x: m.l + iw + 4, y: ry - 2 }, svg).textContent = ref.label;
    el('text', { x: m.l + iw + 4, y: ry + 11 }, svg).textContent = yFormat(ref.value);
  }
}

/** Line chart with crosshair. points: [{x: Date|number, y}] */
export function line(container, points, { color, label = 'Line', unit = '', xFormat, tipFormat, yPad = 0.1, refs = [], minY, onPick, endLabel = true, yFormat = fmt } = {}) {
  const { svg, w, h } = svgFor(container);
  svg.setAttribute('aria-label', label);
  if (!points.length) { container.insertAdjacentHTML('beforeend', '<p class="subtle empty">No data for this period.</p>'); return; }
  const m = { t: 12, r: 44, b: 20, l: 34 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const xs = points.map(p => +p.x), ys = points.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const span = (hi - lo) || 1;
  lo = Math.floor(minY ?? (lo - span * yPad)); hi = Math.ceil(hi + span * yPad);
  const X = v => (x1 === x0 ? m.l + iw / 2 : m.l + ((v - x0) / (x1 - x0)) * iw);
  const Y = v => m.t + ih - ((v - lo) / ((hi - lo) || 1)) * ih;
  [lo, Math.round((lo + hi) / 2), hi].forEach((t, i) => {
    el('line', { x1: m.l, x2: m.l + iw, y1: Y(t), y2: Y(t), class: i === 0 ? 'base-line' : 'grid-line' }, svg);
    el('text', { x: m.l - 6, y: Y(t) + 4, 'text-anchor': 'end' }, svg).textContent = yFormat(t);
  });
  if (xFormat && points.length <= 14) {
    // Few points: label the points themselves, thinned to fit.
    const stride = Math.ceil(points.length / Math.max(2, Math.floor(iw / 60)));
    points.forEach((p, i) => {
      if (i % stride && i !== points.length - 1) return;
      const anchor = points.length === 1 ? 'middle' : i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle';
      el('text', { x: X(+p.x), y: h - 4, 'text-anchor': anchor }, svg).textContent = xFormat(+p.x);
    });
  } else if (xFormat) {
    const n = Math.max(2, Math.min(6, Math.floor(iw / 70)));
    for (let i = 0; i <= n; i++) {
      const v = x0 + (i / n) * (x1 - x0);
      el('text', { x: X(v), y: h - 4, 'text-anchor': i === 0 ? 'start' : i === n ? 'end' : 'middle' }, svg).textContent = xFormat(v);
    }
  }
  refs.forEach(r => {
    el('line', { x1: m.l, x2: m.l + iw, y1: Y(r.value), y2: Y(r.value), class: 'ref-line' }, svg);
    el('text', { x: m.l + iw + 4, y: Y(r.value) + 4 }, svg).textContent = `${r.label} ${fmt(r.value)}`;
  });
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(+p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
  el('path', { d: `${d}L${X(x1)},${m.t + ih}L${X(x0)},${m.t + ih}Z`, fill: color, 'fill-opacity': 0.1 }, svg);
  el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
  const last = points[points.length - 1];
  el('circle', { cx: X(+last.x), cy: Y(last.y), r: 4, fill: color, stroke: css('--surface-1'), 'stroke-width': 2 }, svg);
  if (endLabel && !refs.length) el('text', { x: X(+last.x) + 8, y: Y(last.y) + 4, style: 'fill:var(--text-primary);font-weight:600' }, svg).textContent = yFormat(last.y);

  const xh = el('line', { y1: m.t, y2: m.t + ih, class: 'xhair', visibility: 'hidden' }, svg);
  const dot = el('circle', { r: 4, fill: color, stroke: css('--surface-1'), 'stroke-width': 2, visibility: 'hidden' }, svg);
  const hit = el('rect', { x: m.l, y: m.t, width: iw, height: ih, class: 'hit' + (onPick ? ' pick' : '') }, svg);
  let pick = null;
  const track = e => {
    const rect = svg.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (w / rect.width);
    const v = x0 + ((px - m.l) / iw) * (x1 - x0);
    let best = points[0];
    for (const p of points) if (Math.abs(+p.x - v) < Math.abs(+best.x - v)) best = p;
    const cx = X(+best.x), cy = Y(best.y);
    xh.setAttribute('x1', cx); xh.setAttribute('x2', cx); xh.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', cx); dot.setAttribute('cy', cy); dot.setAttribute('visibility', 'visible');
    pick = best;
    showTip(e, `<div class="t-h">${(tipFormat || xFormat || String)(+best.x)}</div><div class="t-row"><i style="background:${color}"></i><b>${yFormat(best.y)}</b>&nbsp;${unit}</div>`);
  };
  hit.addEventListener('pointermove', track);
  hit.addEventListener('pointerdown', track);
  if (onPick) hit.addEventListener('click', e => { track(e); hideTip(); if (pick) onPick(pick); });
  hit.addEventListener('pointerleave', () => { xh.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); hideTip(); });
}

/** Hypnogram: stages [{stage, start, end}] on rows Awake/REM/Light/Deep. */
export const STAGES = [
  { key: 'awake', name: 'Awake', var: '--stage-awake', ink: 'dark' },
  { key: 'rem', name: 'REM', var: '--stage-rem', ink: 'dark' },
  { key: 'light', name: 'Light', var: '--stage-light', ink: 'light' },
  { key: 'deep', name: 'Deep', var: '--stage-deep', ink: 'light' },
];
export function hypnogram(container, stages, { timeFormat }) {
  const { svg, w, h } = svgFor(container);
  svg.setAttribute('aria-label', 'Sleep stages through the night');
  if (!stages.length) return;
  const m = { t: 4, r: 6, b: 18, l: 44 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const t0 = +stages[0].start, t1 = +stages[stages.length - 1].end;
  const X = t => m.l + ((t - t0) / (t1 - t0)) * iw;
  const rowH = ih / STAGES.length;
  STAGES.forEach((s, i) => {
    el('text', { x: m.l - 8, y: m.t + i * rowH + rowH / 2 + 4, 'text-anchor': 'end' }, svg).textContent = s.name;
    el('line', { x1: m.l, x2: m.l + iw, y1: m.t + (i + 1) * rowH, y2: m.t + (i + 1) * rowH, class: 'grid-line' }, svg);
  });
  stages.forEach(seg => {
    const i = STAGES.findIndex(s => s.key === seg.stage);
    if (i < 0) return;
    const x = X(+seg.start), wd = Math.max(1, X(+seg.end) - x - 1);
    const r = el('rect', { x, y: m.t + i * rowH + 3, width: wd, height: rowH - 6, rx: Math.min(4, wd / 2), fill: css(STAGES[i].var), class: 'bar' }, svg);
    const mins = Math.round((seg.end - seg.start) / 60000);
    const hit = el('rect', { x: x - 1, y: m.t, width: wd + 2, height: ih, class: 'hit' }, svg);
    const html = `<div class="t-h">${timeFormat(seg.start)} – ${timeFormat(seg.end)}</div><div class="t-row"><i style="background:${css(STAGES[i].var)}"></i><b>${STAGES[i].name}</b>&nbsp;${mins} min</div>`;
    hit.addEventListener('pointermove', e => showTip(e, html));
    hit.addEventListener('pointerleave', hideTip);
    void r;
  });
  const n = Math.max(2, Math.min(4, Math.floor(iw / 110)));
  for (let k = 0; k <= n; k++) {
    const t = t0 + (k / n) * (t1 - t0);
    el('text', { x: X(t), y: h - 3, 'text-anchor': k === 0 ? 'start' : k === n ? 'end' : 'middle' }, svg).textContent = timeFormat(t);
  }
}

/** Tall segmented bar (28px) with in-block share labels and a legend. */
export function segmented(container, parts) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  container.innerHTML = '';
  const bar = document.createElement('div');
  bar.className = 'bar28';
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', parts.map(p => `${p.name} ${p.display} (${Math.round(p.value / total * 100)}%)`).join(', '));
  container.appendChild(bar);
  parts.filter(p => p.value > 0).forEach(p => {
    const d = document.createElement('div');
    const pct = Math.round(p.value / total * 100);
    d.style.flex = `${p.value} 1 0`;
    d.style.background = css(p.var);
    if (p.ink === 'light') d.classList.add('ink-light');
    d.dataset.label = `${pct}%`;
    d.tabIndex = 0;
    d.addEventListener('pointermove', e => showTip(e, `<div class="t-row"><i style="background:${css(p.var)}"></i><b>${p.name}</b>&nbsp;${p.display} · ${pct}%</div>`));
    d.addEventListener('pointerleave', hideTip);
    bar.appendChild(d);
  });
  // Print the share inside a block only where it fits.
  requestAnimationFrame(() => {
    for (const d of bar.children) d.textContent = d.clientWidth >= 38 ? d.dataset.label : '';
  });
  const lg = document.createElement('div');
  lg.className = 'legend';
  lg.innerHTML = parts.map(p => `<span><i style="background:${css(p.var)}"></i>${p.name} ${p.display}</span>`).join('');
  container.appendChild(lg);
}

/** Score ring. Track is the same hue at low opacity (lighter step of the same ramp). */
export function ring(value, max, color, size = 88, stroke = 9) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, value / max));
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-opacity=".18" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}" transform="rotate(-90 ${size / 2} ${size / 2})"
      style="transition:stroke-dashoffset .8s ease"/>
  </svg>`;
}

/** Sparkline: de-emphasis gray with the current point in the accent. */
export function sparkline(values, accent, w = 120, h = 28) {
  if (values.length < 2) return '';
  const lo = Math.min(...values), hi = Math.max(...values), span = (hi - lo) || 1;
  const X = i => 2 + (i / (values.length - 1)) * (w - 6);
  const Y = v => h - 4 - ((v - lo) / span) * (h - 8);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const li = values.length - 1;
  return `<svg width="100%" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${d}" fill="none" stroke="var(--axis)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    <path d="M${X(li)},${Y(values[li])}h0" stroke="${accent}" stroke-width="7" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

/** Small daily trend against a dashed baseline. Days with no data ({value: null}) are left as gaps. */
export function trend(container, points, { base = null, color, label = 'Trend', w = 140, h = 44 } = {}) {
  const vals = points.map(p => p.value).filter(v => v != null);
  if (!vals.length) { container.innerHTML = '<p class="subtle">No data in this period.</p>'; return; }
  const all = base == null ? vals : [...vals, base];
  const lo = Math.min(...all), hi = Math.max(...all);
  const X = i => 3 + (i / Math.max(1, points.length - 1)) * (w - 6);
  const Y = v => (hi === lo ? h / 2 : h - 4 - ((v - lo) / (hi - lo)) * (h - 8));
  let d = '', pen = false, dots = '';
  points.forEach((p, i) => {
    if (p.value == null) { pen = false; return; }
    const at = `${X(i).toFixed(1)},${Y(p.value).toFixed(1)}`;
    d += `${pen ? 'L' : 'M'}${at}`;
    pen = true;
    dots += `M${at}h0`;
  });
  const path = (attrs) => `<path fill="none" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" ${attrs}/>`;
  container.innerHTML = `<svg width="100%" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${label}">
    ${base == null ? '' : path(`d="M3,${Y(base)}H${w - 3}" stroke="var(--axis)" stroke-width="1.5" stroke-dasharray="4 3"`)}
    ${path(`d="${d}" stroke="${color}" stroke-width="2"`)}
    ${path(`d="${dots}" stroke="${color}" stroke-width="4"`)}
  </svg>`;
}

/** Fill a <details> table view. */
export function table(details, headers, rows) {
  const keep = details.querySelector('summary').outerHTML;
  details.innerHTML = keep + `<div class="scroll"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${
    rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// Pull down from the top of the page to sync (touch screens). The browser's own
// pull-to-reload is switched off once this is active, so the two never fight.
const PULL_AT = 64;   // indicator travel, in px, that counts as "release to sync"
const MAX = 96;

/** What a drag of (dx, dy) from the start of a touch means. */
export function pull(dx, dy) {
  if (dy <= 0 || Math.abs(dx) > dy) return { travel: 0, armed: false };
  const travel = Math.min(MAX, dy / 2); // half speed, so it takes a deliberate pull
  return { travel, armed: travel >= PULL_AT };
}

export function attachPull({ enabled, onRefresh }) {
  const el = document.createElement('div');
  el.className = 'pull';
  el.setAttribute('role', 'status');
  el.innerHTML = '<i aria-hidden="true"></i><span></span>';
  document.body.append(el);
  const label = el.querySelector('span');
  let from = null, state = null, busy = false, timer = 0;

  const paint = (travel, text) => {
    el.style.setProperty('--travel', `${travel}px`);
    el.classList.toggle('show', travel > 0);
    if (label.textContent !== text) label.textContent = text;
  };
  const reset = () => { from = state = null; if (!busy) paint(0, ''); };

  document.addEventListener('touchstart', (e) => {
    from = null;
    if (busy || e.touches.length !== 1 || scrollY > 0 || !enabled() || e.target.closest('dialog, input, select, textarea')) return;
    from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    state = null;
    clearTimeout(timer);
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!from) return;
    const dx = e.touches[0].clientX - from.x, dy = e.touches[0].clientY - from.y;
    const next = pull(dx, dy);
    // A sideways or upward first movement is a swipe or a scroll: leave it alone for this touch.
    if (!state && !next.travel) { if (Math.abs(dx) > 10 || dy < -10) from = null; return; }
    if (e.touches.length !== 1 || scrollY > 0) return reset();
    state = next;
    if (e.cancelable) e.preventDefault();
    el.classList.add('dragging');
    paint(state.travel, state.armed ? 'Release to sync' : 'Pull to sync');
  }, { passive: false });

  document.addEventListener('touchend', async () => {
    el.classList.remove('dragging');
    if (!from || !state?.armed) return reset();
    from = state = null;
    busy = true;
    el.classList.add('busy');
    paint(PULL_AT, 'Syncing…');
    let note;
    try { note = await onRefresh(); }
    catch (e) { console.error(e); note = 'Couldn’t refresh. Try again.'; }
    busy = false;
    el.classList.remove('busy');
    paint(PULL_AT, note);
    timer = setTimeout(() => paint(0, ''), 1800);
  });
  document.addEventListener('touchcancel', () => { el.classList.remove('dragging'); reset(); });
}

// Simulated data for previewing the dashboard. Everything here is generated.
// The page shows a "Demo data (simulated)" banner whenever this source is active.

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const iso = (d) => d.toLocaleDateString('en-CA');

function makeSleep(r, wakeDay) {
  const start = new Date(wakeDay); start.setDate(start.getDate() - 1);
  start.setHours(22, 50 + Math.round(r() * 70), 0, 0);
  let t = +start;
  const totalMin = 400 + r() * 110;
  const end = t + totalMin * 60000;
  const stages = [];
  const push = (stage, min) => { const s = t; t = Math.min(end, t + min * 60000); if (t > s) stages.push({ stage, start: new Date(s), end: new Date(t) }); };
  push('awake', 6 + r() * 10);
  let cycle = 0;
  while (t < end - 10 * 60000) {
    const early = cycle < 2;
    push('light', 15 + r() * 20);
    push('deep', early ? 25 + r() * 25 : 5 + r() * 12);
    push('light', 10 + r() * 15);
    push('rem', early ? 8 + r() * 10 : 20 + r() * 20);
    if (r() < 0.35) push('awake', 2 + r() * 6);
    cycle++;
  }
  push('awake', 4 + r() * 6);
  return { start: stages[0].start, end: stages[stages.length - 1].end, stages };
}

function stepCurve(h) {
  // Typical daily rhythm: commute bumps, lunch walk, evening gym.
  const w = [0, 0, 0, 0, 0, 0.1, 0.5, 1.4, 1.6, 0.8, 0.7, 0.9, 1.5, 1.1, 0.7, 0.8, 0.9, 1.6, 1.9, 1.3, 0.9, 0.5, 0.2, 0.05];
  return w[h];
}

export function createDemoSource() {
  const r = rng(20261212);
  const now = new Date();
  const days = [];
  for (let i = 30; i >= 0; i--) {
    const d = new Date(now); d.setDate(d.getDate() - i); d.setHours(12, 0, 0, 0);
    const weekend = [0, 6].includes(d.getDay());
    const fitness = Math.sin(i / 5) * 0.5 + 0.5;
    days.push({
      date: iso(d),
      steps: Math.round((weekend ? 6500 : 9000) + r() * 5000 + fitness * 1500),
      active_kcal: Math.round(380 + r() * 420),
      active_min: Math.round(25 + r() * 65),
      resting_hr: Math.round(58 + r() * 6 - fitness * 3),
      hrv: Math.round(48 + r() * 18 + fitness * 8),
      sleep: makeSleep(r, d),
    });
  }

  // Today is partial: scale totals to the current time of day.
  const today = days[days.length - 1];
  const hourNow = now.getHours();
  const target = today.steps;
  const curveTotal = Array.from({ length: 24 }, (_, h) => stepCurve(h)).reduce((a, b) => a + b, 0);
  const stepsByHour = Array.from({ length: 24 }, (_, h) => {
    if (h > hourNow) return 0;
    const v = (stepCurve(h) / curveTotal) * target * (0.7 + r() * 0.6);
    return Math.round(h === hourNow ? v * (now.getMinutes() / 60) : v);
  });
  const frac = (hourNow + now.getMinutes() / 60) / 24;
  today.steps = stepsByHour.reduce((a, b) => a + b, 0);
  today.active_kcal = Math.round(today.active_kcal * frac);
  today.active_min = Math.round(today.active_min * frac);

  // Heart rate every 5 minutes since midnight.
  const hr = [];
  const mid = new Date(now); mid.setHours(0, 0, 0, 0);
  for (let t = +mid; t <= +now; t += 5 * 60000) {
    const h = new Date(t).getHours();
    const asleep = h < 7;
    const base = asleep ? today.resting_hr - 2 : today.resting_hr + 12;
    const act = stepCurve(h) * 14 * r();
    hr.push({ x: new Date(t), y: Math.round(base + act + r() * 6) });
  }

  const state = { mode: 'demo', days, stepsByHour, hr, updatedAt: new Date() };

  return {
    mode: 'demo',
    async start(onData) {
      onData(structuredClone(state));
      // Simulated "live" ticks so the real-time wiring can be seen working.
      setInterval(() => {
        const n = new Date();
        const add = Math.round(r() * 60);
        state.stepsByHour[n.getHours()] += add;
        today.steps += add;
        if (r() < 0.4) { today.active_kcal += 1; }
        const lastHr = state.hr[state.hr.length - 1];
        if (n - lastHr.x > 60000) state.hr.push({ x: n, y: Math.round(today.resting_hr + 10 + r() * 20) });
        state.updatedAt = n;
        onData(structuredClone(state));
      }, 4000);
    },
  };
}

// Run from the repo root: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../js/today.js';
import { computeAll, model } from '../js/scores.js';
import { addDays } from '../js/periods.js';

const TODAY = '2026-03-15'; // spans a clock change in North America
const night = (date, minutes) => {
  const end = new Date(date + 'T07:00'), start = new Date(end - minutes * 60000);
  return { start, end, stages: [{ stage: 'light', start, end }] };
};
/** `n` ordinary days ending today, then per-test changes to today's or any other day. */
function history(n = 45, changes = {}) {
  const days = Array.from({ length: n }, (_, i) => {
    const date = addDays(TODAY, i - n + 1);
    return { date, steps: 8000, resting_hr: 60, hrv: 50, sleep: night(date, 450) };
  });
  for (const d of days) Object.assign(d, changes[d.date]);
  return days;
}
const metricsFor = (days) => {
  const byDate = new Map(days.map(d => [d.date, d]));
  return Object.fromEntries(Object.keys(T.METRICS).map(k => [k, T.compare(byDate, k, TODAY)]));
};
const judged = (changes, n) => T.judge(metricsFor(history(n, changes && { [TODAY]: changes })));

test('an ordinary day is normal', () => {
  const v = judged({});
  assert.equal(v.level, 'normal');
  assert.equal(v.off, 0);
});

test('each threshold counts exactly at the limit and not just inside it', () => {
  assert.equal(judged({ hrv: 45 }).level, 'moderate');       // 10% under 50
  assert.equal(judged({ hrv: 46 }).level, 'normal');
  assert.equal(judged({ resting_hr: 65 }).level, 'moderate'); // 5 over 60
  assert.equal(judged({ resting_hr: 64 }).level, 'normal');
  assert.equal(judged({ sleep: night(TODAY, 390) }).level, 'moderate'); // 60 min short
  assert.equal(judged({ sleep: night(TODAY, 391) }).level, 'normal');
});

test('two signals off means rest, and the headline names them', () => {
  const v = judged({ hrv: 40, resting_hr: 70 });
  assert.equal(v.level, 'rest');
  assert.match(v.headline, /HRV is below your normal and your resting heart rate is up/);
});

test('one missing signal is named, two give no advice', () => {
  const one = judged({ hrv: null });
  assert.equal(one.level, 'normal');
  assert.match(one.detail, /leaves out HRV/);
  assert.doesNotMatch(one.headline, /HRV/);
  const two = judged({ hrv: null, sleep: null });
  assert.equal(two.level, 'unknown');
  assert.equal(two.advice, 'No advice yet');
});

test('a missing value shows the last reading with its date and is never filled in', () => {
  const m = metricsFor(history(45, { [TODAY]: { hrv: null }, [addDays(TODAY, -1)]: { hrv: null } }));
  assert.equal(m.hrv.value, null);
  assert.equal(m.hrv.diff, null);
  assert.deepEqual(m.hrv.last, { date: addDays(TODAY, -2), value: 50 });
  assert.equal(m.hrv.trend.at(-1).value, null);
});

test('no baseline until there are 14 earlier days', () => {
  assert.equal(metricsFor(history(14)).hrv.base, null);  // 13 before today
  assert.equal(metricsFor(history(15)).hrv.base, 50);
  assert.equal(judged({}, 10).level, 'unknown');
});

test('baseline covers the previous 30 days only, excluding the day itself', () => {
  const m = metricsFor(history(45, { [TODAY]: { hrv: 90 }, [addDays(TODAY, -31)]: { hrv: 500 } }));
  assert.equal(m.hrv.base, 50);
  assert.equal(m.hrv.diff, 40);
});

test('activity compares yesterday, not the unfinished day', () => {
  const m = metricsFor(history(45, { [TODAY]: { steps: 100 }, [addDays(TODAY, -1)]: { steps: 12000 } }));
  assert.equal(m.steps.date, addDays(TODAY, -1));
  assert.equal(m.steps.value, 12000);
  assert.equal(m.steps.base, 8000);
});

test('readiness parts add up to the app’s own score, and it is hidden without HRV', () => {
  const build = (changes) => {
    const days = history(45, { [TODAY]: changes });
    const scores = computeAll(days), i = days.length - 1;
    return T.readinessBreakdown({ day: days[i], score: scores[i].readiness, base: scores[i].base,
      metrics: metricsFor(days), sleepGoalHours: 8, yStrain: scores[i - 1].strain, recovery: model.recovery });
  };
  const b = build({ hrv: 55, resting_hr: 58 });
  const total = b.start + b.rows.reduce((s, r) => s + (r.delta || 0), 0);
  assert.equal(b.score, Math.round(Math.max(1, Math.min(100, total))));
  assert.equal(build({ hrv: null }), null);
});

test('stale data is called out', () => {
  const now = new Date('2026-03-15T12:00');
  const at = (h) => new Date(now - h * 3600000);
  assert.deepEqual(T.freshness({ now, lastSync: at(0.1), lastReading: at(0.5) }), []);
  assert.equal(T.freshness({ now, lastSync: at(5), lastReading: at(6) }).length, 2);
  assert.match(T.freshness({ now, lastSync: null, lastReading: null })[0], /No heart-rate readings/);
  assert.match(T.freshness({ now, lastSync: at(0.1), lastReading: at(0.1), error: 'reconnect_required: x' })[0], /sign in again/);
});

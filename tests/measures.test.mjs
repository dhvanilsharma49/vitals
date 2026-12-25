import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/measures.js';

const rows = [
  { kind: 'spo2', data: { date: '2026-12-20', avg_pct: 97.6, low_pct: 94.3, high_pct: 100 } },
  { kind: 'vo2_max', data: { date: '2026-12-19', vo2_max: 45.3, level: 'AVERAGE' } },
  { kind: 'vo2_max', data: { date: '2026-12-01', vo2_max: 43.2, level: 'AVERAGE' } },
  { kind: 'vo2_max', data: { date: '2026-12-19', vo2_max: 45.3, level: 'AVERAGE' } },
  { kind: 'spo2', data: { date: '2026-12-21', avg_pct: 0 } },
];

test('one point per day, in date order, skipping empty readings', () => {
  assert.deepEqual(M.series(rows, 'vo2_max').map(p => p.date), ['2026-12-01', '2026-12-19']);
  assert.equal(M.series(rows, 'spo2').length, 1);
});

test('the latest reading never comes from after the period shown', () => {
  const s = M.series(rows, 'vo2_max');
  assert.equal(M.pick(s, '2026-12-05', '2026-12-10').latest.date, '2026-12-01');
  assert.equal(M.pick(s, '2026-12-05', '2026-12-10').points.length, 0);
  assert.equal(M.pick(s, '2026-11-01', '2026-11-30').latest, null);
});

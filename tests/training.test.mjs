import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../js/training.js';

const row = (date, hour, min, type = 'STRENGTH_TRAINING') => {
  const start = new Date(`${date}T${String(hour).padStart(2, '0')}:00`);
  return { ts: start.toISOString(), end_ts: new Date(+start + min * 60000).toISOString(), data: { type, name: type, active_sec: min * 60 } };
};

test('identical entries count once; overlapping ones are kept and marked', () => {
  const a = row('2026-12-08', 13, 60);
  const later = row('2026-12-08', 13, 61); later.ts = new Date(+new Date(later.ts) + 7 * 60000).toISOString();
  const s = T.sessions([a, { ...a }, later]);
  assert.equal(s.length, 2);
  assert.deepEqual(s.map(x => x.overlaps), [false, true]);
});

test('this week is compared with the same weekdays of earlier weeks', () => {
  // 2026-12-22 is a Tuesday. Earlier weeks have 60 min on Monday and 500 min on Saturday.
  const rows = ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'].map(d => row(d, 9, 60));
  rows.push(row('2026-12-12', 9, 500), row('2026-12-21', 9, 120));
  const w = T.weekCompare(T.sessions(rows), '2026-12-22');
  assert.equal(w.usual.min, 60);
  assert.equal(w.now.min, 120);
  assert.equal(w.verdict, 'more');
});

test('no “usual” without two earlier weeks, and no zeros before the first workout', () => {
  const s = T.sessions([row('2026-12-21', 9, 30)]);
  assert.equal(T.weekCompare(s, '2026-12-22').usual, null);
  assert.equal(T.weekly(s, '2026-12-22', 3)[0].min, null);
});

test('activity split and calendar', () => {
  const s = T.sessions([row('2026-12-01', 9, 30, 'TREADMILL'), row('2026-12-02', 9, 90, 'WALKING'), row('2026-12-02', 18, 30, 'TABLE_TENNIS')]);
  assert.deepEqual(T.split(s, '2026-12-25').map(x => [x.kind, x.min]), [['Walk', 90], ['Run', 30], ['Other', 30]]);
  const grid = T.monthGrid(s, '2026-12-25');
  assert.equal(grid.length % 7, 0);
  assert.equal(grid[0], null); // December 2026 starts on a Tuesday
  assert.equal(grid[2].list.length, 2);
});

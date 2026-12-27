import test from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ = 'America/Toronto';
const { setZone, wall, instant, todayIso, now, iso } = await import('../js/periods.js');

test('another person’s times read on their clock, not this device’s', () => {
  setZone('Asia/Kolkata');
  const w = wall('2026-12-27T20:00:00.123Z'); // 3 pm in Ottawa, 01:30 next day in India
  assert.deepEqual([iso(w), w.getHours(), w.getMinutes()], ['2026-12-28', 1, 30]);
  assert.equal(instant(w).toISOString(), '2026-12-27T20:00:00.123Z');
  assert.equal(instant(new Date('2026-12-28T00:00')).toISOString(), '2026-12-27T18:30:00.000Z');
  assert.equal(todayIso(), iso(now()));
});

test('with no zone set, the device clock is used', () => {
  setZone(null);
  assert.equal(wall('2026-12-27T20:00:00Z').getHours(), 15);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from '../js/headline.js';

test('the Today sentence splits into a lead and a highlighted part', () => {
  assert.deepEqual(H.split('Go a bit easier today: you slept less than usual.'), { lead: 'Go a bit easier today.', accent: 'You slept less than usual.' });
  assert.equal(H.split('There isn’t enough data.').accent, '');
});

test('headlines say when there is no data instead of showing a number', () => {
  for (const h of [H.overview({ readiness: null }), H.activityDay({ steps: null }), H.sleepDay({ sleepMin: 0 }), H.heart({ period: 'week', rhr: null, hrv: null }), H.recoveryRange({ period: 'month', avg: null })]) {
    assert.match(h.lead, /^(No|Not)/);
    assert.equal(h.accent, '');
  }
});

test('headlines restate the numbers given', () => {
  assert.equal(H.overview({ readiness: 84, hrv: 53, hrvBase: 46 }).accent, 'Readiness is 84.');
  assert.equal(H.heart({ period: 'day', rhr: null, hrv: 53 }).lead, 'HRV is 53 ms.');
  assert.equal(H.sleepDay({ sleepMin: 474, score: 86, word: 'Restful' }).lead, '7h 54m asleep.');
});

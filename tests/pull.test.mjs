import test from 'node:test';
import assert from 'node:assert/strict';
import { pull } from '../js/pull.js';

test('a long downward drag arms the sync; a short one does not', () => {
  assert.equal(pull(0, 60).armed, false);
  assert.equal(pull(0, 140).armed, true);
});

test('upward and mostly sideways drags are ignored', () => {
  assert.equal(pull(0, -100).travel, 0);
  assert.equal(pull(120, 90).travel, 0);
});

test('the indicator stops following after a point', () => {
  assert.equal(pull(0, 1000).travel, 96);
});

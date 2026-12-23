// Run from server/: node --test tools/balance.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_LEVEL } from '../web/game.js';
import { levelRow } from './balance.mjs';

const levels = Array.from({ length: MAX_LEVEL }, (_, i) => levelRow(i + 1));

test('every level beats the Shadow of its own level about as often as intended', () => {
  for (const { level, win, target } of levels) {
    assert.ok(Math.abs(win.same - target) <= 0.02, `level ${level}: ${win.same.toFixed(3)}, meant to be ${target}; see balance.mjs --tune`);
  }
});

test('the first fight is short', () => {
  assert.ok(levels[0].turns < 3.5, `${levels[0].turns} turns`);
});

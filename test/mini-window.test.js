import assert from 'node:assert/strict';
import test from 'node:test';
import { needsMini } from '../src/pc/mini-window.js';

const behind = { hidden: false, focused: false };

test('掘っているあいだは、メイン画面を操作していなければ小さい画面を出す', () => {
  for (const mode of ['starting', 'mining', 'measuring']) {
    assert.equal(needsMini({ mode, ...behind }), true, mode);
    assert.equal(needsMini({ mode, hidden: true, focused: false }), true, mode);
    assert.equal(needsMini({ mode, hidden: false, focused: true }), false, mode);
  }
});

test('休憩中は、少し待ってから引っこめる。メイン画面が見えないときは出したまま', () => {
  assert.equal(needsMini({ mode: 'paused', pausedFor: 5_000, ...behind }), true);
  assert.equal(needsMini({ mode: 'paused', pausedFor: 15_000, ...behind }), false);
  assert.equal(needsMini({ mode: 'paused', pausedFor: 999_000, hidden: true, focused: false }), true);
});

test('掘っていないときは出さない', () => {
  assert.equal(needsMini({ mode: 'stopped', hidden: true, focused: false }), false);
  assert.equal(needsMini({ mode: 'stopped', ...behind }), false);
});

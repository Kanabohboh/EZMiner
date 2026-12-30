import assert from 'node:assert/strict';
import test from 'node:test';
import { localDate } from '../src/core/dates.js';
import { calendarDays, ladderRows, niceStep, priceRange, ticks, timeTicks } from '../src/ui/scale.js';

const HOUR = 3600_000;
const candles = (count, every, start = new Date(2026, 11, 23, 0, 0).getTime()) =>
  Array.from({ length: count }, (_, i) => ({
    at: start + (i + 1) * every,
    open: 64000,
    high: 65000,
    low: 63000,
    close: 64500,
  }));

test('目盛りは、きりのいい数字だけ', () => {
  assert.deepEqual(
    [0.013, 1, 1.4, 21, 480].map(niceStep).map((n) => Number(n.toPrecision(6))),
    [0.02, 1, 2, 25, 500],
  );
  assert.deepEqual(ticks(62_300, 66_100, 4), [63000, 64000, 65000, 66000]);
  assert.deepEqual(ticks(-0.05, 0.02, 4), [-0.04, -0.02, 0, 0.02]);
});

test('損益ラインは、近ければ範囲に入れ、遠ければ上か下の外だと返す', () => {
  const list = candles(10, HOUR);
  const near = priceRange(list, { price: 64500, breakEven: 66500 });
  assert.equal(near.line, 'inside');
  assert.ok(near.max > 66500);
  const far = priceRange(list, { price: 64500, breakEven: 106_000 });
  assert.equal(far.line, 'above');
  assert.ok(far.max < 66_000, 'ローソク足がつぶれない');
  assert.equal(priceRange(list, { price: 64500, breakEven: 40_000 }).line, 'below');
  assert.equal(priceRange(list, { price: 64500 }).line, null);
});

test('損益の板: いまの価格と損益ラインが必ず入り、上ほど高く、損益の計算が合う', () => {
  for (const [price, breakEven] of [
    [64_100, 106_132],
    [64_100, 229_297],
    [110_000, 106_132],
    [64_100, 64_300],
    [64_100, 2_350_000],
    [64_000, 338_044],
    [64_000, 346_904],
  ]) {
    const powerYen = 134;
    const coin = powerYen / breakEven;
    const rows = ladderRows({ price, breakEven, coin, powerYen });
    assert.ok(rows.length >= 6 && rows.length <= 10, `${rows.length}行`);
    assert.deepEqual(
      rows.map((row) => row.price),
      rows.map((row) => row.price).toSorted((a, b) => b - a),
    );
    assert.equal(rows.filter(({ kind }) => kind === 'now').length, 1);
    assert.equal(rows.find(({ kind }) => kind === 'line').net, 0);
    assert.ok(rows[0].net > 0, '黒字になる価格も1行は見せる');
    for (const row of rows) {
      assert.ok(Math.abs(row.net - (coin * row.price - powerYen)) < 1e-9);
      assert.equal(row.net >= 0, row.price >= breakEven);
    }
  }
});

test('横軸: 1日なら4時間ごとの時刻、1週間なら日付。せまければ間引く', () => {
  assert.deepEqual(
    timeTicks(candles(48, HOUR / 2), 'day', 12).map(({ label }) => label),
    ['4:00', '8:00', '12:00', '16:00', '20:00', '0:00'],
  );
  const week = timeTicks(candles(42, 4 * HOUR), 'week', 12);
  assert.deepEqual(
    week.map(({ label }) => label),
    ['12/24', '12/25', '12/26', '12/27', '12/28', '12/29', '12/30'],
  );
  assert.equal(timeTicks(candles(42, 4 * HOUR), 'week', 6).length, 4);
});

test('毎日の損益: 掘らなかった日も、空のまま並ぶ', () => {
  const now = new Date(2026, 11, 30, 23, 30).getTime();
  const days = calendarDays([{ date: '2026-12-28', revenueYen: 3, powerYen: 5 }], now, 4, localDate);
  assert.deepEqual(
    days.map(({ date, net }) => [date, net]),
    [
      ['2026-12-27', null],
      ['2026-12-28', -2],
      ['2026-12-29', null],
      ['2026-12-30', null],
    ],
  );
});

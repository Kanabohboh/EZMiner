import assert from 'node:assert/strict';
import test from 'node:test';
import { POOLS, poolFeeRate } from '../src/core/pools.js';
import { daysToPayout, estimatePerDay, estimateWatts, totalFeeRate } from '../src/core/profit.js';

// 2026-12-29ごろの値（docs/DESIGN.md の試算と同じ）
const NETWORK = { difficulty: 800_556_397_170, reward: 0.60066 };
const close = (actual, expected, margin) => assert.ok(Math.abs(actual - expected) <= margin, `${actual} ≒ ${expected}`);

test('Ryzen 9 7950X（20kH/s、180W、31円/kWh）の試算が、設計書の数字と合う', () => {
  const day = estimatePerDay({
    hashrate: 20_000,
    network: NETWORK,
    priceYen: 64_100,
    watts: 180,
    yenPerKwh: 31,
    devFeeRate: 0.007,
    poolFeeRate: 0.01,
  });
  assert.equal(day.ready, true);
  close(day.grossYen, 83.1, 0.2);
  close(day.revenueYen, 80.9, 0.2);
  close(day.powerYen, 133.9, 0.1);
  close(day.netYen, -53, 0.3);
  close(day.breakEvenYenPerKwh, 18.7, 0.1);
});

test('引かれたぶんの合計と、残りを足すと元の額になる', () => {
  const day = estimatePerDay({
    hashrate: 7000,
    network: NETWORK,
    priceYen: 64_100,
    watts: 110,
    yenPerKwh: 31,
    devFeeRate: 0.01,
    poolFeeRate: 0.01,
  });
  const { dev, engine, pool, totalRate } = day.fees;
  close(dev + engine + pool + day.revenueYen, day.grossYen, 1e-9);
  close(totalRate, totalFeeRate({ devFeeRate: 0.01, poolFeeRate: 0.01 }), 1e-12);
  close(totalRate, 0.0297, 0.0001);
});

test('採算ラインの単価や価格にすると、損益がちょうど0になる', () => {
  const input = {
    hashrate: 7000,
    network: NETWORK,
    priceYen: 64_100,
    watts: 110,
    yenPerKwh: 31,
    devFeeRate: 0.007,
    poolFeeRate: 0.01,
  };
  const day = estimatePerDay(input);
  close(estimatePerDay({ ...input, yenPerKwh: day.breakEvenYenPerKwh }).netYen, 0, 1e-9);
  close(estimatePerDay({ ...input, priceYen: day.breakEvenPriceYen }).netYen, 0, 1e-9);
});

test('数字がそろわないときは、0ではなく「出せない」と返す。電気代だけは出せる', () => {
  const day = estimatePerDay({ hashrate: null, network: null, priceYen: null, watts: 100, yenPerKwh: 31 });
  assert.equal(day.ready, false);
  assert.deepEqual(day.missing, ['hashrate', 'network', 'price']);
  assert.equal(day.netYen, null);
  close(day.powerYen, 74.4, 1e-9);
});

test('最低支払額に届くまでの日数', () => {
  close(daysToPayout({ minPayout: 30, payoutPriceYen: 16, revenueYenPerDay: 24 }), 20, 1e-9);
  assert.equal(daysToPayout({ minPayout: 30, payoutPriceYen: null, revenueYenPerDay: 24 }), null);
});

test('消費電力は、測った値があればそれを使い、なければ少し多めに見積もる', () => {
  assert.deepEqual(estimateWatts({ threads: 4, isLaptop: false, override: 88 }), { watts: 88, source: 'user' });
  assert.equal(estimateWatts({ threads: 4, isLaptop: false }).watts, 71);
  assert.equal(estimateWatts({ threads: 4, isLaptop: false, extraOnly: true }).watts, 26);
  assert.equal(estimateWatts({ threads: 2, isLaptop: true }).watts, 17);
});

test('プールの手数料は、一覧の値か、自分で入れた値', () => {
  assert.equal(poolFeeRate({ pool: 'unmineable' }), POOLS.unmineable.feeRate);
  assert.equal(poolFeeRate({ pool: 'custom', custom: { feePercent: 0.6 } }), 0.006);
  assert.equal(poolFeeRate({ pool: 'custom', custom: { feePercent: 'x' } }), 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { SafetyGuard, threadsForLoad } from '../src/core/safety.js';
import { DEFAULT_SETTINGS } from '../src/core/settings.js';
import { calmReadings } from './helpers.js';

const { safety } = DEFAULT_SETTINGS;

/** 1秒ずつ進めて、最後の判断を返す */
function run(guard, readings, seconds, { from = 0, settings = safety, mining = true } = {}) {
  let decision;
  for (let i = 1; i <= seconds; i += 1) decision = guard.evaluate(readings, settings, from + i * 1000, mining);
  return decision;
}

function guardAt(now = 0) {
  const guard = new SafetyGuard();
  guard.reset(now);
  return guard;
}

test('ふだんは掘ってよい', () => {
  assert.equal(run(guardAt(), calmReadings(), 60).verdict, 'run');
});

test('一瞬だけの高温では休まず、3秒続いたら休む', () => {
  const guard = guardAt();
  assert.equal(run(guard, calmReadings({ tempC: 85 }), 2).verdict, 'half');
  assert.equal(run(guard, calmReadings({ tempC: 60 }), 1, { from: 2000 }).verdict, 'run');
  const hot = run(guard, calmReadings({ tempC: 85 }), 5, { from: 3000 });
  assert.deepEqual([hot.verdict, hot.reason], ['pause', 'hot']);
});

test('熱で休んだら、2分たって十分に冷めるまで再開しない', () => {
  const guard = guardAt();
  run(guard, calmReadings({ tempC: 85 }), 5);
  assert.equal(run(guard, calmReadings({ tempC: 50 }), 60, { from: 5000 }).verdict, 'pause', '冷めていても2分は休む');
  assert.equal(run(guard, calmReadings({ tempC: 70 }), 120, { from: 65_000 }).verdict, 'pause', 'まだ温かい');
  assert.equal(run(guard, calmReadings({ tempC: 60 }), 2, { from: 185_000 }).verdict, 'run');
});

test('上限の8℃手前から半分に落とす', () => {
  const guard = guardAt();
  assert.equal(run(guard, calmReadings({ tempC: 71 }), 1).verdict, 'run');
  assert.equal(run(guard, calmReadings({ tempC: 72 }), 1, { from: 1000 }).verdict, 'half');
  assert.equal(
    run(guard, calmReadings({ tempC: 68 }), 1, { from: 2000 }).verdict,
    'half',
    '境目で行ったり来たりしない',
  );
  assert.equal(run(guard, calmReadings({ tempC: 66 }), 1, { from: 3000 }).verdict, 'run');
});

test('温度が読めないPCでも、OSの「熱い」合図で休む', () => {
  const unreadable = { tempC: null };
  const serious = calmReadings({ ...unreadable, thermalState: 'serious' });
  assert.equal(run(guardAt(), serious, 5).verdict, 'run');
  assert.equal(run(guardAt(), serious, 12).reason, 'hot');
  assert.equal(run(guardAt(), calmReadings({ ...unreadable, thermalState: 'fair' }), 1).verdict, 'half');
  assert.equal(run(guardAt(), calmReadings({ ...unreadable, speedLimit: 60 }), 12).reason, 'hot');
  assert.equal(run(guardAt(), calmReadings({ ...unreadable, speedLimit: 90 }), 60).verdict, 'run');
});

test('ほかのアプリが10秒重ければ休み、1分落ち着いたら再開する', () => {
  const guard = guardAt();
  assert.equal(run(guard, calmReadings({ otherLoad: 60 }), 9).verdict, 'run');
  assert.equal(run(guard, calmReadings({ otherLoad: 60 }), 3, { from: 9000 }).reason, 'other-load');
  assert.equal(run(guard, calmReadings({ otherLoad: 5 }), 59, { from: 12_000 }).verdict, 'pause');
  assert.equal(run(guard, calmReadings({ otherLoad: 5 }), 3, { from: 71_000 }).verdict, 'run');
});

test('読めないセンサーは判断に使わない（安全だと言い切ることもしない）', () => {
  const blind = {
    tempC: null,
    thermalState: null,
    speedLimit: null,
    onBattery: null,
    idleSeconds: null,
    appFocused: false,
    otherLoad: null,
  };
  assert.equal(run(guardAt(), blind, 60).verdict, 'run');
  const rested = run(guardAt(), blind, safety.restEveryMinutes * 60);
  assert.equal(rested.reason, 'rest', '読めなくても、時間による休憩は働く');
});

test('「いますぐ再開」で飛ばせるのは、使用中・負荷・休憩だけ。熱と電源は飛ばせない', () => {
  const inUse = guardAt();
  assert.equal(run(inUse, calmReadings({ idleSeconds: 1 }), 1).reason, 'in-use');
  inUse.skipSoftPause();
  assert.equal(run(inUse, calmReadings({ idleSeconds: 30 }), 1, { from: 1000 }).verdict, 'run');

  const hot = guardAt();
  run(hot, calmReadings({ tempC: 90 }), 5);
  hot.skipSoftPause();
  assert.equal(run(hot, calmReadings({ tempC: 90 }), 1, { from: 5000 }).reason, 'hot');

  const battery = guardAt();
  run(battery, calmReadings({ onBattery: true }), 1);
  battery.skipSoftPause();
  assert.equal(run(battery, calmReadings({ onBattery: true }), 1, { from: 1000 }).reason, 'battery');
});

test('切ってある項目は働かない', () => {
  const settings = {
    ...safety,
    pauseWhenInUse: false,
    otherLoadPercent: 0,
    pauseOnBattery: false,
    restEveryMinutes: 0,
    stopAfterHours: 0,
  };
  const busy = calmReadings({ idleSeconds: 0, otherLoad: 90, onBattery: true });
  assert.equal(run(guardAt(), busy, 9 * 3600, { settings }).verdict, 'run');
});

test('使う作業レーンの数は、上限の割合とL3キャッシュの少ないほうで決まる', () => {
  const MB = 1024 * 1024;
  assert.equal(threadsForLoad({ logicalCores: 16, percent: 25 }), 4);
  assert.equal(threadsForLoad({ logicalCores: 16, percent: 100, l3Bytes: 16 * MB }), 8);
  assert.equal(threadsForLoad({ logicalCores: 4, percent: 5 }), 1, '最低1本');
  assert.equal(threadsForLoad({ logicalCores: 0, percent: 100 }), 1);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { FEE_RULES, FeeMeter, feeStatus } from '../src/core/fee.js';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 30, 3, 0, 0);

test('率は、使い始めの31日間が0.7%、そのあとが1%', () => {
  assert.equal(FEE_RULES.introRate, 0.007);
  assert.equal(FEE_RULES.standardRate, 0.01);

  const before = feeStatus({ firstMinedAt: null, now: START });
  assert.deepEqual([before.phase, before.rate, before.switchAt], ['not-started', 0.007, START + 31 * DAY]);

  const first = feeStatus({ firstMinedAt: START, now: START });
  assert.deepEqual([first.phase, first.rate, first.daysLeft], ['intro', 0.007, 31]);

  const lastMoment = feeStatus({ firstMinedAt: START, now: START + 31 * DAY - 1 });
  assert.deepEqual([lastMoment.phase, lastMoment.rate, lastMoment.daysLeft], ['intro', 0.007, 1]);

  const switched = feeStatus({ firstMinedAt: START, now: START + 31 * DAY });
  assert.deepEqual([switched.phase, switched.rate, switched.switchAt], ['standard', 0.01, START + 31 * DAY]);
});

test('受け取り先が未設定なら、率は見せるが実際には0', () => {
  const fee = feeStatus({ firstMinedAt: START, now: START, configured: false });
  assert.deepEqual([fee.rate, fee.effectiveRate, fee.collecting, fee.reason], [0.007, 0, false, 'not-configured']);
});

test('赤字のあいだは取らない設定のときも、実際には0', () => {
  const fee = feeStatus({ firstMinedAt: START, now: START, waived: true });
  assert.deepEqual([fee.effectiveRate, fee.reason], [0, 'waived-loss']);
});

test('0.7%なら約2時間22分、1%なら1時間39分ごとに、開発者のぶんが1分たまる', () => {
  for (const [rate, minutes] of [
    [0.007, 141.86],
    [0.01, 99],
  ]) {
    const meter = new FeeMeter();
    assert.ok(Math.abs(meter.secondsUntilDue(rate) / 60 - minutes) < 0.01);
    meter.addUserTime(minutes * 60 - 60, rate);
    assert.equal(meter.isDue(), false);
    meter.addUserTime(61, rate);
    assert.equal(meter.isDue(), true);
    meter.addDevTime(60);
    assert.ok(Math.abs(meter.actualRate() - rate) < 0.0002);
  }
});

test('取りすぎた端数は、次の回から差し引かれる', () => {
  const meter = new FeeMeter({ owedSeconds: 60 });
  meter.addDevTime(61);
  assert.equal(meter.owedSeconds, -1);
  assert.equal(meter.isDue(), false);
});

test('たまりすぎたぶんは、あとからまとめて取り立てない', () => {
  const meter = new FeeMeter();
  meter.addUserTime(1_000_000, 0.01);
  assert.equal(meter.owedSeconds, FEE_RULES.maxOwedSeconds);
});

test('保存した値が壊れていても、0から始める', () => {
  const meter = new FeeMeter({ owedSeconds: 'x', userSeconds: null });
  assert.deepEqual(meter.toJSON(), { owedSeconds: 0, userSeconds: 0, devSeconds: 0 });
  assert.equal(meter.secondsUntilDue(0), null);
});

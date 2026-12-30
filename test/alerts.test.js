import assert from 'node:assert/strict';
import test from 'node:test';
import { alertMessage, evaluateAlert, isQuietHour, testMessage } from '../src/core/alerts.js';
import { DEFAULT_SETTINGS } from '../src/core/settings.js';

const now = Date.UTC(2026, 11, 30, 3, 0, 0);
const on = { ...DEFAULT_SETTINGS.alerts, enabled: true };
const good = { now, settings: on, change24h: 12, netYenPerDay: 20, priceAt: now, confirmed: true, hour: 12 };

test('条件がそろって、2回続いたら知らせる', () => {
  assert.deepEqual(evaluateAlert(good), { notify: true });
  assert.deepEqual(evaluateAlert({ ...good, confirmed: false }), { notify: false, why: 'confirming', pending: true });
});

test('1つでも欠けたら知らせない', () => {
  const cases = {
    off: { settings: DEFAULT_SETTINGS.alerts },
    'no-estimate': { netYenPerDay: null },
    'stale-price': { priceAt: now - 31 * 60_000 },
    'rise-too-small': { change24h: 9.9 },
    'net-too-small': { netYenPerDay: 0.5 },
    'already-mining': { mining: true },
    'quiet-hours': { hour: 23 },
    'too-soon': { lastNotifiedAt: now - 23 * 3600_000 },
  };
  for (const [why, change] of Object.entries(cases)) {
    assert.deepEqual(evaluateAlert({ ...good, ...change }), { notify: false, why }, why);
  }
  assert.equal(evaluateAlert({ ...good, change24h: null }).why, 'rise-too-small', '上昇率が分からないときも鳴らさない');
});

test('上昇率を0にすると、損益だけで判断する', () => {
  assert.equal(evaluateAlert({ ...good, settings: { ...on, minRisePercent: 0 }, change24h: null }).notify, true);
});

test('鳴らさない時間は、日付をまたいでもよい', () => {
  assert.equal(isQuietHour(23, 22, 8), true);
  assert.equal(isQuietHour(7, 22, 8), true);
  assert.equal(isQuietHour(8, 22, 8), false);
  assert.equal(isQuietHour(13, 12, 14), true);
  assert.equal(isQuietHour(3, 0, 0), false, '同じ時刻なら、鳴らさない時間はなし');
});

test('通知の文章には、目安であって保証ではないことが必ず入る', () => {
  const message = alertMessage({ change24h: 12.34, netYenPerDay: 20.6 });
  assert.equal(message.title, '今なら利益になるよー');
  assert.match(message.body, /\+12\.3%/);
  assert.match(message.body, /約21円/);
  for (const { body } of [message, testMessage()]) {
    assert.match(body, /目安/);
    assert.match(body, /保証じゃない/);
  }
});

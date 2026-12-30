import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, isPoolUrl, loadSettings, updateSettings } from '../src/core/settings.js';
import { DOGE_ADDRESS } from './helpers.js';

test('自動で動くものは、最初はすべてオフ。負荷は控えめ', () => {
  const settings = loadSettings({});
  assert.deepEqual(settings.startup, {
    openAtLogin: false,
    resumeAfterRestart: false,
    keepInTray: false,
    preventSleep: false,
  });
  assert.equal(settings.alerts.enabled, false);
  assert.equal(settings.load.percent, 25);
  assert.equal(settings.safety.pauseWhenInUse, true);
  assert.equal(settings.payout.address, '');
});

test('範囲外や知らない項目は受けつけず、元の値を守る', () => {
  const settings = loadSettings({});
  const next = updateSettings(settings, {
    load: { percent: 400 },
    safety: { maxTempC: 200, stopAfterHours: -1, pauseWhenInUse: 'yes' },
    power: { yenPerKwh: Number.NaN },
    payout: { pool: 'evil', worker: '../..' },
    unknown: { x: 1 },
    __proto__: { polluted: true },
  });
  assert.deepEqual(next, settings);
  assert.equal({}.polluted, undefined);
});

test('壊れた保存データでも、使える値だけ拾って起動できる', () => {
  const settings = loadSettings({ power: { yenPerKwh: 25.5, watts: 'たくさん' }, load: null, alerts: [] });
  assert.equal(settings.power.yenPerKwh, 25.5);
  assert.equal(settings.power.watts, null);
  assert.deepEqual(settings.load, DEFAULT_SETTINGS.load);
  assert.deepEqual(settings.alerts, DEFAULT_SETTINGS.alerts);
});

test('ログイン時に開く設定を切ったら、「再起動後に再開」もいっしょに切れる', () => {
  const on = updateSettings(loadSettings({}), { startup: { openAtLogin: true, resumeAfterRestart: true } });
  assert.equal(on.startup.resumeAfterRestart, true);
  assert.equal(updateSettings(on, { startup: { openAtLogin: false } }).startup.resumeAfterRestart, false);
});

test('通貨が変わったら、前の通貨のアドレスは消す', () => {
  const doge = updateSettings(loadSettings({}), { payout: { coin: 'DOGE', address: DOGE_ADDRESS } });
  assert.equal(doge.payout.address, DOGE_ADDRESS);
  const kryptex = updateSettings(doge, { payout: { pool: 'kryptex' } });
  assert.deepEqual([kryptex.payout.coin, kryptex.payout.address], ['XMR', '']);
  assert.equal(updateSettings(doge, { payout: { coin: 'LTC' } }).payout.address, '');
  assert.equal(updateSettings(doge, { load: { percent: 50 } }).payout.address, DOGE_ADDRESS);
});

test('プールの住所は「ホスト名:ポート」だけ', () => {
  for (const good of ['pool.example.com:443', '192.0.2.1:3333', 'localhost:1'])
    assert.equal(isPoolUrl(good), true, good);
  for (const bad of ['pool.example.com', 'https://pool.example.com:443', 'a b:1', 'x:0', 'x:70000', '-x:1', 'x:1/y'])
    assert.equal(isPoolUrl(bad), false, bad);
});

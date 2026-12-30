import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld, calmReadings } from './helpers.js';

const HOUR = 3600;
const NO_LIMITS = { safety: { restEveryMinutes: 0, stopAfterHours: 0 } };

test('ボタンを押すまで何も始まらない', async () => {
  const world = createWorld();
  await world.advance(HOUR);
  assert.equal(world.controller.mode, 'stopped');
  assert.deepEqual(world.engine.calls, []);
});

test('準備や同意が足りないうちは始まらず、足りないものを返す', async () => {
  const world = createWorld({ settings: { payout: { address: '' } }, state: { consent: null } });
  world.enginePath = null;
  const result = await world.controller.start();
  assert.deepEqual(result, { ok: false, blockers: ['engine', 'payout', 'consent'] });
  assert.equal(world.controller.mode, 'stopped');
  assert.deepEqual(world.engine.calls, []);
});

test('手数料の内容が変わって同意が古くなったら、もう一度たずねる', async () => {
  const world = createWorld({ state: { consent: { version: 0, at: 0 } } });
  assert.deepEqual((await world.controller.start()).blockers, ['consent']);
});

test('はじめると準備中を経て採掘中になり、とめるとその場で止まる', async () => {
  const world = createWorld();
  await world.controller.start();
  assert.equal(world.controller.mode, 'starting');
  await world.advance(5);
  assert.equal(world.controller.mode, 'mining');
  world.controller.stop();
  assert.equal(world.controller.mode, 'stopped');
  assert.equal(world.engine.running, false);
  const calls = world.engine.calls.length;
  await world.advance(HOUR);
  assert.equal(world.engine.calls.length, calls, '止めたあとに勝手に動かない');
});

test('立ち上げている最中に止めても、あとから動き出さない', async () => {
  const world = createWorld();
  let release;
  world.controller.getEnginePath = () => new Promise((resolve) => (release = () => resolve('/fake/xmrig')));
  const starting = world.controller.start();
  release();
  await new Promise((resolve) => setImmediate(resolve));
  world.controller.stop();
  release();
  await starting;
  await world.advance(10);
  assert.equal(world.controller.mode, 'stopped');
  assert.equal(world.engine.running, false);
});

test('最初の31日は0.7%、そのあとは1%の時間だけ開発者のぶんを掘る', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(60 * HOUR);
  const intro = world.controller.snapshot().fee;
  assert.equal(intro.phase, 'intro');
  assert.ok(Math.abs(intro.actualRate - 0.007) < 0.0004, `実績 ${intro.actualRate}`);
  for (const entry of world.feeLog) {
    assert.equal(entry.rate, 0.007);
    assert.ok(entry.seconds <= 62, `1回 ${entry.seconds}秒`);
    assert.equal(entry.address, 'dev-address');
  }

  world.now += 31 * 24 * HOUR * 1000;
  const before = world.controller.snapshot().fee;
  assert.equal(before.phase, 'standard');
  await world.advance(60 * HOUR);
  const after = world.controller.snapshot().fee;
  const rate =
    (after.devSeconds - before.devSeconds) /
    (after.devSeconds + after.userSeconds - before.devSeconds - before.userSeconds);
  assert.ok(Math.abs(rate - 0.01) < 0.0005, `実績 ${rate}`);
});

test('手数料は後払い。利用者のぶんが先で、短い利用でも取りすぎない', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(2 * HOUR);
  assert.equal(world.controller.meter.devSeconds, 0, '2時間ではまだ1回ぶんたまらない');
  world.controller.stop();
  await world.controller.start();
  await world.advance(HOUR);
  assert.ok(world.controller.meter.devSeconds > 55 && world.controller.meter.devSeconds < 62);
  assert.equal(world.feeLog.length, 1, '前回からの持ち越しと合わせて1回');
});

test('開発者の受け取り先が空なら、手数料の時間は発生しない', async () => {
  const world = createWorld({
    settings: NO_LIMITS,
    developer: { feeDestination: { pool: 'unmineable', coin: 'LTC', address: '' } },
  });
  await world.controller.start();
  await world.advance(24 * HOUR);
  const { fee } = world.controller.snapshot();
  assert.equal(fee.collecting, false);
  assert.equal(fee.effectiveRate, 0);
  assert.equal(fee.devSeconds, 0);
  assert.equal(world.engine.calls.filter(([name]) => name === 'setPools').length, 0);
});

test('開発者のプールにつながらなければ、すぐ利用者のぶんに戻る', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  world.engine.failPools = 'dev';
  await world.controller.start();
  await world.advance(6 * HOUR);
  assert.equal(world.controller.meter.devSeconds, 0);
  assert.ok(world.feeLog.length > 0 && world.feeLog.every((entry) => entry.result === 'failed'));
  assert.ok(world.controller.meter.userSeconds > 6 * HOUR * 0.95);
  assert.ok(world.controller.meter.owedSeconds <= 120, 'たまりすぎない');
  assert.equal(world.engine.tag, 'user');
});

test('赤字のあいだは手数料を取らない設定にできる', async () => {
  const world = createWorld({ settings: NO_LIMITS, developer: { waiveFeeWhileLoss: true } });
  await world.controller.start();
  await world.advance(12 * HOUR);
  assert.ok(world.controller.snapshot().estimate.netYen < 0);
  assert.equal(world.controller.meter.devSeconds, 0);
  world.market.priceYen = 5_000_000;
  await world.advance(12 * HOUR);
  assert.ok(world.controller.snapshot().estimate.netYen > 0);
  assert.ok(world.controller.meter.devSeconds > 0);
});

test('開発者のぶんを掘っている途中でも、とめたらすぐ止まり記録も残る', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  let guard = 0;
  while (world.controller.snapshot().fee.slot?.phase !== 'active' && guard < 5 * HOUR) {
    await world.advance(1);
    guard += 1;
  }
  await world.advance(10);
  world.controller.stop();
  assert.equal(world.engine.running, false);
  assert.equal(world.feeLog.at(-1).result, 'stopped');
  assert.ok(world.feeLog.at(-1).seconds >= 8 && world.feeLog.at(-1).seconds <= 12);
});

test('PCを使い始めたら休み、しばらく触らなければ再開する', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(10);
  world.readings = calmReadings({ idleSeconds: 0 });
  await world.advance(1);
  assert.equal(world.controller.mode, 'paused');
  assert.equal(world.controller.pauseInfo.reason, 'in-use');
  assert.equal(world.engine.paused, true);
  world.readings = calmReadings({ idleSeconds: 100 });
  await world.advance(5);
  assert.equal(world.controller.mode, 'paused');
  world.readings = calmReadings({ idleSeconds: 181 });
  await world.advance(5);
  assert.equal(world.controller.mode, 'mining');
});

test('EZMinerの画面を見ているときの操作では休まない', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  world.readings = calmReadings({ idleSeconds: 0, appFocused: true });
  await world.controller.start();
  await world.advance(30);
  assert.equal(world.controller.mode, 'mining');
});

test('休憩が長引いたらメモリも返し、再開するときに立ち上げ直す', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(10);
  world.readings = calmReadings({ idleSeconds: 0 });
  await world.advance(200);
  assert.equal(world.engine.running, false);
  assert.equal(world.controller.mode, 'paused');
  world.readings = calmReadings();
  await world.advance(10);
  assert.equal(world.controller.mode, 'mining');
  assert.equal(world.engine.calls.filter(([name]) => name === 'launch').length, 2);
});

test('熱くなったら半分に落とし、上限を超えたら休む。1時間に3回続いたら止める', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(5);
  assert.equal(world.engine.threads, 4);
  world.readings = calmReadings({ tempC: 74 });
  await world.advance(3);
  assert.equal(world.engine.threads, 2);
  assert.equal(world.controller.snapshot().reduced, true);

  for (let i = 1; i <= 3; i += 1) {
    world.readings = calmReadings({ tempC: 85 });
    await world.advance(6);
    if (i < 3) {
      assert.equal(world.controller.mode, 'paused');
      assert.equal(world.controller.pauseInfo.reason, 'hot');
      world.readings = calmReadings({ tempC: 55 });
      await world.advance(130);
      assert.equal(world.controller.mode, 'mining');
    }
  }
  assert.equal(world.controller.mode, 'stopped');
  assert.equal(world.controller.lastStop.reason, 'hot-repeat');
});

test('電源から外れたら休み、つないだら再開する', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(5);
  world.readings = calmReadings({ onBattery: true });
  await world.advance(2);
  assert.equal(world.controller.pauseInfo.reason, 'battery');
  assert.equal(world.controller.isLaptop, true);
  world.readings = calmReadings();
  await world.advance(5);
  assert.equal(world.controller.mode, 'mining');
});

test('2時間掘ったら15分休み、8時間で止まる', async () => {
  const world = createWorld();
  await world.controller.start();
  await world.advance(2 * HOUR + 10);
  assert.equal(world.controller.mode, 'paused');
  assert.equal(world.controller.pauseInfo.reason, 'rest');
  await world.advance(15 * 60 + 5);
  assert.equal(world.controller.mode, 'mining');
  await world.advance(6 * HOUR);
  assert.equal(world.controller.mode, 'stopped');
  assert.equal(world.controller.lastStop.reason, 'time-limit');
});

test('スリープなどで時間が飛んでも、そのぶんは数えない', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(100);
  const before = world.controller.meter.userSeconds;
  world.now += 5 * HOUR * 1000;
  await world.advance(1);
  assert.ok(world.controller.meter.userSeconds - before <= 1);
});

test('接続が切れているあいだは時間も利益も数えず、準備中に戻る', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(60);
  world.engine.connectedAt = Infinity;
  const { userSeconds } = world.controller.meter;
  await world.advance(30);
  assert.equal(world.controller.mode, 'starting');
  assert.equal(world.controller.meter.userSeconds, userSeconds);
});

test('採掘エンジンが突然終わったら、止まったことにして理由を残す', async () => {
  const world = createWorld();
  await world.controller.start();
  await world.advance(5);
  world.engine.running = false;
  world.engine.emit('exit', { expected: false, code: 1, signal: null, error: null });
  assert.equal(world.controller.mode, 'stopped');
  assert.equal(world.controller.lastStop.reason, 'engine-error');
});

test('途中で電源が落ちたときだけ印が残り、自分で止めたときは残らない', async () => {
  const world = createWorld();
  await world.controller.start();
  await world.advance(5);
  assert.ok(world.store.state.interruptedAt);
  world.controller.stop();
  assert.equal(world.store.state.interruptedAt, null);
  await world.controller.start();
  await world.advance(5);
  world.controller.stop('shutdown');
  assert.ok(world.store.state.interruptedAt);
});

test('速さを測るだけなら、プールにつながず手数料もない', async () => {
  const world = createWorld({ settings: { payout: { address: '' } }, state: { consent: null } });
  await world.controller.startMeasure();
  await world.advance(75);
  assert.equal(world.controller.mode, 'stopped');
  assert.equal(world.controller.lastStop.reason, 'measured');
  assert.equal(world.store.state.lastMeasure.hashrate, 2000);
  assert.equal(world.store.state.firstMinedAt, null, '測るだけでは「使い始め」にならない');
  assert.deepEqual(world.engine.calls, [['launch', 'measure'], ['kill']]);
  assert.ok(world.controller.snapshot().estimate.ready);
});

test('届いた計算の数だけ finds が増え、開発者のぶんは数えない', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(5);
  world.engine.accepted = 3;
  await world.advance(2);
  assert.equal(world.controller.snapshot().finds, 3);
});

test('通知は、条件が2回続いたときに1回だけ', async () => {
  const world = createWorld({
    settings: { alerts: { enabled: true, quietStart: 0, quietEnd: 0 } },
    state: { lastMeasure: { hashrate: 20000, threads: 4, at: 1 } },
    market: { priceYen: 500_000, change24h: 15 },
  });
  const check = () => {
    world.market.priceAt = world.now;
    return world.controller.checkAlert();
  };
  check();
  assert.equal(world.notifications.length, 0);
  world.now += 600_000;
  check();
  assert.equal(world.notifications.length, 1);
  assert.match(world.notifications[0].title, /今なら利益になるよー/);
  assert.match(world.notifications[0].body, /保証じゃない/);
  for (let i = 0; i < 10; i += 1) {
    world.now += 600_000;
    check();
  }
  assert.equal(world.notifications.length, 1, '同じ日に何度も鳴らない');
});

test('通知は初期状態ではオフ', async () => {
  const world = createWorld({
    state: { lastMeasure: { hashrate: 20000, threads: 4, at: 1 } },
    market: { priceYen: 500_000, change24h: 50 },
  });
  assert.equal(world.controller.checkAlert().why, 'off');
  assert.equal(world.controller.checkAlert().why, 'off');
  assert.equal(world.notifications.length, 0);
});

test('採掘中に受け取り先を変えたら、すぐ切り替わる', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(5);
  const previous = world.store.settings;
  world.store.settings = { ...previous, payout: { ...previous.payout, coin: 'LTC', address: 'new-address' } };
  world.controller.onSettingsChanged(previous);
  await world.advance(5);
  assert.match(world.engine.config.pools[0].user, /^LTC:new-address\./);
  assert.equal(world.controller.mode, 'mining');
});

test('温度などの見張りでエラーが出たら、見張りなしで掘り続けずに止める', async () => {
  const world = createWorld();
  await world.controller.start();
  await world.advance(5);
  world.controller.guard.evaluate = () => {
    throw new Error('broken');
  };
  await world.advance(1);
  assert.equal(world.controller.mode, 'stopped');
  assert.equal(world.engine.running, false);
  assert.equal(world.controller.lastStop.reason, 'internal-error');
});

test('ファイルに保存できないとき（空き容量なしなど）でも、必ず止まる', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(5);
  world.store.saveState = () => {
    throw new Error('ENOSPC');
  };
  await world.advance(60);
  assert.equal(world.controller.mode, 'mining');
  assert.equal(world.controller.snapshot().saveFailed, true, '画面には出す');
  world.controller.stop();
  assert.equal(world.controller.mode, 'stopped');
  assert.equal(world.engine.running, false);
});

test('毎日の損益が日付ごとに残り、合計と一致する', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(30 * HOUR);
  const { daily, totals } = world.controller.snapshot();
  assert.ok(daily.length >= 2, '日付をまたいだら分かれる');
  assert.match(daily[0].date, /^\d{4}-\d{2}-\d{2}$/);
  for (const key of ['revenueYen', 'powerYen', 'kwh']) {
    const sum = daily.reduce((total, day) => total + day[key], 0);
    assert.ok(Math.abs(sum - totals[key]) < 1e-6, key);
  }
});

test('立ち上げている最中に休む理由ができても、エラーにせず休み、あとで立ち上げ直す', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  // 本物と同じく、立ち上がるまでに時間がかかり、途中で終わらせると launch が失敗する
  const launch = world.engine.launch.bind(world.engine);
  const kill = world.engine.kill.bind(world.engine);
  let pending = null;
  world.engine.launch = (options) =>
    new Promise((resolve, reject) => {
      pending = { resolve: () => launch(options).then(resolve, reject), reject };
    });
  world.engine.kill = () => {
    pending?.reject(new Error('engine exited'));
    pending = null;
    kill();
  };

  world.readings = calmReadings({ onBattery: true });
  world.controller.start();
  await new Promise((resolve) => setImmediate(resolve));
  await world.advance(3);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(world.controller.mode, 'paused');
  assert.equal(world.controller.pauseInfo.reason, 'battery');
  assert.equal(world.engine.running, false);

  world.readings = calmReadings();
  await world.advance(1);
  pending.resolve();
  await world.advance(5);
  assert.equal(world.controller.mode, 'mining');
});

test('再開しかけたところでまた休んだら、休んだままでいる', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(5);
  world.readings = calmReadings({ onBattery: true });
  await world.advance(2);
  // つなぎ先の指示に時間がかかっているうちに、また休む理由ができる
  const setPools = world.engine.setPools.bind(world.engine);
  let release;
  world.engine.setPools = (...args) => new Promise((resolve) => (release = () => setPools(...args).then(resolve)));
  world.readings = calmReadings();
  await world.advance(1);
  world.readings = calmReadings({ onBattery: true });
  await world.advance(1);
  release();
  await world.advance(10);
  assert.equal(world.controller.mode, 'paused');
  assert.ok(!world.engine.running || world.engine.paused, '休憩中と出しながら掘り続けない');
});

test('休憩中なのに計算が続いていたら、終わらせる', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  await world.controller.start();
  await world.advance(5);
  world.engine.pause = async () => {}; // 「休みました」と返事だけして、実際には休まない
  world.readings = calmReadings({ onBattery: true });
  await world.advance(8);
  assert.equal(world.controller.mode, 'paused');
  assert.equal(world.engine.running, false);
});

test('つなぎ先の切り替えに失敗したら、あいまいなまま掘らずに、利用者のぶんで立ち上げ直す', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  const setPools = world.engine.setPools.bind(world.engine);
  // 指示は届いて開発者のぶんに切り替わったのに、返事だけが来ない
  world.engine.setPools = async (pools, tag) => {
    if (tag === 'dev') {
      world.engine.actualPools = pools;
      throw new Error('engine timeout');
    }
    await setPools(pools, tag);
  };
  await world.controller.start();
  await world.advance(3 * HOUR);
  assert.equal(world.controller.mode, 'mining');
  assert.match(world.engine.actualPools[0].user, /^DOGE:/, '利用者のぶんを掘っている');
  assert.equal(world.engine.activeTag, 'user');
  assert.equal(world.feeLog.at(-1).result, 'failed');
});

test('立ち上げている最中に受け取り先を変えても、新しいほうを掘る', async () => {
  const world = createWorld({ settings: NO_LIMITS });
  const launch = world.engine.launch.bind(world.engine);
  world.engine.launch = async (options) => {
    const previous = world.store.settings;
    world.store.settings = { ...previous, payout: { ...previous.payout, coin: 'LTC', address: 'new-address' } };
    world.controller.onSettingsChanged(previous);
    await launch(options);
  };
  await world.controller.start();
  await world.advance(10);
  assert.equal(world.controller.mode, 'mining');
  assert.match(world.engine.config.pools[0].user, /^LTC:new-address\./);
});

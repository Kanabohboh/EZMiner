// テスト用の代役。ここにあるものは test/ の中だけで使い、アプリ本体には入らない。

import { EventEmitter } from 'node:events';
import { DEFAULT_SETTINGS, loadSettings, updateSettings } from '../src/core/settings.js';
import { MinerController, CONSENT_VERSION } from '../src/core/controller.js';

export const XMR_ADDRESS =
  '48edfHu7V9Z84YzzMa6fUueoELZ9ZRXq9VetWzYGzKt52XU5xvqgzYnDK9URnRoJMk1j8nLwEVsaSWJ4fhdUyZijBGUicoD';
export const DOGE_ADDRESS = 'DHpRvHZhtr1b7wYciT3Kn7P9cX92WPrmi4';

/** 時計を手で進められる採掘エンジンの代役。計算はしない */
export class FakeEngine extends EventEmitter {
  constructor(clock) {
    super();
    this.clock = clock;
    this.calls = [];
    this.connectDelay = 2000;
    this.failPools = null;
    this.hashratePerThread = 500;
    this.generation = 0;
    this.#clear();
  }

  #clear() {
    this.running = false;
    this.config = null; // EZMinerが「こうなっているはず」と思っている設定
    this.actualPools = null; // 実際につながっている先
    this.tag = null;
    this.connectedAt = null;
    this.activeTag = null;
    this.donating = false;
    this.paused = false;
    this.accepted = 0;
    this.status = {
      responding: false,
      connected: false,
      paused: false,
      hashrate10s: null,
      hashrate60s: null,
      accepted: 0,
      rejected: 0,
      failures: 0,
      l3Bytes: null,
      cpuName: null,
      poolHost: null,
    };
  }

  async launch({ threads, pools, mode, tag }) {
    if (this.running) throw new Error('engine is already running');
    this.calls.push(['launch', mode]);
    this.#clear();
    this.running = true;
    this.mode = mode;
    this.config = { threads, pools };
    this.actualPools = pools;
    this.tag = tag;
    this.connectedAt = this.clock() + this.connectDelay;
  }

  kill() {
    if (!this.running) return;
    this.calls.push(['kill']);
    this.#clear();
  }

  async pause() {
    if (!this.running) throw new Error('not running');
    this.calls.push(['pause']);
    this.paused = true;
  }

  async resume() {
    this.calls.push(['resume']);
    this.paused = false;
  }

  async setPools(pools, tag) {
    if (!this.running) throw new Error('not running');
    this.calls.push(['setPools', tag]);
    this.tag = tag;
    if (JSON.stringify(pools) === JSON.stringify(this.config.pools)) return;
    this.config.pools = pools;
    this.actualPools = pools;
    this.activeTag = null;
    this.connectedAt = this.failPools === tag ? Infinity : this.clock() + this.connectDelay;
  }

  isOn(pools, tag) {
    return this.tag === tag && JSON.stringify(pools) === JSON.stringify(this.config?.pools);
  }

  async setThreads(threads) {
    this.calls.push(['setThreads', threads]);
    this.config.threads = threads;
  }

  get threads() {
    return this.config?.threads ?? 0;
  }

  async poll() {
    if (!this.running) return this.status;
    const connected = this.mode === 'measure' ? true : this.clock() >= this.connectedAt;
    if (connected) this.activeTag = this.tag;
    const speed = connected && !this.paused ? this.threads * this.hashratePerThread : null;
    this.status = {
      ...this.status,
      responding: true,
      connected,
      paused: this.paused,
      hashrate10s: speed,
      hashrate60s: speed,
      accepted: this.accepted,
    };
    return this.status;
  }
}

export function calmReadings(extra = {}) {
  return {
    tempC: 50,
    thermalState: null,
    speedLimit: null,
    onBattery: false,
    idleSeconds: 9999,
    appFocused: false,
    otherLoad: 3,
    ...extra,
  };
}

/** 時計つきの一式。advance(秒) で1秒ずつ進める */
export function createWorld({ settings = {}, state = {}, developer = {}, market = {}, logicalCores = 16 } = {}) {
  let now = Date.UTC(2026, 11, 30, 3, 0, 0);
  const clock = () => now;
  const engine = new FakeEngine(clock);
  const world = {
    engine,
    readings: calmReadings(),
    notifications: [],
    feeLog: [],
    enginePath: '/fake/xmrig',
    market: {
      priceYen: 64000,
      change24h: 0,
      priceAt: now,
      network: { difficulty: 800e9, reward: 0.6 },
      ...market,
    },
    get now() {
      return now;
    },
    set now(value) {
      now = value;
    },
  };
  const base = loadSettings({ payout: { pool: 'unmineable', coin: 'DOGE', address: DOGE_ADDRESS } });
  const store = {
    settings: updateSettings(base, settings),
    state: {
      tutorial: {},
      consent: { version: CONSENT_VERSION, at: now },
      firstMinedAt: null,
      interruptedAt: null,
      meter: {},
      totals: { kwh: 0, powerYen: 0, revenueYen: 0 },
      lastMeasure: null,
      engineInfo: null,
      sessions: [],
      daily: [],
      lastAlertAt: null,
      lastAlert: null,
      seenBattery: false,
      ...state,
    },
    saves: 0,
    saveState() {
      this.saves += 1;
    },
    appendFeeLog: (entry) => world.feeLog.push(entry),
  };
  world.store = store;
  world.controller = new MinerController({
    engine,
    sensors: { read: () => world.readings },
    market: { snapshot: () => world.market },
    store,
    developer: {
      feeDestination: { pool: 'unmineable', coin: 'LTC', address: 'dev-address' },
      waiveFeeWhileLoss: false,
      ...developer,
    },
    device: { logicalCores, isLaptop: false },
    getEnginePath: async () => world.enginePath,
    notify: (message) => world.notifications.push(message),
    clock,
  });
  world.advance = async (seconds, each) => {
    for (let i = 0; i < seconds; i += 1) {
      now += 1000;
      each?.(i);
      await world.controller.tick();
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  return world;
}

export { DEFAULT_SETTINGS };

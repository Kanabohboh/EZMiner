// 温度・負荷・電源・操作の有無を集める。値は core/safety.js がまとめて判断に使う。

import os from 'node:os';
import fs from 'node:fs';
import { TemperatureReader } from './temperature.js';

const TEMPERATURE_EVERY_MS = 5000;

export class Sensors {
  /**
   * powerMonitor  Electronのもの
   * isAppFocused  EZMinerの画面を見ているか
   * engineLoad    採掘エンジン自身が使っているCPUの割合(%)。準備中で分からないときは null
   */
  constructor({ powerMonitor, isAppFocused, engineLoad, platform = process.platform, temperature }) {
    this.powerMonitor = powerMonitor;
    this.isAppFocused = isAppFocused;
    this.engineLoad = engineLoad;
    this.platform = platform;
    this.temperature = temperature ?? new TemperatureReader({ platform });
    this.speedLimit = null;
    this.cpu = null;
    this.totalLoad = null;
    this.lastTemperatureAt = 0;
    this.watching = false;
    if (platform === 'win32' || platform === 'darwin') {
      powerMonitor.on('speed-limit-change', ({ limit }) => {
        this.speedLimit = limit;
      });
    }
  }

  /** 掘っている（測っている）あいだだけ温度を読みにいく */
  watchTemperature(watching) {
    if (this.watching === watching) return;
    this.watching = watching;
    this.lastTemperatureAt = 0;
    if (!watching) this.temperature.stop();
  }

  read() {
    const now = Date.now();
    if (this.watching && now - this.lastTemperatureAt >= TEMPERATURE_EVERY_MS) {
      this.lastTemperatureAt = now;
      this.temperature
        .update(now)
        .then(() => {
          if (!this.watching) this.temperature.stop(); // 読んでいるあいだに停止した
        })
        .catch(() => {});
    }
    this.totalLoad = this.#measureLoad();
    const own = this.engineLoad();
    return {
      tempC: this.temperature.value,
      tempSource: this.temperature.source,
      thermalState: this.#thermalState(),
      speedLimit: this.speedLimit,
      onBattery: this.#ask(() => this.powerMonitor.isOnBatteryPower()),
      idleSeconds: this.#ask(() => this.powerMonitor.getSystemIdleTime()),
      appFocused: this.isAppFocused(),
      totalLoad: this.totalLoad,
      otherLoad: this.totalLoad === null || own === null ? null : Math.max(0, this.totalLoad - own),
    };
  }

  #thermalState() {
    if (this.platform !== 'darwin') return null;
    const state = this.#ask(() => this.powerMonitor.getCurrentThermalState());
    return state === 'unknown' ? null : state;
  }

  #ask(question) {
    try {
      return question();
    } catch {
      return null;
    }
  }

  /** PC全体のCPU使用率(%)。前回呼ばれたときからの平均を、少しならして返す */
  #measureLoad() {
    const current = os.cpus().reduce(
      (sum, { times }) => {
        const busy = times.user + times.nice + times.sys + times.irq;
        return { busy: sum.busy + busy, total: sum.total + busy + times.idle };
      },
      { busy: 0, total: 0 },
    );
    const previous = this.cpu;
    this.cpu = current;
    if (!previous || current.total <= previous.total) return this.totalLoad;
    const load = (100 * (current.busy - previous.busy)) / (current.total - previous.total);
    return this.totalLoad === null ? load : this.totalLoad * 0.6 + load * 0.4;
  }
}

/** ノートPCだと確かに分かるときだけ true（分からなければ false。電池で動いたことがあれば後から分かる） */
export function detectLaptop(platform = process.platform, root = '/sys/class/power_supply') {
  if (platform !== 'linux') return false;
  try {
    return fs.readdirSync(root).some((name) => /^BAT/i.test(name));
  } catch {
    return false;
  }
}

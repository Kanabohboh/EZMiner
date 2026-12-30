// 安全のための判断。
// センサーの値を毎秒受け取って、「掘っていい / 半分に落とす / 休む / 止める」を決める。
// 値が取れないセンサーは null で渡ってくる。null は「安全」とは見なさず、その項目を判断に使わないだけ。

/** 休む・止める理由。画面の文章は ui/messages.js にある */
export const REASONS = Object.freeze({
  HOT: 'hot', // 熱い
  HOT_REPEAT: 'hot-repeat', // 何度も熱くなった
  WARM: 'warm', // 少し熱いので半分に
  BATTERY: 'battery', // 電源につながっていない
  IN_USE: 'in-use', // PCを使い始めた
  OTHER_LOAD: 'other-load', // 他のアプリが重い
  REST: 'rest', // 長く動かしたので休憩
  TIME_LIMIT: 'time-limit', // 1回の上限時間
});

const INPUT_RECENT_SECONDS = 5; // これより最近に操作があれば「使っている」
const HOT_CONFIRM_SECONDS = 3; // 一瞬の跳ね上がりで止まらないように、続いたら熱いと判断
const HOT_SIGNAL_CONFIRM_SECONDS = 10; // 温度ではなくOSの「熱い」合図で判断するときは長めに見る
const SPEED_LIMIT_HOT = 80; // OSがCPUの速度をこれより下げていたら、熱で絞られていると見なす(%)
const HOT_COOLDOWN_SECONDS = 120; // 熱で休んだら最低これだけ休む
const HOT_RELEASE_MARGIN = 15; // 上限より何度下がったら再開するか
const WARM_MARGIN = 8; // 上限の何度手前から負荷を半分にするか
const WARM_RELEASE_MARGIN = 5;
const LOAD_CONFIRM_SECONDS = 10;
const LOAD_RELEASE_SECONDS = 60;
const HOT_REPEAT_COUNT = 3; // 1時間に3回熱くなったら、その日は止める
const HOUR_MS = 60 * 60 * 1000;

export class SafetyGuard {
  constructor() {
    this.reset(0);
  }

  /** 「はじめる」を押したときに呼ぶ */
  reset(now) {
    this.startedAt = now;
    this.runSeconds = 0; // 休まずに掘り続けている時間
    this.hotSince = null;
    this.hotUntil = 0;
    this.hot = false;
    this.hotEvents = [];
    this.warm = false;
    this.inUse = false;
    this.loadHighSince = null;
    this.loadLowSince = null;
    this.loadHigh = false;
    this.restUntil = 0;
  }

  /**
   * readings:
   *   tempC         CPU温度(℃) / null
   *   thermalState  'nominal' | 'fair' | 'serious' | 'critical' / null (macOS)
   *   speedLimit    OSが熱で絞っているときの速度(%) / null (Windows, macOS)
   *   onBattery     true | false / null
   *   idleSeconds   最後の操作からの秒数 / null
   *   appFocused    EZMinerの画面を見ているか（この画面での操作は「使っている」に数えない）
   *   otherLoad     他のアプリのCPU使用率(%) / null
   * mining: この1秒間、実際に掘っていたか
   */
  evaluate(readings, settings, now, mining, dtSeconds = 1) {
    this.runSeconds = mining ? this.runSeconds + dtSeconds : this.runSeconds;

    // --- 1回の上限時間 ---
    if (settings.stopAfterHours > 0 && now - this.startedAt >= settings.stopAfterHours * HOUR_MS) {
      return { verdict: 'stop', reason: REASONS.TIME_LIMIT };
    }

    // --- 熱 ---
    this.#updateHeat(readings, settings, now);
    if (this.hotEvents.length >= HOT_REPEAT_COUNT) {
      return { verdict: 'stop', reason: REASONS.HOT_REPEAT };
    }
    if (this.hot) return this.#pause(REASONS.HOT, this.hotUntil > now ? this.hotUntil : null);

    // --- 電源 ---
    if (settings.pauseOnBattery && readings.onBattery === true) return this.#pause(REASONS.BATTERY);

    // --- PCを使い始めた ---
    this.#updateInUse(readings, settings);
    if (this.inUse) return this.#pause(REASONS.IN_USE);

    // --- 他のアプリが重い ---
    this.#updateOtherLoad(readings, settings, now);
    if (this.loadHigh) return this.#pause(REASONS.OTHER_LOAD);

    // --- 休憩 ---
    if (this.restUntil > now) return this.#pause(REASONS.REST, this.restUntil);
    if (settings.restEveryMinutes > 0 && this.runSeconds >= settings.restEveryMinutes * 60) {
      this.runSeconds = 0;
      this.restUntil = now + Math.max(1, settings.restMinutes) * 60 * 1000;
      return this.#pause(REASONS.REST, this.restUntil);
    }

    if (this.warm) return { verdict: 'half', reason: REASONS.WARM };
    return { verdict: 'run', reason: null };
  }

  /** 「いますぐ再開」を押したとき。熱・電源の休憩は飛ばせない */
  skipSoftPause() {
    this.inUse = false;
    this.loadHigh = false;
    this.loadHighSince = null;
    this.loadLowSince = null;
    this.restUntil = 0;
  }

  #pause(reason, until = null) {
    return { verdict: 'pause', reason, until };
  }

  #updateHeat({ tempC, thermalState, speedLimit }, settings, now) {
    const limit = settings.maxTempC;
    const hotByTemp = Number.isFinite(tempC) && tempC >= limit;
    const hotByOs =
      thermalState === 'serious' ||
      thermalState === 'critical' ||
      (Number.isFinite(speedLimit) && speedLimit < SPEED_LIMIT_HOT);

    if (!this.hot) {
      if (hotByTemp || hotByOs) {
        this.hotSince ??= now;
        const confirm = hotByTemp ? HOT_CONFIRM_SECONDS : HOT_SIGNAL_CONFIRM_SECONDS;
        if (now - this.hotSince >= confirm * 1000) {
          this.hot = true;
          this.hotSince = null;
          this.hotUntil = now + HOT_COOLDOWN_SECONDS * 1000;
          this.hotEvents.push(now);
        }
      } else {
        this.hotSince = null;
      }
    } else {
      const cooled = (!Number.isFinite(tempC) || tempC <= limit - HOT_RELEASE_MARGIN) && !hotByOs;
      if (now >= this.hotUntil && cooled) this.hot = false;
    }
    this.hotEvents = this.hotEvents.filter((at) => now - at < HOUR_MS);

    if (Number.isFinite(tempC) || thermalState) {
      const warmAt = limit - WARM_MARGIN;
      if (!this.warm) {
        this.warm = (Number.isFinite(tempC) && tempC >= warmAt) || thermalState === 'fair';
      } else {
        this.warm = (Number.isFinite(tempC) && tempC > warmAt - WARM_RELEASE_MARGIN) || thermalState === 'fair';
      }
    } else {
      this.warm = false;
    }
  }

  #updateInUse({ idleSeconds, appFocused }, settings) {
    if (!settings.pauseWhenInUse || !Number.isFinite(idleSeconds)) {
      this.inUse = false;
      return;
    }
    if (!this.inUse) {
      this.inUse = !appFocused && idleSeconds < INPUT_RECENT_SECONDS;
    } else if (idleSeconds >= settings.resumeIdleSeconds) {
      this.inUse = false;
    }
  }

  #updateOtherLoad({ otherLoad }, settings, now) {
    const limit = settings.otherLoadPercent;
    if (!(limit > 0) || !Number.isFinite(otherLoad)) {
      this.loadHigh = false;
      this.loadHighSince = null;
      this.loadLowSince = null;
      return;
    }
    if (!this.loadHigh) {
      if (otherLoad >= limit) {
        this.loadHighSince ??= now;
        if (now - this.loadHighSince >= LOAD_CONFIRM_SECONDS * 1000) {
          this.loadHigh = true;
          this.loadHighSince = null;
          this.loadLowSince = null;
        }
      } else {
        this.loadHighSince = null;
      }
    } else if (otherLoad < limit / 2) {
      this.loadLowSince ??= now;
      if (now - this.loadLowSince >= LOAD_RELEASE_SECONDS * 1000) {
        this.loadHigh = false;
        this.loadLowSince = null;
      }
    } else {
      this.loadLowSince = null;
    }
  }
}

/** 使うスレッド数（CPUの作業レーンの数）を、負荷の上限から決める */
export function threadsForLoad({ logicalCores, percent, l3Bytes = null }) {
  const cores = Math.max(1, logicalCores || 1);
  const wanted = Math.max(1, Math.floor((cores * percent) / 100));
  // RandomXは1スレッドにつき2MBのL3キャッシュを使う。それを超えて増やしても
  // 速くならず電気だけ食うので、分かっている場合は抑える
  const cacheLimit = l3Bytes > 0 ? Math.max(1, Math.floor(l3Bytes / (2 * 1024 * 1024))) : Infinity;
  return Math.min(wanted, cacheLimit, cores);
}

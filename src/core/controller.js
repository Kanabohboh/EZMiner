// EZMinerの頭脳。
// 「はじめる」「とめる」を受け取り、毎秒センサーを見て、掘る・休む・止めるを決め、
// 手数料の時間割りと、利益・電気代の目安を管理する。
//
// PCに固有の処理（プロセスの起動、温度の読み取りなど）はここには書かず、
// engine / sensors / market / store として外から受け取る。
// スマホなど別のデバイスに広げるときは、その4つを差し替えればよい。

import { evaluateAlert, alertMessage } from './alerts.js';
import { localDate } from './dates.js';
import { FEE_RULES, FeeMeter, feeStatus } from './fee.js';
import { buildPoolEntries, isPayoutReady, poolFeeRate, poolLabel } from './pools.js';
import { ENGINE_FEE_RATE, estimatePerDay, estimateWatts } from './profit.js';
import { REASONS, SafetyGuard, threadsForLoad } from './safety.js';

/** 同意の内容（手数料など）が変わったら数字を上げる。上げると、次に始める前にもう一度確認が出る */
export const CONSENT_VERSION = 1;

const MAX_STEP_SECONDS = 5; // これ以上あいた時間は数えない（スリープや時計のずれ対策）
const FEE_CONNECT_TIMEOUT_MS = 30_000;
const FEE_RETRY_MS = 10 * 60_000;
const FREE_MEMORY_AFTER_MS = 3 * 60_000; // 休憩がこれより長引いたら、メモリも返す
const MEASURE_SECONDS = 60;
const MEASURE_WARMUP_MS = 10_000;
const MEASURE_TIMEOUT_MS = 5 * 60_000;
const SAVE_EVERY_MS = 30_000;
const POLL_EVERY_MS = 1000;
const DAILY_KEPT = 90; // 毎日の損益を残しておく日数
const LOST_AFTER_MS = 10_000; // 計算がこれだけ途切れたら「準備中」に戻して見せる
const PAUSE_CHECK_MS = 5_000; // 休憩に入ってこれだけたっても計算が続いていたら、終わらせる

export class MinerController {
  /**
   * engine     採掘エンジン（launch / kill / pause / resume / setPools / isOn / setThreads / poll）
   * sensors    read() が温度や負荷を返す
   * market     snapshot() が価格と採掘難易度を返す
   * store      settings / state / save() / appendFeeLog()
   * developer  手数料の送り先など（developer.js）
   * device     { logicalCores, isLaptop }  isLaptopは分かるときだけ true
   * getEnginePath  採掘エンジンの実行ファイルを確かめて、パスを返す（なければ null）
   */
  constructor({
    engine,
    sensors,
    market,
    store,
    developer,
    device,
    getEnginePath,
    notify = () => {},
    clock = Date.now,
    measureSeconds = MEASURE_SECONDS,
  }) {
    Object.assign(this, {
      engine,
      sensors,
      market,
      store,
      developer,
      device,
      getEnginePath,
      notify,
      clock,
      measureSeconds,
    });
    this.guard = new SafetyGuard();
    this.meter = new FeeMeter(store.state.meter);
    this.mode = 'stopped'; // 'stopped' | 'starting' | 'mining' | 'paused' | 'measuring'
    this.pauseInfo = null; // { reason, until }
    this.lastStop = null; // { reason, at, detail }
    this.session = null;
    this.measure = null;
    this.slot = null; // 開発者のぶんを掘っている番 { phase, at, seconds, target, rate }
    this.feeRetryAt = 0;
    this.half = false;
    this.launchTicket = 0; // 立ち上げるたび、止めるたびに増える。古い処理の続きを無視するための番号
    this.launching = false;
    this.switching = false; // つなぎ先の切り替えを頼んで、返事を待っている
    this.ticking = false;
    this.pausedSince = null;
    this.lastHashingAt = 0;
    this.lastTickAt = clock();
    this.lastPollAt = 0;
    this.lastSaveAt = clock();
    this.lastAccepted = 0;
    this.finds = 0; // 計算がプールに届いた数（宝石や石ころが出る合図）
    this.alertConfirmed = false;
    this.saveFailed = false;
    this.readings = {};
    this.listeners = new Set();

    engine.on('exit', (info) => this.#onEngineExit(info));
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get settings() {
    return this.store.settings;
  }

  get active() {
    return this.mode !== 'stopped';
  }

  // ---- はじめる・とめる ----

  /** 始める前に足りないもの */
  async blockers() {
    const list = [];
    if (!(await this.getEnginePath())) list.push('engine');
    if (!isPayoutReady(this.settings.payout)) list.push('payout');
    if (this.store.state.consent?.version !== CONSENT_VERSION) list.push('consent');
    return list;
  }

  async start() {
    if (this.active) return { ok: true, blockers: [] };
    const blockers = await this.blockers();
    if (blockers.length > 0) return { ok: false, blockers };
    if (this.active) return { ok: true, blockers: [] };

    const now = this.clock();
    this.guard.reset(now);
    this.session = { startedAt: now, userSeconds: 0, devSeconds: 0, revenueYen: 0, powerYen: 0, kwh: 0, priced: true };
    this.lastStop = null;
    this.pauseInfo = null;
    this.slot = null;
    this.half = false;
    this.finds = 0;
    this.#setMode('starting');
    await this.#launch();
    return { ok: true, blockers: [] };
  }

  /** とめる。どんな状態からでも、すぐ止まる */
  stop(reason = 'user', detail = null) {
    if (!this.active) return;
    const now = this.clock();
    this.#killEngine();
    this.#closeSlot('stopped');
    if (this.session) {
      const { startedAt, userSeconds, devSeconds, revenueYen, powerYen, kwh, priced } = this.session;
      this.lastSession = {
        startedAt,
        endedAt: now,
        userSeconds,
        devSeconds,
        revenueYen,
        powerYen,
        kwh,
        priced,
        reason,
      };
      if (userSeconds + devSeconds >= 1) this.#recordSession(this.lastSession);
    }
    this.lastStop = { reason, at: now, detail };
    this.session = null;
    this.measure = null;
    this.pauseInfo = null;
    this.pausedSince = null;
    this.half = false;
    // 自分で止めたときは「途中で終わった」印を消す。PCの終了で途切れたときだけ残す
    this.store.state.interruptedAt = reason === 'shutdown' ? now : null;
    this.save();
    this.#setMode('stopped');
  }

  /** 休憩中に「いますぐ再開」を押したとき */
  resumeNow() {
    if (this.mode !== 'paused') return;
    this.guard.skipSoftPause();
  }

  /** 速さを測るだけ。プールにつながず、コインも掘らず、手数料もない */
  async startMeasure() {
    if (this.active) return { ok: false, blockers: [] };
    if (!(await this.getEnginePath())) return { ok: false, blockers: ['engine'] };
    if (this.active) return { ok: false, blockers: [] };
    const now = this.clock();
    this.guard.reset(now);
    this.lastStop = null;
    this.measure = { startedAt: now, hashingSince: null, samples: [] };
    this.#setMode('measuring');
    await this.#launch('measure');
    return { ok: true, blockers: [] };
  }

  async #launch(mode = 'mine') {
    this.launchTicket += 1;
    this.launching = true;
    const ticket = this.launchTicket;
    const cancelled = () => ticket !== this.launchTicket;
    try {
      const exePath = await this.getEnginePath();
      if (cancelled()) return;
      if (!exePath) throw Object.assign(new Error('engine is missing'), { code: 'ENOENT' });
      await this.engine.launch({
        exePath,
        mode,
        threads: this.#threads(),
        pools: mode === 'mine' ? buildPoolEntries(this.settings.payout) : [],
        tag: 'user',
      });
      if (cancelled()) return;
      this.launching = false;
      this.lastAccepted = 0;
    } catch (error) {
      if (!cancelled() && this.active) this.stop('engine-error', error.code ?? error.message);
    }
  }

  /** エンジンをすぐ終わらせる。立ち上げの途中なら、その立ち上げも取り消す */
  #killEngine() {
    this.launchTicket += 1;
    this.launching = false;
    this.engine.kill();
  }

  /** エンジンへの指示が失敗したら、どうなったか分からないまま掘り続けず、立ち上げ直す */
  #orRelaunch(operation) {
    const ticket = this.launchTicket;
    return operation.catch(() => {
      if (ticket !== this.launchTicket) return; // もう止めたか、立ち上げ直したあと
      this.#killEngine();
      this.#endSlot('failed');
      if (this.mode !== 'paused') this.#relaunch();
    });
  }

  #relaunch() {
    this.#setMode('starting');
    this.#launch();
  }

  #onEngineExit({ expected, code, error }) {
    if (expected || !this.active) return;
    this.stop('engine-error', error?.code ?? `exit ${code}`);
  }

  // ---- 毎秒の仕事 ----

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.#step();
    } catch (error) {
      // 温度などの見張りができていないまま、掘り続けることはしない
      this.stop('internal-error', error.message);
    } finally {
      this.ticking = false;
    }
  }

  async #step() {
    const now = this.clock();
    const elapsed = (now - this.lastTickAt) / 1000;
    const dt = elapsed > 0 && elapsed <= MAX_STEP_SECONDS ? elapsed : 0;
    this.lastTickAt = now;
    this.readings = this.sensors.read();
    if (this.readings.onBattery) this.store.state.seenBattery = true;

    if (this.active && this.engine.running && now - this.lastPollAt >= POLL_EVERY_MS - 50) {
      this.lastPollAt = now;
      await this.engine.poll();
      if (!this.active) return;
    }

    if (this.mode === 'measuring') this.#tickMeasure(now);
    else if (this.active) this.#tickMining(now, dt);

    if (this.active && now - this.lastSaveAt >= SAVE_EVERY_MS) this.save();
    this.#emit();
  }

  #tickMining(now, dt) {
    const hashing = this.#isHashing();
    const decision = this.guard.evaluate(this.readings, this.settings.safety, now, hashing, dt);

    if (decision.verdict === 'stop') {
      this.stop(decision.reason);
      return;
    }
    if (decision.verdict === 'pause') {
      this.#pauseFor(decision, now);
      return;
    }
    if (this.mode === 'paused') {
      this.#resume();
      return;
    }
    if (!this.engine.running) {
      if (!this.launching) this.#relaunch();
      return;
    }

    if (hashing) this.lastHashingAt = now;
    if (hashing && this.mode === 'starting') {
      this.store.state.firstMinedAt ??= now; // 「使い始め」はここで決まる
      this.store.state.interruptedAt = now; // 途中で電源が落ちたときの目印。正常に止めれば消える
      this.#setMode('mining');
      this.save();
    } else if (this.mode === 'mining' && now - this.lastHashingAt > LOST_AFTER_MS) {
      this.#setMode('starting'); // 接続が切れた。XMRigが自分でつなぎ直すのを待つ
    }

    this.#applyThreads(decision.verdict === 'half');
    if (hashing) this.#countTime(dt);
    this.#tickFee(now, dt, hashing);
    this.#syncPools();
    this.#countFinds();
  }

  /** 実際に計算が走っているか。準備中や切断中は false */
  #isHashing() {
    const { status } = this.engine;
    return this.engine.running && status.responding && status.connected && !status.paused && status.hashrate10s > 0;
  }

  #pauseFor({ reason, until }, now) {
    this.pauseInfo = { reason, until: until ?? null };
    if (this.mode !== 'paused') {
      this.pausedSince = now;
      this.#closeSlot('paused');
      this.#setMode('paused');
      // 立ち上げの途中なら取り消す（再開するときに立ち上げ直す）。
      // うまく一時停止できなかったときも、確実なほう（終了）を選ぶ
      if (this.launching) this.#killEngine();
      else this.#orRelaunch(this.engine.pause());
      return;
    }
    const { running, status } = this.engine;
    const resting = now - this.pausedSince;
    const stillWorking = status.responding && !status.paused && resting >= PAUSE_CHECK_MS;
    if (running && (stillWorking || resting >= FREE_MEMORY_AFTER_MS)) this.#killEngine();
  }

  #resume() {
    this.pauseInfo = null;
    this.pausedSince = null;
    if (!this.engine.running) {
      this.#relaunch();
      return;
    }
    this.#setMode('starting');
    // 開発者のぶんの途中で休んでいたら、利用者のぶんに戻してから再開する
    const pools = buildPoolEntries(this.settings.payout);
    this.#orRelaunch(Promise.all([this.engine.setPools(pools, 'user'), this.engine.resume()]));
  }

  /**
   * つなぎ先を、いま掘るべき相手（ふだんは利用者、手数料の番だけ開発者）にそろえる。
   * 毎秒確かめるので、切り替えの前後で何が起きても、ずれたままにはならない。
   */
  #syncPools() {
    const { engine } = this;
    if (this.switching || !engine.running || !engine.status.responding) return;
    const tag = this.slot ? 'dev' : 'user';
    const pools = buildPoolEntries(this.slot ? this.developer.feeDestination : this.settings.payout);
    if (engine.isOn(pools, tag)) return;
    this.switching = true;
    this.#orRelaunch(engine.setPools(pools, tag)).finally(() => {
      this.switching = false;
    });
  }

  #threads(half = false) {
    const threads = threadsForLoad({
      logicalCores: this.device.logicalCores,
      percent: this.settings.load.percent,
      l3Bytes: this.store.state.engineInfo?.l3Bytes ?? null,
    });
    return half ? Math.max(1, Math.floor(threads / 2)) : threads;
  }

  #applyThreads(half) {
    this.half = half;
    const wanted = this.#threads(half);
    if (this.mode !== 'mining' || this.changingThreads || this.engine.threads === wanted) return;
    this.changingThreads = true;
    this.engine
      .setThreads(wanted)
      .catch(() => {})
      .finally(() => {
        this.changingThreads = false;
      });
  }

  // ---- 時間・利益・電気代の記録 ----

  #countTime(dt) {
    const { status } = this.engine;
    const { totals } = this.store.state;
    const watts = this.watts();
    const kwh = (watts.watts * dt) / 3_600_000;
    const powerYen = kwh * this.settings.power.yenPerKwh;
    this.session.kwh += kwh;
    this.session.powerYen += powerYen;
    totals.kwh += kwh;
    totals.powerYen += powerYen;
    const today = this.#today();
    today.kwh += kwh;
    today.powerYen += powerYen;

    if (this.engine.donating) return; // XMRigの作者への寄付の時間。どちらのぶんにも数えない

    if (this.engine.activeTag === 'dev') {
      this.session.devSeconds += dt;
      return; // 秒数は #tickFee でメーターにつける
    }
    if (this.engine.activeTag !== 'user') return; // 切り替え中

    const fee = this.fee();
    this.meter.addUserTime(dt, fee.effectiveRate);
    this.session.userSeconds += dt;
    today.seconds += dt;
    const perDay = this.#estimateFor(status.hashrate60s || status.hashrate10s, { devFeeRate: 0 });
    if (perDay.ready) {
      const revenue = (perDay.revenueYen * dt) / 86400;
      this.session.revenueYen += revenue;
      totals.revenueYen += revenue;
      today.revenueYen += revenue;
    } else {
      this.session.priced = false; // 価格が取れない時間があった
    }

    if (status.hashrate60s > 0 && this.session.userSeconds >= 90 && !this.half) {
      this.store.state.lastMeasure = { hashrate: status.hashrate60s, threads: this.engine.threads, at: this.clock() };
    }
    if (status.l3Bytes || status.cpuName) {
      this.store.state.engineInfo = { l3Bytes: status.l3Bytes, cpuName: status.cpuName };
    }
  }

  /** きょうの記録（グラフ用）。日付が変わったら新しい行を作る */
  #today() {
    const { daily } = this.store.state;
    const date = localDate(this.clock());
    if (daily.at(-1)?.date !== date) {
      daily.push({ date, seconds: 0, revenueYen: 0, powerYen: 0, kwh: 0 });
      if (daily.length > DAILY_KEPT) daily.shift();
    }
    return daily.at(-1);
  }

  #countFinds() {
    const { accepted } = this.engine.status;
    if (accepted > this.lastAccepted && this.engine.activeTag === 'user') this.finds += accepted - this.lastAccepted;
    this.lastAccepted = accepted;
  }

  // ---- 開発者手数料（時間割り） ----

  /** いまの手数料の状態 */
  fee() {
    const waived = this.developer.waiveFeeWhileLoss && this.#isLoss();
    return feeStatus({
      firstMinedAt: this.store.state.firstMinedAt,
      now: this.clock(),
      configured: isPayoutReady(this.developer.feeDestination),
      waived,
    });
  }

  #isLoss() {
    const estimate = this.#estimateFor(this.#bestHashrate().hashrate, { devFeeRate: 0 });
    return !estimate.ready || estimate.netYen < 0;
  }

  #tickFee(now, dt, hashing) {
    if (!this.slot) {
      const fee = this.fee();
      const ready = hashing && this.engine.activeTag === 'user' && !this.engine.donating;
      if (!fee.collecting || !this.meter.isDue() || !ready || now < this.feeRetryAt) return;
      // つなぎ先は、このすぐあとの #syncPools が開発者に切り替える
      this.slot = { phase: 'connecting', at: now, seconds: 0, target: this.meter.owedSeconds, rate: fee.rate };
      return;
    }

    if (this.slot.phase === 'connecting') {
      if (this.engine.activeTag === 'dev') this.slot.phase = 'active';
      else if (now - this.slot.at > FEE_CONNECT_TIMEOUT_MS) this.#endSlot('failed');
      return;
    }

    if (hashing && this.engine.activeTag === 'dev' && !this.engine.donating) {
      this.meter.addDevTime(dt);
      this.slot.seconds += dt;
    }
    // 決めた秒数を掘り終えたら、すぐ利用者のぶんに戻す。つながらず長引いた場合も打ち切る
    if (this.meter.owedSeconds <= 0) this.#endSlot('done');
    else if (now - this.slot.at > FEE_CONNECT_TIMEOUT_MS + this.slot.target * 1000) this.#endSlot('cut-short');
  }

  /** 開発者の番を終える。つなぎ先は #syncPools が利用者に戻す */
  #endSlot(result) {
    if (!this.slot) return;
    if (result === 'failed') this.feeRetryAt = this.clock() + FEE_RETRY_MS;
    this.#closeSlot(result);
  }

  /** 手数料の記録に1行残す */
  #closeSlot(result) {
    if (!this.slot) return;
    const { at, seconds, rate } = this.slot;
    this.slot = null;
    const { pool, coin, address } = this.developer.feeDestination;
    if (seconds > 0 || result === 'failed') {
      this.#keep(() =>
        this.store.appendFeeLog({ at, seconds: Math.round(seconds * 10) / 10, rate, pool, coin, address, result }),
      );
    }
    this.save();
  }

  /** 設定が変わったあとに呼ぶ。採掘中なら、受け取り先の変更をすぐ反映する */
  onSettingsChanged(previous) {
    const changed = JSON.stringify(previous.payout) !== JSON.stringify(this.settings.payout);
    if (changed && this.active && this.mode !== 'measuring') {
      if (!isPayoutReady(this.settings.payout)) this.stop('payout-changed');
      else if (this.mode !== 'paused') this.#syncPools();
    }
    this.#emit();
  }

  // ---- 速さを測る ----

  #tickMeasure(now) {
    const decision = this.guard.evaluate(
      { ...this.readings, appFocused: true, idleSeconds: null, otherLoad: null },
      this.settings.safety,
      now,
      false,
      0,
    );
    if (decision.reason === REASONS.HOT || decision.reason === REASONS.BATTERY) {
      this.stop(`measure-${decision.reason}`);
      return;
    }
    const { status } = this.engine;
    const speed = status.responding ? status.hashrate10s : null;
    if (speed > 0) {
      this.measure.hashingSince ??= now;
      if (now - this.measure.hashingSince >= Math.min(MEASURE_WARMUP_MS, this.measureSeconds * 500))
        this.measure.samples.push(speed);
    }
    if (this.measure.hashingSince && now - this.measure.hashingSince >= this.measureSeconds * 1000) {
      const { samples } = this.measure;
      const hashrate = samples.reduce((sum, value) => sum + value, 0) / Math.max(1, samples.length);
      if (hashrate > 0) this.store.state.lastMeasure = { hashrate, threads: this.engine.threads, at: now };
      if (status.l3Bytes || status.cpuName) {
        this.store.state.engineInfo = { l3Bytes: status.l3Bytes, cpuName: status.cpuName };
      }
      this.stop('measured');
    } else if (now - this.measure.startedAt > MEASURE_TIMEOUT_MS) {
      this.stop('measure-timeout');
    }
  }

  // ---- 目安の計算 ----

  /** いま使っている作業レーンの数。掘っていないときは、始めたら使う数 */
  get threads() {
    return this.mode === 'mining' ? this.engine.threads : this.#threads();
  }

  watts() {
    const { watts, extraOnly } = this.settings.power;
    return estimateWatts({ threads: this.threads, isLaptop: this.isLaptop, extraOnly, override: watts });
  }

  /** ノートPCか。設定で選んでいればそれを、なければ「バッテリーで動いたことがあるか」で決める */
  get isLaptop() {
    const { device } = this.settings.power;
    if (device !== 'auto') return device === 'laptop';
    return Boolean(this.device.isLaptop || this.store.state.seenBattery);
  }

  /** いま使える、いちばん確かな速さ */
  #bestHashrate() {
    const { status } = this.engine;
    if (this.mode === 'mining' && (status.hashrate60s || status.hashrate10s)) {
      return { hashrate: status.hashrate60s || status.hashrate10s, source: 'live' };
    }
    const last = this.store.state.lastMeasure;
    if (!last) return { hashrate: null, source: null };
    const threads = this.#threads();
    // 測ったときと負荷の設定が違えば、本数の割合で見積もる
    const scaled = threads !== last.threads && last.threads > 0;
    return {
      hashrate: scaled ? (last.hashrate * threads) / last.threads : last.hashrate,
      source: scaled ? 'scaled' : 'measured',
      at: last.at,
    };
  }

  #estimateFor(hashrate, { devFeeRate }) {
    const market = this.market.snapshot();
    return estimatePerDay({
      hashrate,
      network: market.network,
      priceYen: market.priceYen,
      watts: this.watts().watts,
      yenPerKwh: this.settings.power.yenPerKwh,
      devFeeRate,
      poolFeeRate: poolFeeRate(this.settings.payout),
    });
  }

  // ---- 価格の通知 ----

  /** 価格を取り直したあとに呼ぶ */
  checkAlert() {
    const { alerts } = this.settings;
    const { state } = this.store;
    const market = this.market.snapshot();
    const estimate = this.#estimateFor(this.#bestHashrate().hashrate, { devFeeRate: this.fee().effectiveRate });
    const decision = evaluateAlert({
      now: this.clock(),
      settings: alerts,
      change24h: market.change24h,
      netYenPerDay: estimate.netYen,
      priceAt: market.priceAt,
      lastNotifiedAt: state.lastAlertAt,
      confirmed: this.alertConfirmed,
      mining: this.active,
    });
    this.alertConfirmed = Boolean(decision.pending || decision.notify);
    if (decision.notify) {
      const message = alertMessage({ change24h: market.change24h, netYenPerDay: estimate.netYen });
      state.lastAlertAt = this.clock();
      state.lastAlert = { at: this.clock(), ...message };
      this.alertConfirmed = false;
      this.save();
      this.notify(message);
      this.#emit();
    }
    return decision;
  }

  // ---- 画面に渡す情報 ----

  snapshot() {
    const now = this.clock();
    const { state } = this.store;
    const { status } = this.engine;
    const fee = this.fee();
    const best = this.#bestHashrate();
    const estimate = this.#estimateFor(best.hashrate, { devFeeRate: fee.effectiveRate });
    const market = this.market.snapshot();
    return {
      now,
      mode: this.mode,
      pause: this.pauseInfo,
      lastStop: this.lastStop,
      lastSession: this.lastSession ?? null,
      session: this.session && { ...this.session },
      measure: this.measure && {
        startedAt: this.measure.startedAt,
        progress: this.measure.hashingSince
          ? Math.min(1, (now - this.measure.hashingSince) / (this.measureSeconds * 1000))
          : 0,
      },
      reduced: this.half && this.mode === 'mining',
      finds: this.finds,
      hashrate: { value: best.hashrate, source: best.source, at: best.at ?? null, live: status.hashrate10s },
      connection: {
        running: this.engine.running,
        connected: status.connected,
        poolHost: status.poolHost,
        accepted: status.accepted,
        rejected: status.rejected,
        failures: status.failures,
        donating: this.engine.donating,
        tag: this.engine.activeTag,
      },
      threads: this.threads,
      logicalCores: this.device.logicalCores,
      isLaptop: this.isLaptop,
      watts: this.watts(),
      estimate,
      market,
      poolLabel: poolLabel(this.settings.payout),
      poolFeeRate: poolFeeRate(this.settings.payout),
      engineFeeRate: ENGINE_FEE_RATE,
      payoutReady: isPayoutReady(this.settings.payout),
      fee: {
        ...fee,
        rules: FEE_RULES,
        waiveFeeWhileLoss: this.developer.waiveFeeWhileLoss,
        destination: this.developer.feeDestination,
        userSeconds: this.meter.userSeconds,
        devSeconds: this.meter.devSeconds,
        actualRate: this.meter.actualRate(),
        secondsUntilDue: this.meter.secondsUntilDue(fee.effectiveRate),
        slot: this.slot && {
          phase: this.slot.phase,
          remaining: Math.max(0, Math.floor(this.meter.owedSeconds)),
        },
      },
      readings: this.readings,
      totals: { ...state.totals },
      firstMinedAt: state.firstMinedAt,
      interruptedAt: state.interruptedAt,
      lastAlert: state.lastAlert ?? null,
      sessions: state.sessions,
      daily: state.daily,
      engineInfo: state.engineInfo ?? null,
      saveFailed: this.saveFailed,
    };
  }

  // ---- 内部 ----

  #recordSession(session) {
    const { state } = this.store;
    state.sessions = [session, ...state.sessions].slice(0, 100);
  }

  /** 使い始めた日や合計などを、いますぐファイルに残す */
  save() {
    this.lastSaveAt = this.clock();
    this.store.state.meter = this.meter.toJSON();
    this.#keep(() => this.store.saveState());
  }

  /** ファイルに書く。失敗しても（空き容量がないなど）、止める処理のじゃまはしない。画面には出す */
  #keep(write) {
    try {
      write();
      this.saveFailed = false;
    } catch {
      this.saveFailed = true;
    }
  }

  #setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.#emit();
  }

  #emit() {
    for (const listener of this.listeners) listener();
  }
}

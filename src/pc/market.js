// 価格と採掘難易度を10分おきに、チャート用の価格の履歴を画面が必要としたときに取ってくる。
// 取れなかったら前の値を残し、「いつの値か」と「古いかも」をいっしょに返す。

import fs from 'node:fs';
import path from 'node:path';
import {
  HISTORY_RANGES,
  HISTORY_SOURCES,
  isPlausible,
  joinCandles,
  NETWORK_SOURCES,
  PRICE_SOURCES,
} from '../core/market-sources.js';

const REFRESH_MS = 10 * 60_000;
const RETRY_MS = 2 * 60_000;
const STALE_MS = 30 * 60_000;
const HISTORY_REFRESH_MS = { day: 10 * 60_000, week: 30 * 60_000, month: 30 * 60_000 };
const TIMEOUT_MS = 10_000;

export class Market {
  constructor({ dir, fetch, onUpdate = () => {}, clock = Date.now }) {
    this.file = path.join(dir, 'market.json');
    this.fetch = fetch;
    this.onUpdate = onUpdate;
    this.clock = clock;
    this.price = null;
    this.network = null;
    this.histories = {}; // 期間ごとの { candles, at, credit }
    this.historyFailedAt = {}; // 期間ごとの、最後に取れなかった日時。取れたら消す
    this.historyJobs = {}; // いま取りにいっているもの
    this.failed = { price: false, network: false };
    this.refreshing = null;
    this.timer = null;
    this.#load();
  }

  start() {
    this.refresh();
  }

  stop() {
    clearTimeout(this.timer);
  }

  refresh() {
    this.refreshing ??= this.#refresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  async #refresh() {
    clearTimeout(this.timer);
    const [price, network] = await Promise.all([
      this.#first('price', PRICE_SOURCES),
      this.#first('network', NETWORK_SOURCES),
    ]);
    if (price) this.price = price;
    if (network) this.network = network;
    this.failed = { price: !price, network: !network };
    if (price || network) this.#save();
    this.timer = setTimeout(() => this.refresh(), price && network ? REFRESH_MS : RETRY_MS);
    this.timer.unref?.();
    this.onUpdate();
  }

  /** 上から順に試して、最初にまともな値が取れたもの */
  async #first(kind, sources) {
    for (const source of sources) {
      const data = await this.#read(source.url, source.parse);
      if (data && isPlausible(kind, data))
        return { ...data, at: this.clock(), source: source.name, credit: source.credit ?? source.name };
    }
    return null;
  }

  /** 1か所から取って読み取る。だめなら null */
  async #read(url, parse) {
    try {
      const response = await this.fetch(url, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: 'application/json' },
      });
      return response.ok ? parse(await response.json()) : null;
    } catch {
      return null;
    }
  }

  /** チャート用の価格の履歴。前に取ったものが新しければ、それを返す */
  async history(range) {
    const wanted = HISTORY_RANGES[range];
    if (!wanted) throw new Error('unknown range');
    if (this.#isHistoryDue(range)) {
      this.historyJobs[range] ??= this.#refreshHistory(range, wanted).finally(() => {
        delete this.historyJobs[range];
      });
      await this.historyJobs[range];
    }
    const { candles = [], at = null, credit = null } = this.histories[range] ?? {};
    return { range, candles, at, credit, failed: range in this.historyFailedAt };
  }

  #isHistoryDue(range) {
    const now = this.clock();
    if (now - (this.histories[range]?.at ?? -Infinity) < HISTORY_REFRESH_MS[range]) return false;
    return now - (this.historyFailedAt[range] ?? -Infinity) >= RETRY_MS;
  }

  async #refreshHistory(range, wanted) {
    if (this.refreshing) await this.refreshing; // 換算に使う、いまの価格を待つ
    for (const source of HISTORY_SOURCES) {
      const all = await this.#read(source.url(wanted), (json) => source.parse(json, wanted, this.price?.priceYen));
      if (!all || !isPlausible('history', all)) continue;
      this.histories[range] = { candles: joinCandles(all, wanted.join), at: this.clock(), credit: source.credit };
      delete this.historyFailedAt[range];
      this.#save();
      return;
    }
    this.historyFailedAt[range] = this.clock();
  }

  snapshot() {
    const now = this.clock();
    const { price, network } = this;
    const stale = (at) => !at || now - at > STALE_MS;
    return {
      priceYen: price?.priceYen ?? null,
      change24h: price?.change24h ?? null,
      coins: price?.coins ?? {},
      priceAt: price?.at ?? null,
      priceSource: price?.source ?? null,
      priceCredit: price?.credit ?? null,
      priceStale: stale(price?.at),
      network: network && { difficulty: network.difficulty, reward: network.reward },
      networkAt: network?.at ?? null,
      networkSource: network?.source ?? null,
      networkStale: stale(network?.at),
      failed: { ...this.failed },
      refreshing: this.refreshing !== null,
    };
  }

  #load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (saved.price && isPlausible('price', saved.price)) this.price = saved.price;
      if (saved.network && isPlausible('network', saved.network)) this.network = saved.network;
      for (const range of Object.keys(HISTORY_RANGES)) {
        const one = saved.histories?.[range];
        if (Array.isArray(one?.candles) && isPlausible('history', one.candles)) this.histories[range] = one;
      }
    } catch {
      // まだ保存がない
    }
  }

  #save() {
    try {
      fs.writeFileSync(
        this.file,
        JSON.stringify({ price: this.price, network: this.network, histories: this.histories }),
      );
    } catch {
      // 保存できなくても、次の起動時に取り直すだけ
    }
  }
}

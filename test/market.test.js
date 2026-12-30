import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  HISTORY_RANGES,
  HISTORY_SOURCES,
  isPlausible,
  joinCandles,
  NETWORK_SOURCES,
  PRICE_SOURCES,
} from '../src/core/market-sources.js';
import { Market } from '../src/pc/market.js';

// 各サービスの応答と同じ形の見本
const COINGECKO = {
  monero: { jpy: 64123.4, jpy_24h_change: -1.23 },
  litecoin: { jpy: 11900 },
  dogecoin: { jpy: 15.8 },
  bitcoin: { jpy: 10900000 },
};
const COINPAPRIKA = { id: 'xmr-monero', quotes: { JPY: { price: 64200.5, percent_change_24h: 0.8 } } };
const SUPPORTXMR = { difficulty: 800556397170, height: 3570000, value: 600659620000 };
const MONEROOCEAN = { 18081: { difficulty: 800000000000, value: 600000000000 }, 18181: { difficulty: 1, value: 1 } };

const temporary = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezminer-market-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** URLの一部 → 応答。関数なら呼んで、その結果（または例外）を使う */
const fetchFrom = (table) => async (url) => {
  const [, answer] = Object.entries(table).find(([part]) => url.includes(part)) ?? [];
  if (answer === undefined) throw new Error('offline');
  return typeof answer === 'function' ? answer() : Response.json(answer);
};

test('4つの取得元の応答を読み取れる', () => {
  assert.deepEqual(PRICE_SOURCES[0].parse(COINGECKO), {
    priceYen: 64123.4,
    change24h: -1.23,
    coins: { XMR: 64123.4, LTC: 11900, DOGE: 15.8, BTC: 10900000 },
  });
  assert.deepEqual(PRICE_SOURCES[1].parse(COINPAPRIKA), { priceYen: 64200.5, change24h: 0.8, coins: { XMR: 64200.5 } });
  assert.deepEqual(NETWORK_SOURCES[0].parse(SUPPORTXMR), { difficulty: 800556397170, reward: 0.60065962 });
  assert.deepEqual(NETWORK_SOURCES[1].parse(MONEROOCEAN), { difficulty: 800000000000, reward: 0.6 });
});

test('形が違うデータは例外にし、桁違いの値は使わない', () => {
  for (const source of [...PRICE_SOURCES, ...NETWORK_SOURCES]) {
    for (const broken of [null, {}, { error: 'rate limited' }, { monero: { jpy: 'x' } }])
      assert.throws(() => source.parse(broken), undefined, source.name);
  }
  assert.equal(isPlausible('price', { priceYen: 3 }), false);
  assert.equal(isPlausible('network', { difficulty: 8e11, reward: 6e11 }), false);
});

test('1つ目が取れなければ2つ目を使い、どこから取ったかも分かる', async (t) => {
  const market = new Market({
    dir: temporary(t),
    fetch: fetchFrom({
      coingecko: () => new Response('', { status: 429 }),
      coinpaprika: COINPAPRIKA,
      supportxmr: '<html>',
      moneroocean: MONEROOCEAN,
    }),
  });
  await market.refresh();
  market.stop();
  const now = market.snapshot();
  assert.deepEqual(
    [now.priceYen, now.priceSource, now.networkSource, now.priceStale],
    [64200.5, 'CoinPaprika', 'MoneroOcean', false],
  );
});

test('全部取れないときは前の値を残し、30分で「古い」と印をつける', async (t) => {
  let now = Date.UTC(2026, 11, 30);
  let table = { coingecko: COINGECKO, supportxmr: SUPPORTXMR };
  const market = new Market({ dir: temporary(t), fetch: (url) => fetchFrom(table)(url), clock: () => now });
  await market.refresh();
  table = {};
  now += 31 * 60_000;
  await market.refresh();
  market.stop();
  const later = market.snapshot();
  assert.equal(later.priceYen, 64123.4);
  assert.deepEqual(later.failed, { price: true, network: true });
  assert.deepEqual([later.priceStale, later.networkStale], [true, true]);
});

test('保存した値は次に開いたときも使える。壊れていたら捨てる', async (t) => {
  const dir = temporary(t);
  const first = new Market({ dir, fetch: fetchFrom({ coingecko: COINGECKO, supportxmr: SUPPORTXMR }) });
  await first.refresh();
  first.stop();
  assert.equal(new Market({ dir, fetch: fetchFrom({}) }).snapshot().priceYen, 64123.4);
  fs.writeFileSync(path.join(dir, 'market.json'), '{"price":{"priceYen":1}}');
  assert.equal(new Market({ dir, fetch: fetchFrom({}) }).snapshot().priceYen, null);
});

// ---- チャート用の履歴 ----

const HOUR = 3600_000;
const START = Date.UTC(2026, 11, 23);
/** CoinGeckoの形: [閉じた日時(ms), 始値, 高値, 安値, 終値] */
const GECKO_OHLC = Array.from({ length: 42 }, (_, i) => [
  START + (i + 1) * 4 * HOUR,
  64000 + i,
  65000 + i,
  63000 + i,
  64500 + i,
]);
/** Krakenの形: [始まった日時(秒), 始値, 高値, 安値, 終値, ...]。値段は文字で、ドル建て */
const KRAKEN_OHLC = {
  error: [],
  result: {
    XXMRZUSD: Array.from({ length: 720 }, (_, i) => [
      START / 1000 + i * 4 * 3600,
      '390.0',
      '410.0',
      '380.0',
      '400.0',
      '395.1',
      '12.3',
      9,
    ]),
    last: 1,
  },
};

test('履歴: 2つの取得元の形を、同じ円建てのローソク足にそろえる', () => {
  const gecko = HISTORY_SOURCES[0].parse(GECKO_OHLC);
  assert.deepEqual(gecko[0], { at: START + 4 * HOUR, open: 64000, high: 65000, low: 63000, close: 64500 });
  const kraken = HISTORY_SOURCES[1].parse(KRAKEN_OHLC, HISTORY_RANGES.week, 64000);
  assert.equal(kraken.length, 42, '必要な日数ぶんだけ使う');
  assert.deepEqual(kraken.at(-1), { at: START + 720 * 4 * HOUR, open: 62400, high: 65600, low: 60800, close: 64000 });
  assert.equal(isPlausible('history', gecko), true);
});

test('履歴: 形が違うもの、つじつまの合わないものは使わない', () => {
  for (const source of HISTORY_SOURCES) {
    for (const broken of [null, {}, { status: { error_code: 429 } }, { error: ['EGeneral'] }]) {
      assert.throws(() => source.parse(broken, HISTORY_RANGES.week, 64000), undefined, source.name);
    }
  }
  assert.throws(() => HISTORY_SOURCES[0].parse([[START, 100, 90, 80, 95]]), /unexpected/, '高値が始値より安い');
  assert.throws(
    () => HISTORY_SOURCES[1].parse(KRAKEN_OHLC, HISTORY_RANGES.week, null),
    /unexpected/,
    '円の価格が分からないと換算できない',
  );
  const candles = HISTORY_SOURCES[0].parse(GECKO_OHLC);
  assert.equal(isPlausible('history', candles.slice(0, 1)), false);
  assert.equal(isPlausible('history', candles.toReversed()), false);
});

test('履歴: ローソク足をまとめても、始値・高値・安値・終値が正しい', () => {
  const candles = HISTORY_SOURCES[0].parse(GECKO_OHLC.slice(0, 7));
  const joined = joinCandles(candles, 3);
  assert.equal(joined.length, 3);
  assert.deepEqual(joined.at(-1), { at: candles[6].at, open: 64004, high: 65006, low: 63004, close: 64506 });
  assert.deepEqual(joined[0], candles[0], '余りは古いほうに出る');
});

test('履歴: 1つ目がだめなら2つ目を使い、しばらくは取り直さない', async (t) => {
  let now = START + 8 * 24 * HOUR;
  const urls = [];
  const table = {
    'simple/price': COINGECKO,
    supportxmr: SUPPORTXMR,
    '/ohlc?': () => new Response('', { status: 429 }),
    'public/OHLC': KRAKEN_OHLC,
  };
  const market = new Market({
    dir: temporary(t),
    clock: () => now,
    fetch: (url) => (urls.push(url), fetchFrom(table)(url)),
  });
  await market.refresh();
  market.stop();
  const [first, same] = await Promise.all([market.history('week'), market.history('week')]);
  assert.deepEqual([first.candles.length, first.failed], [42, false]);
  assert.match(first.credit, /Kraken/);
  assert.equal(same.candles, first.candles);
  assert.equal(urls.filter((url) => url.includes('OHLC')).length, 1, '同時に頼まれても1回だけ取る');
  now += 5 * 60_000;
  await market.history('week');
  assert.equal(urls.filter((url) => url.includes('OHLC')).length, 1);
  await assert.rejects(market.history('year'), /unknown range/);
});

test('履歴: 取れないときは前のものを残し、取れていないことが分かる。連続では試さない', async (t) => {
  let now = START + 8 * 24 * HOUR;
  let table = { 'simple/price': COINGECKO, supportxmr: SUPPORTXMR, '/ohlc?': GECKO_OHLC };
  let tries = 0;
  const dir = temporary(t);
  const market = new Market({
    dir,
    clock: () => now,
    fetch: (url) => ((tries += url.includes('ohlc') ? 1 : 0), fetchFrom(table)(url)),
  });
  assert.equal((await market.history('week')).failed, false);
  table = {};
  now += HOUR;
  const later = await market.history('week');
  assert.deepEqual([later.candles.length, later.failed, later.at], [42, true, now - HOUR]);
  await market.history('week');
  assert.equal(tries, 2, 'すぐにはもう一度試さない');
  assert.equal(
    new Market({ dir, fetch: fetchFrom({}) }).histories.week.candles.length,
    42,
    '次に開いたときも残っている',
  );
  const empty = await new Market({ dir: temporary(t), fetch: fetchFrom({}) }).history('day');
  assert.deepEqual([empty.candles, empty.failed], [[], true]);
});

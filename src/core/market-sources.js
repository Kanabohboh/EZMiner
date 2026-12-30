// 価格と採掘難易度の取得元。すべて登録もAPIキーもいらない公開データ。
// 上から順に試して、最初に取れたものを使う。形が違うデータは例外にして次へ進む。

/** 円建ての価格と、24時間の変化率 */
export const PRICE_SOURCES = [
  {
    name: 'CoinGecko',
    credit: 'Powered by CoinGecko',
    url: 'https://api.coingecko.com/api/v3/simple/price?ids=monero,litecoin,dogecoin,bitcoin&vs_currencies=jpy&include_24hr_change=true',
    parse(json) {
      return {
        priceYen: need(json?.monero?.jpy),
        change24h: optional(json.monero.jpy_24h_change),
        coins: {
          XMR: need(json.monero.jpy),
          LTC: optional(json.litecoin?.jpy),
          DOGE: optional(json.dogecoin?.jpy),
          BTC: optional(json.bitcoin?.jpy),
        },
      };
    },
  },
  {
    name: 'CoinPaprika',
    credit: 'CoinPaprika',
    url: 'https://api.coinpaprika.com/v1/tickers/xmr-monero?quotes=JPY',
    parse(json) {
      const quote = json?.quotes?.JPY;
      return {
        priceYen: need(quote?.price),
        change24h: optional(quote.percent_change_24h),
        coins: { XMR: need(quote.price) },
      };
    },
  },
];

/** Moneroの採掘難易度と、1ブロックの報酬 */
export const NETWORK_SOURCES = [
  {
    name: 'SupportXMR',
    url: 'https://supportxmr.com/api/network/stats',
    parse(json) {
      return { difficulty: need(json?.difficulty), reward: need(json.value) / 1e12 };
    },
  },
  {
    name: 'MoneroOcean',
    url: 'https://api.moneroocean.stream/network/stats',
    parse(json) {
      // 18081 がMonero。いくつかの通貨の情報が番号つきで並んでいる
      const monero = json?.['18081'] ?? json;
      return {
        difficulty: need(monero?.difficulty ?? json?.difficulty),
        reward: need(monero?.value ?? json?.value) / 1e12,
      };
    },
  },
];

/** チャートの期間。days は取り寄せる日数、every は1本のローソク足が表す時間（分） */
export const HISTORY_RANGES = Object.freeze({
  day: { days: 1, every: 30, join: 1 },
  week: { days: 7, every: 240, join: 1 },
  month: { days: 30, every: 240, join: 3 }, // 多すぎて見づらいので、4時間足を3本ずつまとめる
});

/** チャート用の、円建てのローソク足。url と parse には HISTORY_RANGES の1つを渡す */
export const HISTORY_SOURCES = [
  {
    name: 'CoinGecko',
    credit: 'Powered by CoinGecko',
    url: ({ days }) => `https://api.coingecko.com/api/v3/coins/monero/ohlc?vs_currency=jpy&days=${days}`,
    parse(json) {
      if (!Array.isArray(json)) throw new Error('unexpected data');
      return json.map(([at, open, high, low, close]) => candle(at, open, high, low, close));
    },
  },
  {
    name: 'Kraken',
    credit: 'Kraken（ドル建てを、いまの円の価格に合わせて換算）',
    url: ({ every }) => `https://api.kraken.com/0/public/OHLC?pair=XMRUSD&interval=${every}`,
    parse(json, { days, every }, priceYen) {
      const rows = Object.entries(json?.result ?? {}).find(([name]) => name !== 'last')?.[1];
      if (!Array.isArray(rows) || rows.length === 0) throw new Error('unexpected data');
      const yenPerDollar = need(priceYen) / need(rows.at(-1)[4]);
      const wanted = (days * 24 * 60) / every;
      return rows
        .slice(-wanted)
        .map(([start, ...prices]) =>
          candle((start + every * 60) * 1000, ...prices.slice(0, 4).map((price) => need(price) * yenPerDollar)),
        );
    },
  },
];

/** at は、そのローソク足が閉じた（閉じる予定の）日時 */
function candle(at, open, high, low, close) {
  const values = { at: need(at), open: need(open), high: need(high), low: need(low), close: need(close) };
  if (values.high < Math.max(values.open, values.close) || values.low > Math.min(values.open, values.close)) {
    throw new Error('unexpected data');
  }
  return values;
}

/** となり合うローソク足を size 本ずつまとめる。新しいほうがそろうように、うしろから数える */
export function joinCandles(candles, size) {
  if (size <= 1) return candles;
  const joined = [];
  for (let end = candles.length; end > 0; end -= size) {
    const group = candles.slice(Math.max(0, end - size), end);
    joined.unshift({
      at: group.at(-1).at,
      open: group[0].open,
      high: Math.max(...group.map(({ high }) => high)),
      low: Math.min(...group.map(({ low }) => low)),
      close: group.at(-1).close,
    });
  }
  return joined;
}

/** 値がおかしいとき（桁違いなど）に、そのまま計算へ流さないための範囲 */
export function isPlausible(kind, data) {
  if (kind === 'price') return data.priceYen > 100 && data.priceYen < 100_000_000;
  if (kind === 'history') {
    return (
      data.length >= 2 &&
      data.every((one, i) => one.low > 100 && one.high < 100_000_000 && (i === 0 || one.at > data[i - 1].at))
    );
  }
  return data.difficulty > 1e9 && data.difficulty < 1e14 && data.reward > 0.1 && data.reward < 100;
}

function need(value) {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isFinite(number) || number <= 0) {
    throw new Error('unexpected data');
  }
  return number;
}

function optional(value) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

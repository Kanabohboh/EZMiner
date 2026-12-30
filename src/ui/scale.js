// グラフの範囲や目盛りの計算。画面がなくても試せるように、描くところ(charts.js)と分けてある。

const DAY_MS = 24 * 60 * 60 * 1000;

/** 1, 2, 2.5, 5 のどれか × 10の何乗、という読みやすい刻み */
export function niceStep(rough) {
  const power = 10 ** Math.floor(Math.log10(rough));
  const base = rough / power;
  return [1, 2, 2.5, 5, 10].find((nice) => base <= nice + 1e-9) * power;
}

/** min から max までの、きりのいい目盛り（だいたい count 個） */
export function ticks(min, max, count = 5) {
  const step = niceStep((max - min) / count);
  const result = [];
  for (let n = Math.ceil(min / step - 1e-9); n * step <= max + step * 1e-9; n += 1)
    result.push(Number((n * step).toPrecision(12)));
  return result;
}

/**
 * 価格チャートの上下の範囲。
 * 損益ラインが近ければ範囲に入れる。遠いときまで入れるとローソク足がつぶれるので、
 * line に 'above'（上の外）か 'below'（下の外）を返して、端に印を出してもらう。
 */
export function priceRange(candles, { price = null, breakEven = null } = {}) {
  const values = candles.flatMap(({ high, low }) => [high, low]);
  if (price > 0) values.push(price);
  let min = Math.min(...values);
  let max = Math.max(...values);
  const span = Math.max(max - min, max * 0.01);
  let line = null;
  if (breakEven > 0) {
    line = breakEven > max + span ? 'above' : breakEven < min - span ? 'below' : 'inside';
    if (line === 'inside') {
      min = Math.min(min, breakEven);
      max = Math.max(max, breakEven);
    }
  }
  const padding = Math.max(max - min, span) * 0.08;
  return { min: min - padding, max: max + padding, line };
}

/**
 * 「損益の板」の行。価格がいくらになったら、損益がいくらになるか。上ほど高い価格。
 * coin      その期間に掘れそうな枚数（手数料を引いたあと）
 * powerYen  その期間の電気代
 * kind      'now' いまの価格 / 'line' 損益ライン / 'step' きりのいい価格
 */
export function ladderRows({ price, breakEven, coin, powerYen, count = 8 }) {
  const net = (at) => coin * at - powerYen;
  const special = [
    { kind: 'now', price, net: net(price) },
    { kind: 'line', price: breakEven, net: 0 },
  ];
  const margin = price * 0.06; // 2つがほとんど同じ価格でも、上下の様子が見えるように
  const low = Math.min(price, breakEven) - margin;
  const high = Math.max(price, breakEven) + margin;
  const build = (step) => {
    const rows = [...special];
    const near = step * 0.45; // いまの価格や損益ラインとほとんど同じ行は、読みにくいので出さない
    const last = Math.ceil(Math.max(high, high - margin + near) / step);
    for (let n = Math.max(1, Math.floor(low / step)); n <= last; n += 1) {
      const at = Number((n * step).toPrecision(12));
      if (special.every((row) => Math.abs(row.price - at) >= near))
        rows.push({ kind: 'step', price: at, net: net(at) });
    }
    return rows;
  };
  // 刻みをいくつか試して、行数がいちばん count に近いものを使う
  const rough = (high - low) / count;
  const candidates = [0.4, 0.7, 1, 1.5, 2.2].map((times) => build(niceStep(rough * times)));
  const best = candidates.reduce((a, b) => (Math.abs(b.length - count) < Math.abs(a.length - count) ? b : a));
  return best.sort((a, b) => b.price - a.price || (a.kind === 'line' ? -1 : 1));
}

/** 横軸の目盛り。range が 'day' なら時刻、それ以外は日付が変わったところ。せまいときは間引く */
export function timeTicks(candles, range, slotWidth, gap = 58) {
  const result = [];
  let previousDay = null;
  candles.forEach(({ at }, index) => {
    const d = new Date(at);
    const day = `${d.getMonth() + 1}/${d.getDate()}`;
    const label =
      range === 'day'
        ? d.getMinutes() === 0 && d.getHours() % 4 === 0
          ? `${d.getHours()}:00`
          : null
        : day !== previousDay && previousDay !== null
          ? day
          : null;
    previousDay = day;
    if (label && (result.length === 0 || (index - result.at(-1).index) * slotWidth >= gap))
      result.push({ index, label });
  });
  return result;
}

/** 今日までの count 日ぶんを、掘らなかった日も空のまま並べる（日付の間隔をごまかさないため） */
export function calendarDays(daily, now, count, toDate) {
  const known = new Map(daily.map((day) => [day.date, day]));
  const noon = new Date(now).setHours(12, 0, 0, 0); // 夏時間のある国でも、1日ずつ正しく戻れるように
  return Array.from({ length: count }, (_, i) => {
    const date = toDate(noon - (count - 1 - i) * DAY_MS);
    const day = known.get(date);
    return { date, ...(day ? { ...day, net: day.revenueYen - day.powerYen } : { net: null }) };
  });
}

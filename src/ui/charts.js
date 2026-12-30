// グラフ。SVGで描く。外部のライブラリは使わない。
//   CandleChart  価格のローソク足と、損益ライン
//   DayBars      毎日の損益
//   Trace        速さと温度の、直近の動き
//
// どれもマウスか左右の矢印キーで読み取れる。同じ数字は、画面の文字か表でも必ず見られるようにする。

import { draw, h } from './dom.js';
import { number, yen } from './format.js';
import { priceRange, ticks, timeTicks } from './scale.js';

/** 共通の土台: 大きさに合わせて描き直し、指している場所（横方向の番号）を管理する */
class Chart {
  constructor(className) {
    this.svg = draw('svg', { class: 'chart-svg', 'aria-hidden': 'true' });
    this.el = h('div', { class: `chart ${className}`, tabindex: '0', role: 'img' }, this.svg);
    this.pointed = null;
    this.width = 0;
    this.height = 0;
    new ResizeObserver(([{ contentRect }]) => {
      this.width = Math.round(contentRect.width);
      this.height = Math.round(contentRect.height);
      this.paint();
    }).observe(this.el);
    this.el.addEventListener('pointermove', (event) =>
      this.#point(this.indexAt(event.clientX - this.el.getBoundingClientRect().left)),
    );
    this.el.addEventListener('pointerleave', () => this.#point(null));
    this.el.addEventListener('blur', () => this.#point(null));
    this.el.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (event.key === 'Escape') this.#point(null);
      if (!step || this.length === 0) return;
      event.preventDefault();
      this.#point(Math.min(this.length - 1, Math.max(0, (this.pointed ?? this.length - (step > 0 ? 1 : 0)) + step)));
    });
  }

  #point(index) {
    if (index === this.pointed) return;
    this.pointed = index;
    this.paint();
    this.onPoint?.(index);
  }

  paint() {
    if (this.width < 40 || this.height < 20 || this.length === 0) {
      this.svg.replaceChildren();
      return;
    }
    this.svg.setAttribute('viewBox', `0 0 ${this.width} ${this.height}`);
    this.svg.replaceChildren(...this.parts());
  }
}

const crisp = (value) => Math.round(value) + 0.5; // 1pxの線がにじまないように
const line = (className, x1, y1, x2, y2) => draw('path', { class: className, d: `M${x1} ${y1}L${x2} ${y2}` });
const text = (className, x, y, words, anchor = 'start') =>
  draw('text', { class: className, x, y, 'text-anchor': anchor }, words);

// ---- 価格 ----

const AXIS_WIDTH = 72;
const AXIS_HEIGHT = 22;

export class CandleChart extends Chart {
  constructor() {
    super('candles');
    this.data = { candles: [], range: 'week', price: null, breakEven: null };
  }

  get length() {
    return this.data.candles.length;
  }

  update(data) {
    const signature = JSON.stringify([
      data.range,
      data.candles.length,
      data.candles.at(-1),
      data.price,
      Math.round(data.breakEven ?? 0),
    ]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.data = data;
    if (this.pointed !== null && this.pointed >= this.length) this.pointed = null;
    this.paint();
  }

  get slot() {
    return (this.width - AXIS_WIDTH) / this.length;
  }

  indexAt(x) {
    const index = Math.floor(x / this.slot);
    return index >= 0 && index < this.length ? index : null;
  }

  parts() {
    const { candles, range, price, breakEven } = this.data;
    const right = this.width - AXIS_WIDTH;
    const bottom = this.height - AXIS_HEIGHT;
    const scale = priceRange(candles, { price, breakEven });
    const y = (value) => ((scale.max - value) / (scale.max - scale.min)) * bottom;
    const center = (index) => (index + 0.5) * this.slot;
    const parts = [];

    // 目盛り
    for (const value of ticks(scale.min, scale.max, Math.max(3, Math.round(bottom / 56)))) {
      parts.push(
        line('chart-grid', 0, crisp(y(value)), right, crisp(y(value))),
        text('chart-label', right + 8, y(value) + 4, number(value)),
      );
    }
    for (const { index, label } of timeTicks(candles, range, this.slot)) {
      parts.push(
        line('chart-grid', crisp(index * this.slot), 0, crisp(index * this.slot), bottom),
        text('chart-label', index * this.slot + 4, this.height - 6, label),
      );
    }

    // 損益ラインより上（黒字の見込みになるところ）
    if (scale.line) {
      const top = scale.line === 'inside' ? y(breakEven) : scale.line === 'below' ? bottom : 0;
      if (top > 0) parts.push(draw('rect', { class: 'chart-zone', x: 0, y: 0, width: right, height: top }));
    }

    // ローソク足。上がったら白抜き、下がったら塗りつぶし（色が見分けにくくても分かるように）
    const body = Math.min(11, Math.max(1.6, this.slot * 0.64));
    candles.forEach((one, index) => {
      const x = center(index);
      const up = one.close >= one.open;
      const top = y(Math.max(one.open, one.close));
      const tall = Math.max(1.2, y(Math.min(one.open, one.close)) - top);
      parts.push(
        draw(
          'g',
          { class: `candle ${up ? 'is-up' : 'is-down'}${index === this.pointed ? ' is-pointed' : ''}` },
          line('candle-wick', x, y(one.high), x, y(one.low)),
          draw('rect', { class: 'candle-body', x: x - body / 2, y: top, width: body, height: tall }),
        ),
      );
    });

    if (scale.line) parts.push(...this.#breakEven(scale.line, y, right, bottom));
    if (price > 0) {
      const at = y(price);
      parts.push(
        line('chart-now', 0, crisp(at), right, crisp(at)),
        ...tag('chart-now-tag', right, at, bottom, number(price)),
      );
    }

    if (this.pointed !== null) {
      const x = crisp(center(this.pointed));
      parts.push(line('chart-cross', x, 0, x, bottom));
    }
    return parts;
  }

  /** 損益ライン。画面の外なら、上か下の端に「どっちに、どれくらい離れているか」を出す */
  #breakEven(where, y, right, bottom) {
    const { price, breakEven } = this.data;
    const at = where === 'above' ? 1.5 : where === 'below' ? bottom - 1.5 : y(breakEven);
    const words =
      where === 'above'
        ? `▲ 損益ラインは、もっと上${price > 0 ? `（いまの${(breakEven / price).toFixed(1)}倍の価格）` : ''}`
        : where === 'below'
          ? '▼ 損益ラインは、もっと下。いまは黒字の見込み'
          : '損益ライン。これより上なら黒字の見込み';
    const below = where === 'above' || (where === 'inside' && at < 26);
    return [
      line('chart-line', 0, at, right, at),
      text('chart-line-label', 8, below ? at + 18 : at - 8, words),
      ...tag('chart-line-tag', right, at, bottom, number(breakEven)),
    ];
  }
}

/** 右の軸に貼る、数字の札 */
function tag(className, x, at, bottom, words) {
  const middle = Math.min(bottom - 10, Math.max(10, at));
  return [
    draw('rect', { class: className, x, y: middle - 10, width: AXIS_WIDTH, height: 20 }),
    text(`${className}-text`, x + 8, middle + 4.5, words),
  ];
}

// ---- 毎日の損益 ----

export class DayBars extends Chart {
  constructor() {
    super('day-bars');
    this.days = [];
  }

  get length() {
    return this.days.length;
  }

  update(days) {
    const signature = JSON.stringify(days);
    if (signature === this.signature) return;
    this.signature = signature;
    this.days = days;
    this.paint();
  }

  get slot() {
    return (this.width - AXIS_WIDTH) / this.length;
  }

  indexAt(x) {
    const index = Math.floor(x / this.slot);
    return index >= 0 && index < this.length ? index : null;
  }

  parts() {
    const right = this.width - AXIS_WIDTH;
    const bottom = this.height - AXIS_HEIGHT;
    const nets = this.days.map(({ net }) => net ?? 0);
    let max = Math.max(0, ...nets);
    let min = Math.min(0, ...nets);
    if (max === min) max = 1;
    const padding = (max - min) * 0.1;
    if (max > 0) max += padding;
    if (min < 0) min -= padding;
    const y = (value) => ((max - value) / (max - min)) * bottom;
    const parts = [];

    for (const value of ticks(min, max, Math.max(2, Math.round(bottom / 48)))) {
      parts.push(
        line(value === 0 ? 'chart-zero' : 'chart-grid', 0, crisp(y(value)), right, crisp(y(value))),
        text('chart-label', right + 8, y(value) + 4, yen(value, { sign: true })),
      );
    }
    if (this.pointed !== null)
      parts.push(
        draw('rect', { class: 'chart-slot', x: this.pointed * this.slot, y: 0, width: this.slot, height: bottom }),
      );

    const width = Math.min(24, Math.max(3, this.slot - 3));
    const labelEvery = Math.ceil(46 / this.slot);
    this.days.forEach(({ date, net }, index) => {
      const x = (index + 0.5) * this.slot;
      if ((this.length - 1 - index) % labelEvery === 0)
        parts.push(text('chart-label', x, this.height - 6, date.slice(5).split('-').map(Number).join('/'), 'middle'));
      if (net === null) return;
      const zero = y(0);
      const tip = net === 0 ? zero - 1 : y(net);
      parts.push(
        draw('path', { class: `day-bar ${net < 0 ? 'is-minus' : 'is-plus'}`, d: bar(x - width / 2, width, zero, tip) }),
      );
    });
    return parts;
  }
}

/** 0の線から伸びる棒。先だけ角を丸くする */
function bar(x, width, zero, tip) {
  const radius = Math.min(3, width / 2, Math.abs(tip - zero));
  const back = tip < zero ? radius : -radius;
  return `M${x} ${zero}V${tip + back}Q${x} ${tip} ${x + radius} ${tip}H${x + width - radius}Q${x + width} ${tip} ${x + width} ${tip + back}V${zero}Z`;
}

// ---- 直近の動き（速さ・温度） ----

export class Trace extends Chart {
  /** kind は色分けのための名前。floor は縦軸のいちばん下 */
  constructor(kind, { floor = 0 } = {}) {
    super(`trace is-${kind}`);
    this.floor = floor;
    this.points = [];
  }

  get length() {
    return this.points.length;
  }

  /** points は { at, value } の並び。value が null のところは線を切る。limit は目安の線 */
  update(points, { now, windowMs, limit = null }) {
    Object.assign(this, { points, now, windowMs, limit });
    if (this.pointed !== null && this.pointed >= points.length) this.pointed = null;
    this.paint();
  }

  #x(at) {
    return (1 - (this.now - at) / this.windowMs) * (this.width - 4);
  }

  indexAt(x) {
    if (this.length === 0) return null;
    let best = 0;
    this.points.forEach(({ at }, index) => {
      if (Math.abs(this.#x(at) - x) < Math.abs(this.#x(this.points[best].at) - x)) best = index;
    });
    return best;
  }

  parts() {
    const bottom = this.height - 1;
    const values = this.points.map(({ value }) => value).filter((value) => value !== null);
    const max = Math.max(...values, this.limit ?? 0, this.floor + 1) * 1.08;
    const min = Math.min(this.floor, ...values);
    const y = (value) => ((max - value) / (max - min)) * (bottom - 4) + 4;
    const parts = [line('chart-zero', 0, crisp(bottom - 1), this.width, crisp(bottom - 1))];

    const runs = [];
    for (const { at, value } of this.points) {
      if (value === null) runs.push([]);
      else (runs.at(-1) ?? runs[runs.push([]) - 1]).push([this.#x(at), y(value)]);
    }
    for (const run of runs.filter(({ length }) => length > 0)) {
      const path = run.map(([x, at], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${at.toFixed(1)}`).join('');
      parts.push(
        draw('path', {
          class: 'trace-area',
          d: `${path}L${run.at(-1)[0].toFixed(1)} ${bottom}L${run[0][0].toFixed(1)} ${bottom}Z`,
        }),
        draw('path', { class: 'trace-line', d: path }),
      );
    }
    if (this.limit !== null) parts.push(line('trace-limit', 0, crisp(y(this.limit)), this.width, crisp(y(this.limit))));

    const shown = this.points[this.pointed ?? this.length - 1];
    if (shown.value !== null)
      parts.push(draw('circle', { class: 'trace-dot', cx: this.#x(shown.at), cy: y(shown.value), r: 4 }));
    return parts;
  }
}

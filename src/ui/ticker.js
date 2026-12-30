// 上の帯の下に並ぶ、計算のもとになっている数字。どのページでも見える。

import { flash, h, setText, show, toggle } from './dom.js';
import { dateTime, number, yen } from './format.js';

export function createTicker(root) {
  const cells = {};
  const cell = (name, label, { explain = null, className = '' } = {}) => {
    const value = h('strong', {});
    const note = h('span', { class: 'ticker-extra' });
    cells[name] = {
      value,
      note,
      el: h(
        'span',
        { class: `ticker-cell ${className}`, title: explain },
        h('span', { class: 'ticker-label' }, label),
        value,
        note,
      ),
    };
    return cells[name].el;
  };

  root.append(
    cell('price', 'XMR/JPY', { explain: '掘っている通貨モネロ(XMR)の、円での価格と24時間の変化' }),
    cell('line', '損益ライン', { explain: '1 XMRがこの価格を超えたら、利益が電気代を上回る見込み' }),
    cell('tariff', '電気の単価', { explain: '設定で変えられます' }),
    cell('difficulty', '採掘難易度（当たりの出にくさ）', { className: 'is-extra' }),
    cell('at', '更新', { className: 'is-last' }),
  );

  return function render(state) {
    const { market, estimate, settings, now } = state;
    const { price, line, tariff, difficulty, at } = cells;

    setText(price.value, market.priceYen ? yen(market.priceYen) : 'まだ取れていません');
    if (market.priceYen) flash(price.el, market.priceYen);
    const change = market.change24h;
    const known = market.priceYen && Number.isFinite(change);
    setText(
      price.note,
      known ? `${change >= 0 ? '▲' : '▼'} ${change >= 0 ? '+' : '\u2212'}${Math.abs(change).toFixed(1)}%` : '',
    );
    toggle(price.note, 'is-plus', known && change >= 0);
    toggle(price.note, 'is-minus', known && change < 0);

    show(line.el, estimate.ready);
    if (estimate.ready) setText(line.value, yen(estimate.breakEvenPriceYen));
    setText(tariff.value, `${number(settings.power.yenPerKwh, 2)}円/kWh`);
    setText(difficulty.value, market.network ? `${number(market.network.difficulty / 1e9, 1)}G` : '---');

    const stale = market.priceStale || market.networkStale;
    toggle(at.el, 'is-stale', stale);
    setText(at.value, market.priceAt ? dateTime(market.priceAt, now) : '---');
    setText(at.note, stale ? '古い可能性' : '');
  };
}

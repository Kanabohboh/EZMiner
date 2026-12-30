// 価格チャートと「損益の板」。どちらも「いくらになったら黒字か」を見るためのもの。

import { CandleChart } from './charts.js';
import { h, panel, segments, setText, show, toggle } from './dom.js';
import { dateTime, number, yen } from './format.js';
import { ladderRows } from './scale.js';

const RANGES = { day: '1日', week: '1週間', month: '1ヶ月' };
const ASK_EVERY_MS = 60_000; // 古くなっていないか、main側に1分ごとに聞く（通信するかどうかはmain側が決める）

export function createPriceChart(ui) {
  const chart = new CandleChart();
  const picker = segments('チャートの期間', Object.entries(RANGES), (range) =>
    ui.save({ display: { chart: range } }, null),
  );
  const tableButton = h(
    'button',
    { type: 'button', class: 'text-button', 'aria-pressed': 'false', onClick: () => switchTable() },
    '表で見る',
  );
  const readout = h('p', { class: 'chart-readout', role: 'status' });
  const empty = h('p', { class: 'chart-empty' });
  const old = h('p', { class: 'note chart-note' });
  const hint = h('p', { class: 'note chart-note' });
  const credit = h('span', { class: 'chart-credit' });
  const rows = h('tbody', {});
  const table = h(
    'div',
    { class: 'chart-table', hidden: true, tabindex: '0' },
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          ['日時', '始値', '高値', '安値', '終値'].map((name) => h('th', { scope: 'col' }, name)),
        ),
      ),
      rows,
    ),
  );

  let history = { range: null, candles: [], at: null, credit: null, failed: false };
  let askedAt = 0;
  let asking = null;
  let asTable = false;

  const el = panel(
    'XMR / JPY',
    {
      className: 'price-panel',
      'data-tour': 'chart',
      note: h('span', { class: 'panel-note' }, 'モネロの価格'),
      tools: h('div', { class: 'panel-tools' }, tableButton, picker.el),
    },
    h('div', { class: 'chart-head' }, readout, credit),
    chart.el,
    table,
    empty,
    old,
    hint,
  );
  chart.onPoint = () => renderReadout();

  function ask(range) {
    if (asking === range) return;
    asking = range;
    ui.ez
      .priceHistory(range)
      .then((result) => {
        if (ui.state.settings.display.chart === result.range) history = result;
      })
      .catch(() => {
        if (history.range !== range) history = { range, candles: [], failed: true };
      })
      .finally(() => {
        if (asking === range) asking = null;
        render(ui.state);
      });
  }

  function switchTable() {
    asTable = !asTable;
    tableButton.setAttribute('aria-pressed', String(asTable));
    setText(tableButton, asTable ? 'グラフで見る' : '表で見る');
    render(ui.state);
  }

  function renderReadout() {
    const { candles, range } = history;
    if (candles.length === 0) return setText(readout, '');
    const one = candles[chart.pointed];
    if (one) {
      return setText(
        readout,
        `${dateTime(one.at)}　始 ${number(one.open)}　高 ${number(one.high)}　安 ${number(one.low)}　終 ${number(one.close)}`,
      );
    }
    const high = Math.max(...candles.map((candle) => candle.high));
    const low = Math.min(...candles.map((candle) => candle.low));
    return setText(readout, `${RANGES[range]}の高値 ${yen(high)}、安値 ${yen(low)}`);
  }

  function render(state) {
    const { settings, market, estimate, now } = state;
    const range = settings.display.chart;
    picker.set(range);
    if (history.range !== range || now - askedAt > ASK_EVERY_MS) {
      askedAt = now;
      ask(range);
    }

    const { candles } = history;
    const waiting = history.range !== range;
    toggle(chart.el, 'is-waiting', waiting); // 読み込むあいだは、前のグラフを薄く残す
    show(chart.el, candles.length > 0 && !asTable);
    show(table, candles.length > 0 && asTable);
    show(tableButton, candles.length > 0);
    show(empty, candles.length === 0);
    setText(
      empty,
      history.failed
        ? '価格の履歴が取れていません。ネットにつながっているか確かめてください。自動で取り直します。'
        : '価格の履歴を読み込んでいます',
    );
    show(old, candles.length > 0 && history.failed);
    if (history.failed && history.at)
      setText(old, `新しい履歴が取れていません。${dateTime(history.at, now)}に取ったものを出しています。`);
    show(hint, candles.length > 0 && !estimate.ready && !asTable);
    setText(hint, '速さを測ると、ここに「この価格を超えたら黒字」の線が出ます。');
    setText(credit, history.credit ?? '');

    chart.update({ candles, range: history.range, price: market.priceYen, breakEven: estimate.breakEvenPriceYen });
    const last = candles.at(-1);
    if (last) {
      chart.el.setAttribute(
        'aria-label',
        `モネロの価格のグラフ、${RANGES[history.range]}。最後は${yen(last.close)}。${estimate.ready ? `損益ラインは${yen(estimate.breakEvenPriceYen)}。` : ''}左右の矢印キーで1本ずつ読めます`,
      );
    }
    if (asTable) renderTable(candles, now);
    renderReadout();
  }

  let tableKey = null;
  function renderTable(candles, now) {
    const key = `${history.range}:${history.at}`;
    if (key === tableKey) return;
    tableKey = key;
    rows.replaceChildren(
      ...candles.toReversed().map((one) =>
        h(
          'tr',
          {},
          h('td', {}, dateTime(one.at, now)),
          [one.open, one.high, one.low, one.close].map((value) => h('td', { class: 'is-number' }, number(value))),
        ),
      ),
    );
  }

  return { el, render };
}

/** 株ツールの「板」の形で、価格ごとの損益の目安を並べる。左が赤字、右が黒字 */
export function createLadder() {
  const body = h('tbody', {});
  const table = h(
    'table',
    { class: 'ladder' },
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', { scope: 'col' }, '赤字'),
        h('th', { scope: 'col' }, 'XMRの価格'),
        h('th', { scope: 'col' }, '黒字'),
      ),
    ),
    body,
  );
  const phrase = h('p', { class: 'note' });
  const empty = h('p', { class: 'chart-empty' }, '速さを測ると、価格ごとの損益の目安がここに並びます。');
  const el = panel('損益の板', { className: 'ladder-panel' }, phrase, table, empty);

  let shown = null;
  function render({ estimate, market }, unit) {
    show(table, estimate.ready);
    show(empty, !estimate.ready);
    setText(phrase, `この価格なら、${unit.label}の損益は`);
    if (!estimate.ready) return;
    const rows = ladderRows({
      price: market.priceYen,
      breakEven: estimate.breakEvenPriceYen,
      coin: estimate.coin * unit.factor,
      powerYen: estimate.powerYen * unit.factor,
    });
    const signature = rows.map(({ price, net }) => `${price.toFixed(0)}:${net.toFixed(2)}`).join();
    if (signature === shown) return;
    shown = signature;
    const widest = Math.max(...rows.map(({ net }) => Math.abs(net)));
    body.replaceChildren(
      ...rows.map(({ kind, price, net }) => {
        const amount = h('span', { class: 'ladder-amount' }, net === 0 ? '0円' : yen(net, { sign: true }));
        const bar = h('span', { class: `ladder-bar ${net < 0 ? 'is-minus' : 'is-plus'}` });
        bar.style.width = `${(100 * Math.abs(net)) / widest}%`;
        const name = { now: 'いま', line: '損益ライン' }[kind];
        return h(
          'tr',
          { class: `is-${kind}` },
          h('td', {}, net < 0 ? [bar, amount] : null),
          h('th', { scope: 'row' }, number(price), name && h('span', { class: 'ladder-name' }, name)),
          h('td', {}, net >= 0 ? [bar, amount] : null),
        );
      }),
    );
  }

  return { el, render };
}

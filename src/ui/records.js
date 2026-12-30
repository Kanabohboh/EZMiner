// 「記録」ページ。毎日の損益、掘った記録、手数料の記録、採掘エンジンのログ。

import { localDate } from '../core/dates.js';
import { DayBars } from './charts.js';
import { h, panel, setText, show } from './dom.js';
import { dateTime, duration, number, percent, yen } from './format.js';
import { FEE_RESULTS, STOP_LABELS } from './messages.js';
import { calendarDays } from './scale.js';

const DAYS_SHOWN = 30;

export function createRecords(ui) {
  const bars = new DayBars();
  const dayRead = h('p', { class: 'chart-readout', role: 'status' });
  const dayEmpty = h('p', { class: 'chart-empty' }, '掘った日の損益の目安が、ここに棒グラフでたまっていきます。');
  bars.onPoint = () => renderDayRead();
  bars.el.setAttribute(
    'aria-label',
    '毎日の損益の棒グラフ。同じ数字が下の表にあります。左右の矢印キーで1日ずつ読めます',
  );
  const dayBody = h('tbody', {});
  const dayTable = table(['日付', '掘った時間', '利益の目安', '電気代の目安', '損益の目安'], dayBody);
  const dayDetails = h('details', {}, h('summary', {}, '表で見る'), dayTable);

  const summary = h('p', {});
  const feeBody = h('tbody', {});
  const feeEmpty = h('p', { class: 'note' }, 'まだ開発者のぶんを掘ったことはありません。');
  const feeTable = table(['日時', '秒数', '率', '届け先', '結果'], feeBody);
  const sessionBody = h('tbody', {});
  const sessionEmpty = h('p', { class: 'note' }, 'まだ掘った記録はありません。');
  const sessionTable = table(
    ['はじめた日時', '掘った時間', '利益の目安', '電気代の目安', '損益の目安', '止まった理由'],
    sessionBody,
  );
  const totals = h('span', { class: 'panel-note' });
  const log = h('pre', { class: 'engine-log', tabindex: '0' });
  const logBox = h(
    'details',
    { onToggle: () => loadLog() },
    h('summary', {}, '採掘エンジン（XMRig）の生のログ'),
    h('p', { class: 'note' }, 'XMRigの黒い画面に出る内容です。画面を出さないかわりに、ここで全部見られます。'),
    log,
  );
  let sessionsKey = null;
  let feeKey = null;

  const el = h(
    'div',
    { class: 'records' },
    panel(
      '毎日の損益',
      { note: h('span', { class: 'panel-note' }, `直近${DAYS_SHOWN}日。掘っていたときの価格で計算した目安`) },
      dayRead,
      bars.el,
      dayEmpty,
      dayDetails,
    ),
    panel(
      '掘った記録',
      { note: totals },
      h(
        'p',
        { class: 'note' },
        'ここの金額は、掘っていたときの価格で計算した目安です。実際にたまった額は、設定の「プールのページで、たまった額を見る」で確かめてください。',
      ),
      sessionEmpty,
      sessionTable,
    ),
    panel('手数料の記録', {}, summary, feeEmpty, feeTable),
    panel('くわしいログ', {}, logBox),
  );

  let days = [];
  let daysKey = null;
  function renderDays(state) {
    days = calendarDays(state.daily, state.now, DAYS_SHOWN, localDate);
    const mined = days.filter(({ net }) => net !== null);
    show(bars.el, mined.length > 0);
    show(dayDetails, mined.length > 0);
    show(dayEmpty, mined.length === 0);
    renderDayRead();
    const key = JSON.stringify(days.map(({ date, net }) => [date, net?.toFixed(2)]));
    if (key === daysKey) return;
    daysKey = key;
    bars.update(days);
    dayBody.replaceChildren(
      ...mined
        .toReversed()
        .map((day) =>
          h(
            'tr',
            {},
            h('td', {}, dayLabel(day.date)),
            h('td', {}, duration(day.seconds)),
            h('td', {}, yen(day.revenueYen)),
            h('td', {}, yen(day.powerYen)),
            h('td', { class: day.net < 0 ? 'is-minus' : 'is-plus' }, yen(day.net, { sign: true })),
          ),
        ),
    );
  }

  function renderDayRead() {
    const mined = days.filter(({ net }) => net !== null);
    if (mined.length === 0) return setText(dayRead, '');
    const day = days[bars.pointed];
    if (day) {
      return setText(
        dayRead,
        day.net === null
          ? `${dayLabel(day.date)}　掘っていません`
          : `${dayLabel(day.date)}　損益 ${yen(day.net, { sign: true })}　利益 ${yen(day.revenueYen)}　電気代 ${yen(day.powerYen)}　掘った時間 ${duration(day.seconds)}`,
      );
    }
    const total = mined.reduce((sum, { net }) => sum + net, 0);
    return setText(dayRead, `${DAYS_SHOWN}日間の合計 ${yen(total, { sign: true })}（掘ったのは${mined.length}日）`);
  }

  async function loadFees(state) {
    const entries = await ui.ez.feeLog();
    show(feeEmpty, entries.length === 0);
    show(feeTable, entries.length > 0);
    feeBody.replaceChildren(
      ...entries.map((entry) =>
        h(
          'tr',
          {},
          h('td', {}, dateTime(entry.at, state.now)),
          h('td', {}, `${number(entry.seconds, 1)}秒`),
          h('td', {}, percent(entry.rate)),
          h('td', { class: 'breakable' }, `${entry.coin} ${entry.address}`),
          h('td', {}, FEE_RESULTS[entry.result] ?? entry.result),
        ),
      ),
    );
  }

  async function loadLog() {
    if (!logBox.open) return;
    const lines = await ui.ez.engineLog();
    const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
    setText(log, lines.length > 0 ? lines.join('\n') : 'まだログはありません。');
    if (atEnd) log.scrollTop = log.scrollHeight;
  }

  function render(state) {
    renderDays(state);
    const { fee, sessions, totals: sum } = state;
    const total = fee.userSeconds + fee.devSeconds;
    setText(
      summary,
      total > 0
        ? `これまで、あなたのぶんを${duration(fee.userSeconds)}、開発者のぶんを${duration(fee.devSeconds)}掘りました。実際の割合は${percent(fee.actualRate, 2)}です。`
        : '開発者のぶんを掘った日時・秒数・届け先が、ここにすべて残ります。',
    );
    const nextFeeKey = `${Math.floor(fee.devSeconds)}:${Boolean(fee.slot)}`;
    if (nextFeeKey !== feeKey) {
      feeKey = nextFeeKey;
      loadFees(state);
    }
    setText(
      totals,
      sum.kwh > 0
        ? `合計: 利益 ${yen(sum.revenueYen)}、電気代 ${yen(sum.powerYen)}（${sum.kwh >= 0.01 ? `${number(sum.kwh, 2)}kWh` : '0.01kWh未満'}）`
        : '',
    );
    const nextKey = sessions[0]?.startedAt ?? 'none';
    if (nextKey !== sessionsKey) {
      sessionsKey = nextKey;
      show(sessionEmpty, sessions.length === 0);
      show(sessionTable, sessions.length > 0);
      sessionBody.replaceChildren(
        ...sessions.map((session) => {
          const net = session.revenueYen - session.powerYen;
          return h(
            'tr',
            {},
            h('td', {}, dateTime(session.startedAt, state.now)),
            h('td', {}, duration(session.userSeconds)),
            h('td', {}, yen(session.revenueYen)),
            h('td', {}, yen(session.powerYen)),
            h('td', { class: net < 0 ? 'is-minus' : 'is-plus' }, yen(net, { sign: true })),
            h('td', {}, STOP_LABELS[session.reason] ?? session.reason),
          );
        }),
      );
    }
    loadLog();
  }

  return {
    el,
    render,
    onShow: () => {
      feeKey = null;
    },
  };
}

/** '2026-12-30' → '12月30日' */
function dayLabel(date) {
  const [, month, day] = date.split('-').map(Number);
  return `${month}月${day}日`;
}

function table(headings, body) {
  return h(
    'div',
    { class: 'table-scroll' },
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          headings.map((text) => h('th', { scope: 'col' }, text)),
        ),
      ),
      body,
    ),
  );
}

// 「ボード」ページ。価格チャート、損益の板、損益ボード、採掘現場、PCのようす。

import { Trace } from './charts.js';
import { flash, h, panel, segments, setText, show, svg, toggle } from './dom.js';
import { date, dateTime, duration, hashrate, number, yen } from './format.js';
import { createLadder, createPriceChart } from './market-panel.js';
import {
  devLine,
  feeMeter,
  feeSummary,
  feeSwitchNotice,
  feeTurn,
  longRunNotice,
  lossAdvice,
  pose,
} from './messages.js';
import { createSetup } from './setup.js';
import { Stickman } from './stickman.js';

const UNITS = {
  hour: { label: '1時間', factor: 1 / 24, phrase: '1時間動かしたら' },
  day: { label: '1日', factor: 1, phrase: '1日（24時間）動かしたら' },
  month: { label: '1ヶ月', factor: 30, phrase: '1ヶ月（30日）動かし続けたら' },
};

const TRACE_MS = 10 * 60_000; // 速さと温度のグラフに出す長さ
const TRACE_EVERY_MS = 2000;

export function createHome(ui) {
  const refs = {};
  const keep = (name, node) => {
    refs[name] = node;
    return node;
  };

  // --- お知らせ ---
  const plainNotice = (name, words = '') => keep(name, h('p', { class: 'notice', hidden: true }, words));
  const actionNotice = (name, words, label, onClick, className = 'button') =>
    keep(
      name,
      h(
        'div',
        { class: 'notice', hidden: true },
        keep(`${name}Text`, h('span', {}, words)),
        h('button', { type: 'button', class: className, onClick }, label),
      ),
    );
  const notices = h(
    'div',
    { class: 'notices' },
    actionNotice('resume', '', '再開しない', () => ui.ez.cancelAutoResume()),
    actionNotice(
      'interrupted',
      '前回は、掘っている途中でPCかEZMinerが終了しました。勝手に再開はしていません。続けるなら「はじめる」を押してください。',
      'わかった',
      () => ui.ez.dismissInterrupted(),
      'text-button',
    ),
    plainNotice('recovered', '保存ファイルが壊れていたので、初期設定に戻しました。設定を確かめてください。'),
    plainNotice('saveFailed', '記録や設定をファイルに保存できていません。ディスクの空き容量を確かめてください。'),
    actionNotice('engineError', '', 'ウイルス対策ソフトの警告について', () => ui.showAntivirus(), 'text-button'),
    plainNotice('feeSwitch'),
    plainNotice('longRun'),
    actionNotice('softPause', 'もう使っていないなら、待たずに再開できます。', 'いますぐ再開', () => ui.ez.resumeNow()),
    plainNotice('stale'),
  );

  const chart = createPriceChart(ui);
  const ladder = createLadder();
  const setup = createSetup(ui);

  // --- 損益ボード ---
  const units = segments(
    '表示する期間',
    Object.entries(UNITS).map(([id, { label }]) => [id, label]),
    (id) => ui.save({ display: { unit: id } }, null),
  );
  const figure = (name, label, mark = null) =>
    h(
      'div',
      { class: `figure is-${name}` },
      h('div', { class: 'figure-label' }, h('h3', {}, label), mark),
      keep(name, h('output', { class: 'figure-value' })),
      keep(`${name}Note`, h('p', { class: 'note' })),
    );
  const figures = panel(
    '損益ボード',
    {
      className: 'figures',
      'data-tour': 'figures',
      note: keep('phrase', h('span', { class: 'panel-note' })),
      tools: h('div', { class: 'panel-tools' }, units.el),
    },
    h(
      'div',
      { class: 'figure-row' },
      figure('revenue', '利益の目安'),
      figure('power', '電気代の目安'),
      figure('net', '損益の目安', keep('lossTag', h('span', { class: 'loss-tag', hidden: true }, '赤字の見込み'))),
    ),
    h(
      'div',
      { class: 'fee-row', 'data-tour': 'fee' },
      h('h3', {}, '開発者手数料'),
      h('p', {}, keep('fee', h('strong', { class: 'fee-rate' })), keep('feeNote', h('span', { class: 'note' }))),
      h('button', { type: 'button', class: 'text-button', onClick: () => ui.showFee() }, 'どう引かれる？'),
      keep('feeNow', h('p', { class: 'note fee-turn' })),
      keep('feeMeter', h('progress', { class: 'fee-meter', max: 1, 'aria-label': '次に開発者のぶんを掘るまでの進み' })),
    ),
    keep(
      'advice',
      h(
        'p',
        { class: 'advice', hidden: true },
        keep('adviceText', h('span', {})),
        '止める、',
        h(
          'button',
          { type: 'button', class: 'text-button', onClick: () => ui.go('settings', { focus: 'power' }) },
          '電気代の単価を確かめる',
        ),
        '、',
        h(
          'button',
          { type: 'button', class: 'text-button', onClick: () => ui.go('settings', { focus: 'alerts' }) },
          '黒字になりそうなときの通知を使う',
        ),
        'のも手です。',
      ),
    ),
    h(
      'div',
      { class: 'session' },
      h('h3', {}, '今回ここまで'),
      keep('session', h('span', {})),
      keep('sessionNote', h('span', { class: 'note' })),
    ),
  );

  // --- 採掘現場 ---
  const scene = svg('0 0 240 132', 'scene');
  const man = new Stickman(scene);
  let seenFinds = null;
  const site = panel(
    '採掘現場',
    { className: 'site' },
    h('p', { class: 'bubble', 'aria-live': 'polite' }, keep('line', h('span', {}))),
    scene,
    keep('sceneNote', h('p', { class: 'note' })),
  );

  // --- PCのようす ---
  const trace = [];
  const speedTrace = new Trace('speed');
  const tempTrace = new Trace('temp', { floor: 30 });
  const gauge = (name, label, chartOf) =>
    h(
      'div',
      { class: 'gauge' },
      h('h3', {}, label),
      keep(name, h('strong', { class: 'gauge-value' })),
      keep(`${name}Read`, h('span', { class: 'note gauge-read' })),
      chartOf.el,
    );
  const fact = (name, label) => h('div', { class: 'fact' }, h('h3', {}, label), keep(name, h('span', {})));
  const pc = panel(
    'PCのようす',
    { className: 'pc', 'data-tour': 'pc', note: h('span', { class: 'panel-note' }, '直近10分') },
    gauge('speed', '計算の速さ', speedTrace),
    gauge('temp', '温度', tempTrace),
    fact('cpu', 'CPUの使用上限'),
    fact('pool', 'プール'),
    keep('pcNote', h('p', { class: 'note' })),
  );
  const readTrace = (chartOf, name, format) => {
    chartOf.onPoint = (index) => {
      const point = chartOf.points[index];
      const ago = point && Math.max(0, Math.round((ui.state.now - point.at) / 1000));
      setText(refs[`${name}Read`], point && point.value !== null ? `${duration(ago)}前は ${format(point.value)}` : '');
    };
  };
  readTrace(speedTrace, 'speed', (value) => (value > 0 ? hashrate(value) : '0 H/s'));
  readTrace(tempTrace, 'temp', (value) => `${Math.round(value)}℃`);

  const el = h(
    'div',
    { class: 'board' },
    h('div', { class: 'board-main' }, notices, h('div', { class: 'market-row' }, chart.el, ladder.el), figures),
    h('div', { class: 'board-side' }, setup.el, site, pc),
  );

  /** どのページを見ているときも呼ばれる。速さと温度をためておく */
  function record(state) {
    const { mode, now, hashrate: speed, readings } = state;
    if (mode === 'stopped' || now - (trace.at(-1)?.at ?? 0) < TRACE_EVERY_MS) return;
    trace.push({ at: now, speed: mode === 'paused' ? 0 : (speed.live ?? 0), temp: readings.tempC ?? null });
    while (trace[0].at < now - TRACE_MS) trace.shift();
  }

  function render(state) {
    const unit = UNITS[state.settings.display.unit];
    renderNotices(state);
    chart.render(state);
    ladder.render(state, unit);
    renderFigures(state, unit);
    renderSession(state);
    setup.render(state);
    renderSite(state);
    renderPc(state);
  }

  function renderNotices(state) {
    const { app, now, lastStop, mode, pause, market } = state;
    const put = (name, words) => {
      show(refs[name], Boolean(words));
      if (typeof words === 'string') setText(refs[`${name}Text`] ?? refs[name], words);
    };
    put(
      'resume',
      app.resumeAt &&
        `再起動の前に掘っていたので、設定どおり${Math.max(0, Math.ceil((app.resumeAt - now) / 1000))}秒後に再開します。`,
    );
    put('interrupted', Boolean(app.interruptedAt) && !app.resumeAt && mode === 'stopped');
    put('recovered', app.recovered.length > 0);
    put('saveFailed', state.saveFailed);
    const failed = lastStop?.reason === 'engine-error' && mode === 'stopped';
    put(
      'engineError',
      failed &&
        (['ENOENT', 'EACCES', 'EPERM', 'UNKNOWN'].includes(lastStop.detail)
          ? '採掘エンジンを動かせませんでした。ウイルス対策ソフトがファイルを止めたか、消した可能性があります。'
          : `採掘エンジンが途中で終わりました（${lastStop.detail}）。「記録」のページにエンジンのログがあります。`),
    );
    put(
      'feeSwitch',
      feeSwitchNotice(state, (ms) => date(ms, now)),
    );
    put('longRun', longRunNotice(state));
    put('softPause', mode === 'paused' && ['in-use', 'other-load', 'rest'].includes(pause?.reason));
    put('stale', (market.priceStale || market.networkStale) && staleNote(market, now));
  }

  function renderFigures(state, unit) {
    const { estimate, settings, fee, now } = state;
    units.set(settings.display.unit);
    setText(refs.phrase, unit.phrase);
    const { ready } = estimate;
    const loss = ready && estimate.netYen < 0;

    setText(refs.revenue, ready ? yen(estimate.revenueYen * unit.factor, { sign: true }) : 'まだ出せません');
    setText(
      refs.revenueNote,
      ready ? `手数料を引いた、もらえそうな額${speedNote(state)}` : missingNote(estimate.missing),
    );
    setText(refs.power, yen(-estimate.powerYen * unit.factor));
    setText(
      refs.powerNote,
      `約${number(state.watts.watts)}W${state.watts.source === 'estimate' ? '（推定）' : ''} × ${number(settings.power.yenPerKwh, 2)}円/kWh`,
    );
    setText(refs.net, ready ? yen(estimate.netYen * unit.factor, { sign: true }) : 'まだ出せません');
    if (ready) flash(refs.net, estimate.netYen, estimate.revenueYen * 0.03); // 速さは1%ほど、いつもゆれる
    setText(refs.netNote, '利益から電気代を引いた残り。目安なので、保証ではありません');
    for (const name of ['revenue', 'net']) toggle(refs[name], 'is-empty', !ready);
    toggle(refs.net, 'is-minus', loss);
    toggle(refs.net, 'is-plus', ready && !loss);
    show(refs.lossTag, loss);
    show(refs.advice, loss);
    if (loss) setText(refs.adviceText, lossAdvice(state));

    const summary = feeSummary(fee, (ms) => date(ms, now));
    setText(refs.fee, summary.rate);
    setText(refs.feeNote, summary.note);
    setText(refs.feeNow, feeTurn(state));
    toggle(refs.feeNow, 'is-dev-turn', Boolean(fee.slot));
    const progress = feeMeter(fee);
    show(refs.feeMeter, progress !== null);
    if (progress !== null) refs.feeMeter.value = progress;
    toggle(refs.feeMeter, 'is-dev-turn', Boolean(fee.slot));
  }

  function renderSession(state) {
    const session = state.session ?? state.lastSession;
    if (!session) {
      setText(refs.session, 'まだ掘っていません');
      setText(refs.sessionNote, '');
      return;
    }
    const net = session.revenueYen - session.powerYen;
    setText(
      refs.session,
      `${state.session ? '' : '前回は '}${duration(session.userSeconds)}　利益 ${yen(session.revenueYen)}　電気代 ${yen(session.powerYen)}　差し引き ${yen(net, { sign: true })}（目安）`,
    );
    setText(refs.sessionNote, session.priced ? '' : '価格が取れない時間があったので、利益は少なめに出ています');
  }

  function renderSite(state) {
    const { estimate, settings, fee, mode } = state;
    const animated = settings.display.animation && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    man.setMoving(animated);
    man.setPose(pose(state));
    man.setHelmet(fee.slot?.phase === 'active' ? 'developer' : 'worker');
    setText(refs.line, devLine(state, setup.remaining(state)));
    const profitable = estimate.ready && estimate.netYen >= 0;
    if (seenFinds === null || state.finds < seenFinds) {
      seenFinds = state.finds;
      man.clearTreasures();
    }
    for (; seenFinds < state.finds; seenFinds += 1) man.find(profitable ? 'gem' : 'stone');
    setText(
      refs.sceneNote,
      mode === 'stopped' || mode === 'measuring'
        ? '掘っているあいだ、計算がプールに届くと宝石（赤字のときは石ころ）が出ます'
        : `届いた計算 ${number(state.finds)}回。${profitable ? '宝石は、黒字の見込みの印です' : '石ころは、赤字の見込みの印です'}`,
    );
  }

  function renderPc(state) {
    const { readings, threads, logicalCores, connection, mode, settings, now } = state;
    const running = mode !== 'stopped';
    const live = ['mining', 'measuring'].includes(mode) ? state.hashrate.live : null;
    setText(refs.speed, live ? hashrate(live) : running ? '---' : '停止中');
    setText(refs.temp, temperatureText(state));
    const span = { now, windowMs: TRACE_MS };
    show(speedTrace.el, trace.length > 0);
    speedTrace.update(
      trace.map(({ at, speed }) => ({ at, value: speed })),
      span,
    );
    const hasTemp = trace.some(({ temp }) => temp !== null);
    show(tempTrace.el, hasTemp);
    if (hasTemp) {
      tempTrace.update(
        trace.map(({ at, temp }) => ({ at, value: temp })),
        { ...span, limit: settings.safety.maxTempC },
      );
    }

    setText(
      refs.cpu,
      `${settings.load.percent}%（作業レーン ${threads}本 / ${logicalCores}本）${state.reduced ? ' いまは半分' : ''}`,
    );
    setText(
      refs.pool,
      !running || mode === 'measuring'
        ? state.payoutReady
          ? state.poolLabel
          : '未設定'
        : connection.connected
          ? `接続中 ${connection.poolHost ?? ''}`
          : 'つなぎ中',
    );
    const notes = [];
    if (hasTemp) notes.push(`温度の点線は、休む温度（${settings.safety.maxTempC}℃）です。`);
    if (running && readings.tempC === null && !readings.thermalState) {
      notes.push(
        'このPCでは温度が読めないので、熱での自動停止は働きません。負荷の上限と休憩で守ります。さわって熱いときは止めてください。',
      );
    }
    if (running && readings.tempSource === 'windows-zone') {
      notes.push(
        'いまの温度はWindows標準のセンサーの値で、CPUの温度と違うことがあります。正しく読む方法は、設定の「負荷と安全」にあります。',
      );
    }
    if (connection.rejected > 0) notes.push(`プールに断られた計算が${number(connection.rejected)}回あります。`);
    setText(refs.pcNote, notes.join(''));
  }

  return {
    el,
    render,
    record,
    onShow: ({ focus } = {}) => {
      for (const column of el.children) column.scrollTop = 0; // 使い方の説明などで動いた位置を戻す
      if (focus === 'engine') setup.focusEngine();
    },
  };
}

function temperatureText({ readings, mode }) {
  if (mode === 'stopped') return '停止中';
  if (readings.tempC !== null && readings.tempC !== undefined) {
    return `${Math.round(readings.tempC)}℃${readings.tempSource === 'windows-zone' ? '（参考値）' : ''}`;
  }
  const states = { nominal: 'ふつう', fair: '少し高い', serious: '高い', critical: 'とても高い' };
  return states[readings.thermalState] ?? '読めません';
}

function speedNote({ hashrate: speed, mode }) {
  if (speed.source === 'live') return `（いまの速さ ${hashrate(speed.value)}）`;
  if (speed.source === 'scaled') return '（前に測った速さから見積もり）';
  if (speed.source === 'measured' && mode !== 'mining') return `（前に測った ${hashrate(speed.value)}）`;
  return '';
}

function missingNote(missing) {
  if (missing.includes('hashrate')) return 'まだ速さを測っていないので計算できません';
  return '価格か採掘難易度（当たりの出にくさ）が取れていないので計算できません';
}

function staleNote(market, now) {
  if (!market.priceYen || !market.network)
    return '価格の情報がまだ取れていません。ネットにつながっているか確かめてください。自動で取り直します。';
  const at = Math.min(market.priceAt, market.networkAt);
  return `新しい価格が取れていません。${dateTime(at, now)}の情報で計算しているので、利益と損益の目安は古い可能性があります。`;
}

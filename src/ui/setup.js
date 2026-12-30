// はじめる前の準備。4つの項目を、いま必要なものだけ開いて見せる。

import { h, panel, setText, show, toggle } from './dom.js';
import { fileSize, hashrate, percent } from './format.js';
import { INSTALL_ERRORS } from './messages.js';

const STEP_ORDER = ['engine', 'measure', 'payout', 'power'];

export function createSetup(ui) {
  const steps = {};
  let picked = null; // 利用者が選んで開いている項目。なければ、まだ終わっていない最初の項目を開く
  let skippedMeasure = false;
  let wasDone = {};

  const open = (id) => {
    picked = id;
    render(ui.state);
  };
  const step = (id, label, ...body) => {
    const mark = h('span', { class: 'step-mark', 'aria-hidden': 'true' });
    const status = h('span', { class: 'visually-hidden' });
    const tab = h(
      'button',
      { type: 'button', class: 'step-tab', onClick: () => open(id) },
      mark,
      h('span', {}, label, status),
    );
    const content = h('div', { class: 'step-body', hidden: true }, body);
    steps[id] = { mark, status, tab, content };
  };

  // 採掘エンジン
  const engineText = h('p', {});
  const engineFacts = h('dl', { class: 'engine-facts' });
  const engineDetails = h('details', {}, h('summary', {}, 'ダウンロードするファイルをくわしく見る'), engineFacts);
  const engineButton = h(
    'button',
    { type: 'button', class: 'button', onClick: () => ui.ez.installEngine() },
    'ダウンロードする',
  );
  const engineCancel = h(
    'button',
    { type: 'button', class: 'text-button', onClick: () => ui.ez.cancelInstall() },
    'やめる',
  );
  const engineProgress = h('progress', { max: 1, 'aria-label': 'ダウンロードの進み' });
  const engineError = h('p', { class: 'field-error' });
  const antivirus = h(
    'button',
    { type: 'button', class: 'text-button', onClick: () => ui.showAntivirus() },
    'ウイルス対策ソフトの警告について',
  );
  step(
    'engine',
    '採掘エンジンを入れる',
    engineText,
    h('div', { class: 'row-actions' }, engineButton, engineProgress, engineCancel, antivirus),
    engineError,
    engineDetails,
  );

  // 速さ
  const measureText = h('p', {});
  const measureButton = h(
    'button',
    { type: 'button', class: 'button', onClick: () => ui.ez.measure() },
    '測る（約1分半）',
  );
  const measureSkip = h(
    'button',
    {
      type: 'button',
      class: 'text-button',
      onClick: () => {
        skippedMeasure = true;
        open(null);
      },
    },
    'とばす',
  );
  step('measure', '速さを測る', measureText, h('div', { class: 'row-actions' }, measureButton, measureSkip));

  // 受け取り先
  const payoutText = h('p', {});
  step(
    'payout',
    '受け取り先を決める',
    payoutText,
    h(
      'div',
      { class: 'row-actions' },
      h(
        'button',
        { type: 'button', class: 'button', onClick: () => ui.go('settings', { focus: 'payout' }) },
        '設定する',
      ),
    ),
  );

  // 電気代
  const tariff = h('input', {
    type: 'number',
    min: '0',
    max: '200',
    step: '0.1',
    class: 'short-input',
    id: 'setup-tariff',
  });
  const confirmTariff = async () => {
    const value = Number(tariff.value);
    if (tariff.value === '' || !(value >= 0 && value <= 200)) return;
    await ui.ez.saveSettings({ power: { yenPerKwh: value } });
    await ui.ez.confirmPower();
    ui.toast('電気代の単価を保存しました');
  };
  step(
    'power',
    '電気代を確かめる',
    h('p', {}, '電気の検針票や、電力会社のページに書いてあります。分からなければ31円のままで大丈夫です。'),
    h(
      'div',
      { class: 'row-actions' },
      h('label', { for: 'setup-tariff' }, '1kWh（電気の量の単位）あたり'),
      tariff,
      '円',
      h('button', { type: 'button', class: 'button', onClick: confirmTariff }, 'これでOK'),
    ),
  );

  const count = h('span', { class: 'panel-note' });
  const el = panel(
    'はじめる前の準備',
    { className: 'setup', note: count },
    h(
      'ol',
      { class: 'steps' },
      STEP_ORDER.map((id) => h('li', {}, steps[id].tab, steps[id].content)),
    ),
  );

  const doneMap = (state) => ({
    engine: state.engine.installed,
    measure: state.hashrate.value > 0,
    payout: state.payoutReady,
    power: Boolean(state.app.powerCheckedAt),
  });

  function render(state) {
    const done = doneMap(state);
    const { info, download } = state.engine;
    show(el, !(done.engine && done.payout && done.power) && ['stopped', 'measuring'].includes(state.mode));

    if (picked && done[picked] && !wasDone[picked]) picked = null; // いま終わった。次の項目へ進む
    wasDone = done;
    const next = STEP_ORDER.find((id) => !done[id] && !(id === 'measure' && skippedMeasure));
    const current = state.mode === 'measuring' ? 'measure' : (picked ?? next ?? 'measure');
    setText(count, `${Object.values(done).filter(Boolean).length} / ${STEP_ORDER.length}`);
    for (const [id, { mark, status, tab, content }] of Object.entries(steps)) {
      setText(mark, done[id] ? '✓' : '');
      setText(status, done[id] ? '（すみ）' : '');
      toggle(tab, 'is-done', done[id]);
      tab.setAttribute('aria-current', id === current ? 'step' : 'false');
      show(content, id === current);
    }

    setText(
      engineText,
      done.engine
        ? `入っています（${info.name} ${info.version}）。`
        : info.supported
          ? `実際に計算をする、XMRigという公開ソフトです。公式のGitHubからダウンロードして、このPCの中だけに置きます（${fileSize(info.size)}）。`
          : INSTALL_ERRORS.unsupported,
    );
    show(engineButton, info.supported && !download.active && !done.engine);
    show(engineProgress, download.active);
    engineProgress.value = download.progress;
    show(engineCancel, download.active);
    setText(engineError, download.error ? (INSTALL_ERRORS[download.error] ?? INSTALL_ERRORS.network) : '');
    show(engineDetails, info.supported);
    if (!engineFacts.childElementCount && info.supported) {
      const fact = (label, value) => engineFacts.append(h('dt', {}, label), h('dd', {}, value));
      fact('ファイル', info.file);
      fact('ダウンロード元', info.url);
      fact('指紋（SHA-256）', info.sha256);
      fact('ライセンス', info.license);
    }

    measureButton.disabled = !done.engine || state.mode !== 'stopped';
    show(measureSkip, state.mode === 'stopped' && !done.measure);
    setText(
      measureText,
      state.mode === 'measuring'
        ? `測っています… ${percent(state.measure?.progress ?? 0, 0)}`
        : done.measure
          ? `${hashrate(state.hashrate.value)} でした（1秒あたりの計算回数）。`
          : `黒字になりそうか、始める前に分かります。コインは掘らず、手数料もかかりません。${done.engine ? '' : '先に採掘エンジンを入れてください。'}`,
    );

    setText(
      payoutText,
      done.payout
        ? '設定ずみです。'
        : '報酬が届く、あなたのウォレット（仮想通貨の財布アプリ）のアドレスを入れます。秘密鍵やパスワードはいりません。',
    );

    if (document.activeElement !== tariff && tariff.dataset.value !== String(state.settings.power.yenPerKwh)) {
      tariff.value = state.settings.power.yenPerKwh;
      tariff.dataset.value = String(state.settings.power.yenPerKwh);
    }
  }

  return {
    el,
    render,
    remaining: (state) => {
      const done = doneMap(state);
      return ['engine', 'payout', 'power'].filter((id) => !done[id]).length;
    },
    focusEngine: () => {
      open('engine');
      el.scrollIntoView({ block: 'start' });
      engineButton.focus();
    },
  };
}

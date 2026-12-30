// 「設定」ページ。変えたらその場で保存される。

import { checkAddress, looksLikeSecret } from '../core/address.js';
import { COINS, POOLS, POOLS_CHECKED_AT } from '../core/pools.js';
import { daysToPayout } from '../core/profit.js';
import { isPoolUrl } from '../core/settings.js';
import { h, panel, setText, show } from './dom.js';
import { dateTime, days, number, yen } from './format.js';

export function createSettings(ui) {
  const syncs = [];
  const sections = {};

  const get = (settings, path) => path.split('.').reduce((value, key) => value[key], settings);
  const patch = (path, value) => path.split('.').reduceRight((inner, key) => ({ [key]: inner }), value);
  const save = (path, value, message) => ui.save(patch(path, value), message);

  // ---- 入力の部品 ----

  function check(path, label, note, { disabledUnless, onSaved } = {}) {
    const input = h('input', {
      type: 'checkbox',
      onChange: async () => {
        await save(path, input.checked);
        onSaved?.(input.checked);
      },
    });
    const row = h(
      'label',
      { class: 'check-row field' },
      input,
      h('span', {}, h('strong', {}, label), note && h('span', { class: 'note block' }, note)),
    );
    syncs.push(({ settings }) => {
      input.checked = get(settings, path);
      if (disabledUnless) input.disabled = !get(settings, disabledUnless);
    });
    return row;
  }

  function select(path, label, options, note) {
    const input = h(
      'select',
      { onChange: () => save(path, coerce(input.value)) },
      options.map(([value, text]) => h('option', { value: String(value) }, text)),
    );
    const coerce = (text) => options.find(([value]) => String(value) === text)[0];
    syncs.push(({ settings }) => {
      const value = String(get(settings, path));
      if (![...input.options].some((option) => option.value === value)) input.append(h('option', { value }, value));
      if (document.activeElement !== input) input.value = value;
    });
    return field(label, input, note);
  }

  function numberInput(path, label, { min, max, step = 1, unit, note, integer = true }) {
    const error = h('span', { class: 'field-error' });
    const input = h('input', {
      type: 'number',
      class: 'short-input',
      min: String(min),
      max: String(max),
      step: String(step),
      onChange: () => {
        const value = Number(input.value);
        const ok = input.value !== '' && value >= min && value <= max && (!integer || Number.isInteger(value));
        setText(
          error,
          ok ? '' : `${number(min, 2)}から${number(max)}までの${integer ? '整数' : '数字'}で入れてください`,
        );
        if (ok) save(path, value);
      },
    });
    syncs.push(({ settings }) => {
      if (document.activeElement !== input && !error.textContent) input.value = get(settings, path);
    });
    return field(label, [input, unit && h('span', {}, unit), error], note);
  }

  function range(path, label, { min, max, step, format, note }) {
    const value = h('output', { class: 'range-value' });
    const input = h('input', {
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
      'aria-label': label,
      onInput: () => setText(value, format(Number(input.value), ui.state)),
      onChange: () => save(path, Number(input.value)),
    });
    let dragging = false;
    input.addEventListener('pointerdown', () => (dragging = true));
    input.addEventListener('pointerup', () => (dragging = false));
    syncs.push((state) => {
      if (dragging) return;
      input.value = get(state.settings, path);
      setText(value, format(Number(input.value), state));
    });
    return field(label, [input, value], note);
  }

  function field(label, control, note) {
    return h(
      'div',
      { class: 'field' },
      h('label', { class: 'field-row' }, h('strong', {}, label), h('span', { class: 'field-control' }, control)),
      note && h('p', { class: 'note' }, note),
    );
  }

  function section(id, title, ...body) {
    sections[id] = panel(title, {}, ...body);
    return sections[id];
  }

  // ---- 受け取り ----

  const payout = createPayout(ui, syncs);

  // ---- 電気代 ----

  const wattsInput = h('input', {
    type: 'number',
    class: 'short-input',
    min: '1',
    max: '3000',
    placeholder: '推定',
    onChange: () => {
      const value = wattsInput.value === '' ? null : Number(wattsInput.value);
      if (value === null || (value >= 1 && value <= 3000)) save('power.watts', value);
    },
  });
  const wattsNote = h('p', { class: 'note' });
  syncs.push((state) => {
    const { settings, watts, threads } = state;
    if (document.activeElement !== wattsInput) wattsInput.value = settings.power.watts ?? '';
    setText(
      wattsNote,
      watts.source === 'user'
        ? 'あなたが入れた値で計算しています。負荷の上限を変えたら、測り直してください。空にすると推定に戻ります。'
        : `いまは約${number(watts.watts)}Wと推定しています（作業レーン${threads}本ぶん、少し多めの見積もり）。コンセントにつなぐワットチェッカーで測った値を入れると正確になります。`,
    );
  });

  // ---- 通知 ----

  const lastAlert = h('p', { class: 'note' });
  syncs.push(({ lastAlert: alert, now }) => {
    setText(
      lastAlert,
      alert ? `前回の通知: ${dateTime(alert.at, now)}「${alert.title}」` : 'まだ通知したことはありません。',
    );
  });
  const hours = Array.from({ length: 24 }, (_, hour) => [hour, `${hour}時`]);

  // ---- 温度（Windowsだけ） ----

  const heatHelp = h(
    'div',
    { class: 'field', hidden: true },
    h('strong', {}, 'CPUの温度を正しく読むには'),
    h(
      'p',
      { class: 'note' },
      'Windows標準のセンサーは、CPUとは違う場所の温度を返すことがあります。無料の公開ソフトLibreHardwareMonitorを開いて、「Options」→「Remote Web Server」→「Run」をオンにすると、EZMinerがCPUの温度を読めるようになります。',
    ),
    h(
      'div',
      { class: 'row-actions' },
      h(
        'button',
        { type: 'button', class: 'text-button', onClick: () => ui.ez.openLink('hardware-monitor') },
        'LibreHardwareMonitorのページを開く',
      ),
    ),
  );
  syncs.push(({ app }) => show(heatHelp, app.platform === 'win32'));

  // ---- 組み立て ----

  const repository = h(
    'button',
    { type: 'button', class: 'text-button', onClick: () => ui.ez.openLink('repository') },
    'ソースコードを見る（GitHub）',
  );
  const version = h('p', {});
  syncs.push(({ app, engine }) => {
    setText(
      version,
      `EZMiner ${app.version}、採掘エンジン ${engine.info.name} ${engine.info.version}（${engine.info.license}）`,
    );
    show(repository, Boolean(app.repositoryUrl));
  });

  const el = h(
    'div',
    { class: 'settings' },
    h(
      'div',
      { class: 'settings-column' },
      section('payout', '受け取り先', payout),
      section(
        'power',
        '電気代',
        numberInput('power.yenPerKwh', '電気料金の単価', {
          min: 0,
          max: 200,
          step: 0.1,
          unit: '円 / kWh',
          integer: false,
          note: '電気の検針票や電力会社のページで確かめられます。家庭の目安は31円くらいです。',
        }),
        field('掘っているときの消費電力', [wattsInput, h('span', {}, 'W')]),
        wattsNote,
        select(
          'power.device',
          'このPCの種類',
          [
            ['auto', '自動'],
            ['desktop', 'デスクトップ'],
            ['laptop', 'ノートPC'],
          ],
          '消費電力の推定に使います。自動のときは、電池で動いたことがなければデスクトップとして多めに見積もります。',
        ),
        check(
          'power.extraOnly',
          'どうせつけているPCなので、増えたぶんの電気代だけ数える',
          'オフのときは、PC全体の電気代で計算します（掘るためにつけっぱなしにする人は、オフのままが正確です）。',
        ),
      ),
      section(
        'alerts',
        '通知',
        check(
          'alerts.enabled',
          '黒字になりそうなときに知らせる',
          '下の条件がそろったら「今なら利益になるよー」と通知します。価格は変わるので、利益を保証するものではありません。',
          {
            onSaved: (on) => on && ui.ez.testNotification(),
          },
        ),
        numberInput('alerts.minRisePercent', '価格の上昇', {
          min: 0,
          max: 200,
          step: 1,
          integer: false,
          unit: '% 以上（24時間で）',
          note: '0にすると、上昇率は条件にしません。',
        }),
        numberInput('alerts.minNetYenPerDay', '損益の目安', {
          min: 0.1,
          max: 100000,
          step: 0.1,
          integer: false,
          unit: '円 以上のプラス（1日あたり）',
        }),
        select('alerts.minIntervalHours', '次の通知まであける時間', [
          [6, '6時間'],
          [12, '12時間'],
          [24, '1日'],
          [72, '3日'],
          [168, '1週間'],
        ]),
        h(
          'div',
          { class: 'pair' },
          select('alerts.quietStart', '鳴らさない時間 はじまり', hours),
          select('alerts.quietEnd', 'おわり', hours),
        ),
        h(
          'p',
          { class: 'note' },
          '通知が届くのは、EZMinerが開いているとき（または「起動と常駐」で常駐をオンにしているとき）だけです。採掘中は通知しません。速さを一度も測っていないと、損益が計算できないので通知できません。',
        ),
        h(
          'div',
          { class: 'row-actions' },
          h('button', { type: 'button', class: 'button', onClick: () => ui.ez.testNotification() }, '通知を試す'),
        ),
        lastAlert,
      ),
    ),
    h(
      'div',
      { class: 'settings-column' },
      section(
        'safety',
        '負荷と安全',
        range('load.percent', 'CPUの使用上限', {
          min: 5,
          max: 100,
          step: 5,
          format: (value, state) =>
            `${value}%（${state.logicalCores}本中 ${Math.max(1, Math.floor((state.logicalCores * value) / 100))}本）`,
          note: '上げると速く掘れますが、熱と電気代も増えます。採掘中に変えても、すぐ反映されます。',
        }),
        range('safety.maxTempC', '休む温度', {
          min: 55,
          max: 95,
          step: 1,
          format: (value) => `${value}℃`,
          note: 'この温度の8℃手前で負荷を半分に落とし、この温度に届いたら休みます。温度が読めないPCでは働きません。',
        }),
        heatHelp,
        check(
          'safety.pauseWhenInUse',
          'PCを使い始めたら休む',
          'マウスやキーボードの操作で判断します。EZMinerの画面を見ているあいだの操作は数えません。',
        ),
        select('safety.resumeIdleSeconds', '再開するまでの時間', [
          [30, '30秒さわらなければ'],
          [60, '1分さわらなければ'],
          [180, '3分さわらなければ'],
          [300, '5分さわらなければ'],
          [600, '10分さわらなければ'],
          [1800, '30分さわらなければ'],
        ]),
        select('safety.otherLoadPercent', 'ほかのアプリが重いとき休む', [
          [0, '休まない'],
          [20, 'CPUを20%以上使っていたら'],
          [40, 'CPUを40%以上使っていたら'],
          [60, 'CPUを60%以上使っていたら'],
          [80, 'CPUを80%以上使っていたら'],
        ]),
        check('safety.pauseOnBattery', '電源につながっていないときは休む（ノートPC）'),
        select(
          'safety.restEveryMinutes',
          '続けて掘る時間',
          [
            [30, '30分ごとに休憩'],
            [60, '1時間ごとに休憩'],
            [120, '2時間ごとに休憩'],
            [240, '4時間ごとに休憩'],
            [0, '休憩しない'],
          ],
          '長く動かし続けると、熱で部品や電池が弱りやすくなります。',
        ),
        select('safety.restMinutes', '休憩の長さ', [
          [5, '5分'],
          [15, '15分'],
          [30, '30分'],
          [60, '1時間'],
        ]),
        select('safety.stopAfterHours', '1回の上限', [
          [1, '1時間で止める'],
          [2, '2時間で止める'],
          [4, '4時間で止める'],
          [8, '8時間で止める'],
          [12, '12時間で止める'],
          [24, '24時間で止める'],
          [0, '自分で止めるまで'],
        ]),
      ),
      section(
        'startup',
        '起動と常駐',
        h('p', { class: 'note' }, '最初はすべてオフです。オンにしたものだけが働きます。'),
        check('startup.openAtLogin', 'PCにログインしたら、EZMinerの画面を開く', '開くだけで、採掘は始まりません。'),
        check(
          'startup.resumeAfterRestart',
          '再起動の前に掘っていたら、続きから再開する',
          'ログインの30秒後に再開します。そのあいだに画面で取り消せます。自分で「とめる」を押していたときは再開しません。',
          { disabledUnless: 'startup.openAtLogin' },
        ),
        check(
          'startup.keepInTray',
          '×で閉じても終了せず、常駐する',
          'トレイ（時計の近く）に残ります。採掘中は、小さい画面をいつも手前に出します。オフのときは、×で閉じると採掘も止まって終了します。',
        ),
        check(
          'startup.preventSleep',
          '掘っているあいだ、PCをスリープさせない',
          'オフのときは、PCがスリープに入ると採掘も止まり、起きても再開しません。',
        ),
      ),
      section(
        'display',
        '表示',
        select('display.theme', '見た目', [
          ['dark', '暗い（取引ツール風）'],
          ['light', '明るい'],
          ['auto', 'PCの設定に合わせる'],
        ]),
        check('display.animation', '棒人間を動かす'),
        h(
          'div',
          { class: 'row-actions' },
          h('button', { type: 'button', class: 'button', onClick: () => ui.startTour() }, '使い方をもう一度見る'),
        ),
      ),
      section(
        'about',
        'このソフトについて',
        version,
        h('p', {}, 'EZMinerが通信するのは次の相手だけです。利用者の情報を開発者に送る機能はありません。'),
        h(
          'ul',
          { class: 'plain-list' },
          h('li', {}, h('strong', {}, 'あなたが選んだプール: '), '計算の結果と、受け取りアドレスを送ります'),
          h('li', {}, h('strong', {}, '開発者のぶんのプール: '), '手数料の時間だけ、開発者のアドレスでつなぎます'),
          h('li', {}, h('strong', {}, 'XMRigの寄付サーバー: '), 'XMRigが約100分に1分つなぎます'),
          h(
            'li',
            {},
            h('strong', {}, 'CoinGecko（だめならCoinPaprika、Kraken）: '),
            '価格を10分おきに、チャートの履歴を画面を開いているあいだに受け取ります',
          ),
          h('li', {}, h('strong', {}, 'SupportXMR（だめならMoneroOcean）: '), '採掘難易度を10分おきに受け取ります'),
          h('li', {}, h('strong', {}, 'GitHub: '), '採掘エンジンのダウンロードを押したときだけつなぎます'),
        ),
        h(
          'div',
          { class: 'row-actions' },
          h('button', { type: 'button', class: 'button', onClick: () => ui.ez.openDataFolder() }, '保存フォルダを開く'),
          repository,
          h(
            'button',
            { type: 'button', class: 'text-button', onClick: () => ui.ez.openLink('xmrig') },
            'XMRigのページ',
          ),
          h(
            'button',
            { type: 'button', class: 'text-button', onClick: () => ui.ez.openLink('coingecko') },
            '価格の提供: CoinGecko',
          ),
        ),
      ),
    ),
  );

  return {
    el,
    render: (state) => syncs.forEach((sync) => sync(state)),
    onShow: ({ focus } = {}) => {
      const target = sections[focus];
      if (!target) return;
      target.scrollIntoView({ block: 'start' });
      target.querySelector('h2').focus({ preventScroll: true });
    },
  };
}

// ---- 受け取り先の入力 ----

function createPayout(ui, syncs) {
  const save = (patch, message) => ui.save({ payout: patch }, message);

  const poolInputs = Object.values(POOLS).map((pool) => {
    const input = h('input', { type: 'radio', name: 'pool', value: pool.id, onChange: () => save({ pool: pool.id }) });
    const title = pool.id === 'unmineable' ? `${pool.name}（はじめての人におすすめ）` : pool.name;
    return {
      input,
      row: h(
        'label',
        { class: 'check-row field' },
        input,
        h('span', {}, h('strong', {}, title), h('span', { class: 'note block' }, pool.summary)),
      ),
    };
  });

  const coin = h('select', { id: 'payout-coin', onChange: () => save({ coin: coin.value, address: '' }) });
  const address = h('textarea', {
    id: 'payout-address',
    rows: '2',
    spellcheck: 'false',
    autocomplete: 'off',
    class: 'address-input',
    onInput: () => judge(false),
    onChange: () => judge(true),
  });
  const verdict = h('p', { class: 'field-error', role: 'alert' });
  const good = h('p', { class: 'field-ok' });
  const force = h(
    'button',
    { type: 'button', class: 'text-button', hidden: true, onClick: () => commit() },
    'それでもこのアドレスを使う',
  );
  const facts = h('p', { class: 'note payout-facts' });
  const poolPage = h(
    'button',
    {
      type: 'button',
      class: 'button',
      onClick: async () => {
        const { copied } = await ui.ez.openPoolPage();
        ui.toast(
          copied
            ? 'ブラウザで開きました。アドレスをコピーしたので、検索欄に貼り付けてください'
            : 'ブラウザで開きました',
        );
      },
    },
    'プールのページで、たまった額を見る',
  );

  const commit = () => {
    setText(verdict, '');
    show(force, false);
    save({ address: address.value.trim() }, '受け取り先を保存しました');
  };

  let secretRemoved = false;

  /** 打ち間違いや、秘密鍵の貼り間違いを見つける。final なら保存まで進む */
  function judge(final) {
    const text = address.value.trim();
    if (!text && secretRemoved) return; // 消した直後の空欄。注意の文章を残しておく
    secretRemoved = false;
    const result = checkAddress(coin.value, text);
    show(force, false);
    setText(good, '');
    if (result.kind === 'secret') {
      secretRemoved = true;
      address.value = '';
      setText(
        verdict,
        'それは秘密鍵か、財布を復元する単語のようです。保存せずに消しました。ここに入れるのは「受け取り用アドレス」だけです。だれにも見せないでください。',
      );
      return;
    }
    if (result.kind === 'ok') {
      setText(verdict, '');
      setText(good, `${COINS[coin.value].name}のアドレスとして正しい形です`);
      if (final && text !== ui.state.settings.payout.address) commit();
      return;
    }
    if (!final) {
      setText(verdict, '');
      return;
    }
    if (result.kind === 'empty') {
      setText(verdict, '');
      save({ address: '' }, '受け取り先を空にしました');
    } else if (result.kind === 'other') {
      setText(
        verdict,
        `これは${COINS[result.coin].name}のアドレスのようです。上の「受け取る通貨」を選び直すか、${COINS[coin.value].name}のアドレスを入れてください。`,
      );
    } else {
      setText(verdict, 'アドレスの形が合いません。コピーし直して、最初から最後まで入っているか確かめてください。');
      show(force, true);
    }
  }

  const normal = h(
    'div',
    {},
    h(
      'div',
      { class: 'field' },
      h('label', { class: 'field-row', for: 'payout-coin' }, h('strong', {}, '受け取る通貨'), coin),
    ),
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'payout-address' }, h('strong', {}, 'あなたの受け取りアドレス')),
      address,
      verdict,
      good,
      force,
      h(
        'p',
        { class: 'note' },
        '自分のウォレットのアドレスをおすすめします。取引所の入金アドレスを使うときは、マイニングの報酬を受け取れるか、先に取引所へ確かめてください。秘密鍵やパスワードは聞きません。',
      ),
    ),
    facts,
    h('div', { class: 'row-actions' }, poolPage),
  );

  // 自分で指定
  const customError = h('p', { class: 'field-error', role: 'alert' });
  const url = h('input', { type: 'text', id: 'custom-url', placeholder: 'pool.example.com:443', spellcheck: 'false' });
  const user = h('input', {
    type: 'text',
    id: 'custom-user',
    placeholder: 'アドレス、またはプールが決めた名前',
    spellcheck: 'false',
  });
  const pass = h('input', { type: 'text', id: 'custom-pass', placeholder: 'x', spellcheck: 'false' });
  const tls = h('input', { type: 'checkbox' });
  const feePercent = h('input', {
    type: 'number',
    class: 'short-input',
    id: 'custom-fee',
    min: '0',
    max: '50',
    step: '0.1',
  });
  let customTouched = false;
  const customInputs = [url, user, pass, tls, feePercent];
  for (const input of customInputs) input.addEventListener('input', () => (customTouched = true));
  const custom = h(
    'div',
    {},
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'custom-url' }, h('strong', {}, 'プールの住所（ホスト名:ポート）')),
      url,
    ),
    h('div', { class: 'field' }, h('label', { for: 'custom-user' }, h('strong', {}, 'ユーザー名')), user),
    h(
      'div',
      { class: 'field' },
      h('label', { for: 'custom-pass' }, h('strong', {}, 'プールの合言葉（ふつうは x）')),
      pass,
    ),
    h('label', { class: 'check-row field' }, tls, h('span', {}, h('strong', {}, '通信を暗号化する（TLS）'))),
    h(
      'div',
      { class: 'field' },
      h(
        'label',
        { class: 'field-row', for: 'custom-fee' },
        h('strong', {}, 'プールの手数料'),
        h('span', { class: 'field-control' }, feePercent, '%'),
      ),
    ),
    customError,
    h(
      'div',
      { class: 'row-actions' },
      h(
        'button',
        {
          type: 'button',
          class: 'button',
          onClick: async () => {
            const next = {
              url: url.value.trim(),
              user: user.value.trim(),
              pass: pass.value.trim() || 'x',
              tls: tls.checked,
              feePercent: Number(feePercent.value),
            };
            const secret = [user, pass].find((input) => looksLikeSecret(input.value));
            if (secret) {
              secret.value = '';
              return setText(
                customError,
                '秘密鍵か、財布を復元する単語のようなものが入っていました。保存せずに消しました。',
              );
            }
            if (!isPoolUrl(next.url))
              return setText(customError, 'プールの住所は「ホスト名:ポート」の形で入れてください。');
            if (!next.user) return setText(customError, 'ユーザー名を入れてください。');
            if (!(next.feePercent >= 0 && next.feePercent <= 50))
              return setText(customError, '手数料は0から50までの数字で入れてください。');
            setText(customError, '');
            customTouched = false;
            await save({ custom: next }, 'プールの設定を保存しました');
          },
        },
        '保存する',
      ),
    ),
    h(
      'p',
      { class: 'note' },
      'Monero（RandomX）のプールだけに対応しています。プール用の合言葉以外のパスワードは入れないでください。',
    ),
  );

  syncs.push((state) => {
    const { payout } = state.settings;
    const pool = POOLS[payout.pool];
    for (const { input } of poolInputs) input.checked = input.value === payout.pool;
    show(normal, payout.pool !== 'custom');
    show(custom, payout.pool === 'custom');

    if (payout.pool === 'custom') {
      if (!customTouched) {
        url.value = payout.custom.url;
        user.value = payout.custom.user;
        pass.value = payout.custom.pass;
        tls.checked = payout.custom.tls;
        feePercent.value = payout.custom.feePercent;
      }
      return;
    }
    const coins = Object.keys(pool.coins);
    if (coin.dataset.pool !== pool.id) {
      coin.dataset.pool = pool.id;
      coin.replaceChildren(...coins.map((id) => h('option', { value: id }, `${COINS[id].name}（${id}）`)));
    }
    coin.value = payout.coin;
    if (document.activeElement !== address && !verdict.textContent) {
      if (address.value.trim() !== payout.address) {
        address.value = payout.address;
        setText(good, '');
      }
    }

    const { minPayout } = pool.coins[payout.coin];
    const price = state.market.coins[payout.coin];
    const wait = daysToPayout({ minPayout, payoutPriceYen: price, revenueYenPerDay: state.estimate.revenueYen });
    const worth = price ? `（約${yen(minPayout * price)}）` : '';
    setText(
      facts,
      `${pool.payoutTiming}ます。最低支払額は ${number(minPayout, 6)} ${payout.coin}${worth}${wait ? `。いまの見込みだと、24時間動かし続けて届くまで${days(wait)}` : ''}。プールの手数料は${number(pool.feeRate * 100, 1)}%です（${POOLS_CHECKED_AT.replaceAll('-', '/')}に確認。変わることがあります）。`,
    );
    poolPage.disabled = !payout.address;
  });

  return h(
    'div',
    {},
    h(
      'div',
      { role: 'radiogroup', 'aria-label': 'プール' },
      h(
        'p',
        { class: 'note' },
        'プールは、みんなで計算力を持ち寄って採掘するグループです。ここで報酬がたまり、あなたのアドレスへ直接届きます。EZMinerの開発者は預かりません。',
      ),
      poolInputs.map(({ row }) => row),
    ),
    normal,
    custom,
  );
}

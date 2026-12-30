// 「学ぶ」ページ。短い項目を、好きなところから読める。

import { sha256 } from '../core/hashes.js';
import { learnTopics } from './content/learn.js';
import { h, panel, setText, show, speech, svg } from './dom.js';
import { number, yen } from './format.js';
import { Stickman } from './stickman.js';

export function createLearn(ui) {
  const topics = learnTopics(ui.state.fee);
  const buttons = new Map();
  const scene = svg('40 60 110 72', 'learn-man');
  const man = new Stickman(scene, { scene: false });
  const title = h('h2', { tabindex: '-1' });
  const lines = h('div', { class: 'speech' });
  const labs = { hash: createHashLab(), tariff: createTariffLab(ui) };
  const labBox = h('div', {}, labs.hash.el, labs.tariff.el);
  const next = h('button', { type: 'button', class: 'button' });

  const list = h(
    'ol',
    { class: 'topic-list' },
    topics.map((topic) => {
      const button = h('button', { type: 'button', class: 'topic', onClick: () => open(topic.id, true) }, topic.title);
      buttons.set(topic.id, button);
      return h('li', {}, button);
    }),
  );

  const el = h(
    'div',
    { class: 'learn' },
    panel(
      'マイニングの仕組み',
      { className: 'topics' },
      h('p', { class: 'note' }, 'どこから読んでも大丈夫です。1つ30秒くらい。'),
      list,
    ),
    h(
      'article',
      { class: 'panel lesson' },
      h(
        'div',
        { class: 'lesson-body' },
        h('div', { class: 'lesson-head' }, scene, title),
        lines,
        labBox,
        h('div', { class: 'row-actions' }, next),
      ),
    ),
  );

  function open(id, focus = false) {
    const index = topics.findIndex((topic) => topic.id === id);
    const topic = topics[index];
    for (const [key, button] of buttons) button.setAttribute('aria-current', String(key === id));
    title.textContent = topic.title;
    lines.replaceChildren(...topic.lines.map((line) => h('p', { class: 'bubble' }, speech(line))));
    if (topic.id === 'rules')
      lines.append(
        h(
          'p',
          {},
          h(
            'button',
            { type: 'button', class: 'text-button', onClick: () => ui.ez.openLink('tax') },
            '国税庁のサイトを開く',
          ),
        ),
      );
    man.setPose(topic.pose);
    show(labs.hash.el, topic.lab === 'hash');
    show(labs.tariff.el, topic.lab === 'tariff');
    const following = topics[index + 1];
    show(next, Boolean(following));
    if (following) {
      next.textContent = `次は「${following.title}」`;
      next.onclick = () => open(following.id, true);
    }
    if (focus) {
      el.querySelector('.lesson').scrollIntoView({ block: 'nearest' });
      title.focus({ preventScroll: true });
    }
  }
  open(topics[0].id);

  return {
    el,
    render(state) {
      const animated = state.settings.display.animation && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      man.setMoving(animated && !el.hidden);
      labs.tariff.render(state);
    },
    onShow: ({ topic } = {}) => topic && open(topic),
  };
}

/** くじ引きの体験。本物と同じ考え方で「0が並ぶ」当たりを探す（コインは掘れない） */
function createHashLab() {
  const encoder = new TextEncoder();
  const input = h('input', { type: 'text', maxlength: '40', value: 'おこづかい帳 1ページ目', id: 'lab-text' });
  const zeros = h(
    'select',
    { id: 'lab-zeros' },
    [1, 2, 3, 4].map((n) => h('option', { value: String(n) }, `0が${n}個`)),
  );
  const tries = h('strong', { class: 'big-inline' }, '0回');
  const result = h('code', { class: 'hash' }, '');
  const message = h('p', {}, 'ボタンを押すと、数字を1つずつ変えながら試します。');
  const button = h('button', { type: 'button', class: 'button', onClick: run }, 'くじを引く');
  zeros.value = '2';
  let running = 0;

  async function run() {
    running += 1;
    const ticket = running;
    const wanted = Number(zeros.value);
    const prefix = encoder.encode(`${input.value} #`);
    button.disabled = true;
    let count = 0;
    let hash = '';
    while (ticket === running) {
      const until = performance.now() + 12;
      do {
        count += 1;
        hash = hex(sha256([...prefix, ...encoder.encode(String(count))]));
      } while (!hash.startsWith('0'.repeat(wanted)) && performance.now() < until);
      show2(count, hash, wanted);
      if (hash.startsWith('0'.repeat(wanted))) break;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    button.disabled = false;
    setText(
      message,
      `当たり！「${input.value} #${count}」のハッシュが、0${wanted}個で始まりました。0を1つ増やすと、平均で16倍の回数がかかります。`,
    );
  }

  function show2(count, hash, wanted) {
    setText(tries, `${number(count)}回`);
    result.replaceChildren(h('b', {}, hash.slice(0, wanted)), hash.slice(wanted));
  }

  return {
    el: h(
      'section',
      { class: 'lab', 'aria-label': 'くじ引きの体験' },
      h('h3', {}, 'ためしに、くじを引いてみる'),
      h('p', { class: 'note' }, 'これは仕組みを知るための実験です。コインは掘れませんし、手数料もかかりません。'),
      h(
        'div',
        { class: 'lab-controls' },
        h('label', { for: 'lab-text' }, '帳簿の中身'),
        input,
        h('label', { for: 'lab-zeros' }, '当たりの条件'),
        zeros,
        button,
      ),
      h('p', {}, '試した回数 ', tries),
      result,
      message,
    ),
  };
}

function hex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** 電気の単価を動かして、損益がどう変わるか見る */
function createTariffLab(ui) {
  const EXAMPLE = { revenueYen: 28, kwh: 2.6 };
  const slider = h('input', {
    type: 'range',
    min: '0',
    max: '50',
    step: '1',
    value: '31',
    'aria-label': '電気の単価',
    onInput: () => ui.state && render(ui.state),
  });
  const price = h('strong', {});
  const basis = h('p', { class: 'note' });
  const rows = ['利益の目安', '電気代の目安', '損益の目安'].map((label) => {
    const value = h('output', {});
    return { value, row: h('div', { class: 'lab-row' }, h('h3', {}, label), value) };
  });
  rows[2].row.classList.add('is-total');

  function render({ estimate }) {
    const own = estimate.ready && estimate.kwh > 0;
    const source = own ? estimate : EXAMPLE;
    const tariff = Number(slider.value);
    const power = source.kwh * tariff;
    const net = source.revenueYen - power;
    setText(price, `${tariff}円 / kWh`);
    setText(
      basis,
      own
        ? '君のPCの、いまの見込みで計算しています（1日あたりの目安）。'
        : '例の数字です（1日の利益28円、電気2.6kWhの場合）。速さを測ると、自分のPCの数字に変わります。',
    );
    setText(rows[0].value, yen(source.revenueYen, { sign: true }));
    setText(rows[1].value, yen(-power));
    setText(rows[2].value, yen(net, { sign: true }));
    rows[2].value.className = net < 0 ? 'is-minus' : 'is-plus';
  }

  return {
    render,
    el: h(
      'section',
      { class: 'lab', 'aria-label': '電気の単価と損益' },
      h('h3', {}, '電気の単価を動かしてみる'),
      basis,
      h('div', { class: 'lab-controls' }, slider, price),
      rows.map(({ row }) => row),
    ),
  };
}

// 確認や説明のために、上に重ねて出す画面。

import { h, setText } from './dom.js';
import { date, duration, percent, yen } from './format.js';
import { feeNow } from './messages.js';

function dialog(className, title, ...body) {
  const heading = h('h2', { class: 'dialog-title' }, title);
  const node = h('dialog', { class: `dialog ${className}`, 'aria-label': title }, heading, ...body);
  document.body.append(node);
  return node;
}

/** 最初に始める前の確認。すべてにチェックを入れるまで始められない */
export class ConsentDialog {
  constructor({ onAccept }) {
    this.items = [0, 1, 2, 3].map(() => {
      const box = h('input', { type: 'checkbox', onChange: () => this.#update() });
      const text = h('span', {});
      return { box, text, row: h('label', { class: 'check-row' }, box, text) };
    });
    this.accept = h(
      'button',
      {
        type: 'button',
        class: 'power',
        onClick: () => {
          this.node.close();
          onAccept();
        },
      },
      '同意してはじめる',
    );
    this.node = dialog(
      'consent',
      'はじめる前に、4つ確認してください',
      ...this.items.map(({ row }) => row),
      h(
        'div',
        { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'text-button', onClick: () => this.node.close() }, 'やめておく'),
        this.accept,
      ),
    );
  }

  open(state) {
    const { estimate, fee, settings } = state;
    const outlook = estimate.ready
      ? `いまの見込みは、1日動かして約${yen(estimate.netYen, { sign: true })}（目安）です。`
      : '';
    const texts = [
      `電気代がかかります。赤字になることがあり、利益は保証されません。${outlook}`,
      `開発者手数料は、使い始めの1ヶ月が0.7%、${date(fee.switchAt)}からは1%です。その割合の時間だけ、開発者のために掘ります。${
        fee.waiveFeeWhileLoss
          ? '赤字になりそうなあいだは取りません。'
          : '電気代を引く前の報酬にかかるので、赤字の日も発生します。'
      }`,
      `PCに負荷と熱がかかります。CPUは最大${settings.load.percent}%まで使います（設定で変えられます）。`,
      'これは自分のPCです。または、持ち主から許可をもらっています。',
    ];
    this.items.forEach(({ box, text }, i) => {
      box.checked = false;
      text.textContent = texts[i];
    });
    this.#update();
    this.node.showModal();
  }

  #update() {
    this.accept.disabled = !this.items.every(({ box }) => box.checked);
  }
}

/** 手数料がどう引かれるか */
export class FeeDialog {
  constructor(ui) {
    this.now = h('p', { class: 'fee-now' });
    this.bars = h('div', { class: 'fee-bars' });
    this.rules = h('ul', { class: 'plain-list' });
    this.breakdown = h('div', {});
    this.destination = h('p', { class: 'note breakable' });
    this.node = dialog(
      'fee',
      '開発者手数料は、こう引かれます',
      this.now,
      this.bars,
      this.rules,
      h('h3', {}, 'ぜんぶで何%引かれる？'),
      this.breakdown,
      this.destination,
      h(
        'div',
        { class: 'dialog-actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'text-button',
            onClick: () => {
              this.node.close();
              ui.go('records');
            },
          },
          '手数料の記録を見る',
        ),
        h('button', { type: 'button', class: 'button', onClick: () => this.node.close() }, '閉じる'),
      ),
    );
  }

  open(state) {
    const { fee } = state;
    const { introRate, standardRate, slotSeconds } = fee.rules;
    const row = (label, rate) => {
      const before = slotSeconds * ((1 - rate) / rate);
      const bar = h(
        'div',
        { class: 'fee-bar' },
        h('span', { class: 'fee-bar-mine' }),
        h('span', { class: 'fee-bar-dev' }),
      );
      bar.firstChild.style.flexGrow = String(1 - rate);
      bar.lastChild.style.flexGrow = String(rate);
      return h(
        'div',
        { class: 'fee-bar-row' },
        h('strong', {}, `${label} ${percent(rate)}`),
        bar,
        h(
          'span',
          { class: 'note' },
          `あなたのぶん 約${duration(Math.round(before / 60) * 60)} ごとに、開発者のぶん 1分`,
        ),
      );
    };
    this.bars.replaceChildren(row('最初の1ヶ月', introRate), row('そのあと', standardRate));

    const started = fee.phase !== 'not-started';
    this.rules.replaceChildren(
      h(
        'li',
        {},
        h('strong', {}, '方法: '),
        '決まった割合の時間だけ、報酬の届け先を開発者に切り替えて掘ります。あなたのコインには手をつけず、開発者が預かることもありません。',
      ),
      h(
        'li',
        {},
        h('strong', {}, 'タイミング: '),
        '必ずあなたのぶんが先です。掘った時間に応じて少しずつたまり、1分ぶんたまったら開発者のぶんを1分掘ります。',
      ),
      h(
        'li',
        {},
        h('strong', {}, '割合: '),
        started
          ? `使い始めの日から31日間は0.7%、${date(fee.switchAt)}からは1%です。`
          : '最初に採掘が始まった日から31日間は0.7%、そのあとは1%です。',
      ),
      h(
        'li',
        {},
        h('strong', {}, '何に対して: '),
        fee.waiveFeeWhileLoss
          ? '電気代を引く前の報酬に対する割合です。ただし、赤字になりそうなあいだは取りません。'
          : '電気代を引く前の報酬に対する割合です。電気代を引いて赤字になる日も発生します。',
      ),
    );
    this.render(state);
    this.node.showModal();
  }

  render(state) {
    const { fee, poolFeeRate, engineFeeRate, estimate, poolLabel } = state;
    setText(this.now, feeNow(state));
    const total = 1 - (1 - fee.rate) * (1 - engineFeeRate) * (1 - poolFeeRate);
    const amount = (value) => (estimate.ready ? `1日あたり約${yen(value)}` : '');
    const signature = [fee.rate, fee.effectiveRate, poolFeeRate, amount(estimate.fees?.dev), poolLabel].join();
    if (signature !== this.signature) {
      this.signature = signature;
      const line = (label, rate, value) =>
        h(
          'div',
          { class: 'sum-row' },
          h('span', {}, label),
          h('span', {}, percent(rate)),
          h('span', { class: 'note' }, value),
        );
      this.breakdown.replaceChildren(
        line('EZMinerの開発者', fee.rate, amount(estimate.fees?.dev)),
        line('XMRig（採掘エンジン）の作者への寄付', engineFeeRate, amount(estimate.fees?.engine)),
        line(`プール（${poolLabel}）`, poolFeeRate, amount(estimate.fees?.pool)),
        h(
          'div',
          { class: 'sum-row sum-total' },
          h('span', {}, '合計'),
          h('span', {}, `約${percent(total)}`),
          h('span', {}),
        ),
      );
    }
    setText(
      this.destination,
      fee.destination.address
        ? `開発者のぶんの届け先: ${fee.destination.coin} ${fee.destination.address}`
        : '開発者の受け取り先はまだ設定されていません。設定されるまで、手数料は発生しません。',
    );
  }
}

/** ウイルス対策ソフトが警告する理由 */
export class AntivirusDialog {
  constructor() {
    this.node = dialog(
      'antivirus',
      'ウイルス対策ソフトの警告について',
      h(
        'p',
        {},
        '採掘ソフトは、悪い人が他人のPCにこっそり入れる事件が多かったため、正規のものでも警告されたり、消されたりすることがあります。',
      ),
      h(
        'p',
        {},
        'EZMinerが使うXMRigは、中身が公開されているソフトです。公式のGitHubからだけダウンロードし、ファイルの指紋（SHA-256）が公式の発表と一致したときだけ使います。',
      ),
      h(
        'p',
        {},
        '警告が出たときに許可するかどうかは、あなたが決めてください。迷ったら、使わないのがいちばん安全です。EZMinerがウイルス対策ソフトの設定を変えることはありません。',
      ),
      h(
        'div',
        { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'button', onClick: () => this.node.close() }, '閉じる'),
      ),
    );
  }

  open() {
    this.node.showModal();
  }
}

// 初回チュートリアル。棒人間の開発者がひょこっと出てきて、画面を指しながら説明する。
// 1回目は最後まで見てもらう（電気代と手数料の話があるため）。2回目からはとばせる。

import { tutorialSteps } from './content/tutorial.js';
import { h, setText, show, svg } from './dom.js';
import { Stickman } from './stickman.js';

export class Tour {
  constructor({ root, go, onFinish }) {
    this.root = root;
    this.go = go;
    this.onFinish = onFinish;
    this.active = false;
    this.seen = false; // 最後まで見たことがあるか

    const scene = svg('48 58 92 72', 'tour-man');
    this.man = new Stickman(scene, { scene: false });
    this.figure = h('div', { class: 'tour-figure' }, scene);
    this.title = h('h2', { tabindex: '-1' });
    this.lines = h('div', {});
    this.count = h('span', { class: 'note' });
    this.back = h(
      'button',
      { type: 'button', class: 'text-button', onClick: () => this.#show(this.index - 1) },
      '戻る',
    );
    this.skip = h('button', { type: 'button', class: 'text-button', onClick: () => this.#close() }, 'とばす');
    this.learn = h('button', { type: 'button', class: 'button', onClick: () => this.#close('learn') }, '学ぶを見る');
    this.next = h('button', {
      type: 'button',
      class: 'power',
      onClick: () => (this.index + 1 < this.steps.length ? this.#show(this.index + 1) : this.#close()),
    });
    this.bubble = h(
      'div',
      { class: 'tour-bubble bubble' },
      this.title,
      this.lines,
      h('div', { class: 'tour-actions' }, this.count, this.skip, this.back, this.learn, this.next),
    );
    this.spot = h('div', { class: 'tour-spot', 'aria-hidden': 'true' });
    this.card = h(
      'div',
      { class: 'tour-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': '使い方' },
      this.figure,
      this.bubble,
    );
    this.root.append(this.spot, this.card);

    window.addEventListener('resize', () => this.active && this.#place());
    this.root.addEventListener('keydown', (event) => this.#onKey(event));
  }

  open(state) {
    this.canSkip = this.seen || Boolean(state.app.tutorial.doneAt);
    this.steps = tutorialSteps({
      waiveFeeWhileLoss: state.fee.waiveFeeWhileLoss,
      loadPercent: state.settings.load.percent,
    });
    this.animated = state.settings.display.animation && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.active = true;
    this.go('home');
    this.root.hidden = false;
    document.body.classList.add('is-touring');
    this.figure.classList.remove('is-up');
    // まず顔だけのぞかせて、それから登場する
    this.man.setMoving(this.animated);
    this.man.setPose('peek');
    this.#show(0);
    clearTimeout(this.entrance);
    this.entrance = setTimeout(
      () => {
        this.figure.classList.add('is-up');
        this.man.setPose(this.steps[this.index].pose);
      },
      this.animated ? 900 : 0,
    );
  }

  #show(index) {
    this.index = index;
    const step = this.steps[index];
    const last = index === this.steps.length - 1;
    setText(this.title, step.title);
    this.lines.replaceChildren(...step.lines.map((line) => h('p', {}, line)));
    setText(this.count, `${index + 1} / ${this.steps.length}`);
    show(this.back, index > 0);
    show(this.skip, this.canSkip && !last);
    show(this.learn, last);
    setText(this.next, last ? 'おわる' : 'つぎへ');
    if (this.figure.classList.contains('is-up')) this.man.setPose(step.pose);
    this.#place();
    this.next.focus({ preventScroll: true });
  }

  /** 説明している部品を囲み、吹き出しをじゃまにならない側へ置く */
  #place() {
    const { target } = this.steps[this.index];
    const node = target && document.querySelector(`[data-tour="${target}"]`);
    this.spot.hidden = !node;
    if (!node) {
      this.card.dataset.side = 'center';
      return;
    }
    node.scrollIntoView({ block: 'center' });
    const box = node.getBoundingClientRect();
    const pad = 6;
    Object.assign(this.spot.style, {
      left: `${box.left - pad}px`,
      top: `${box.top - pad}px`,
      width: `${box.width + pad * 2}px`,
      height: `${box.height + pad * 2}px`,
    });
    this.card.dataset.side = box.top + box.height / 2 > window.innerHeight / 2 ? 'top' : 'bottom';
  }

  #onKey(event) {
    if (event.key === 'Escape' && this.canSkip) this.#close();
    if (event.key !== 'Tab') return;
    // 説明中は、キーボードの移動もこの吹き出しの中だけにする
    const buttons = [this.skip, this.back, this.learn, this.next].filter((button) => !button.hidden);
    const at = buttons.indexOf(document.activeElement);
    event.preventDefault();
    buttons[(at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
  }

  async #close(next = null) {
    clearTimeout(this.entrance);
    this.active = false;
    this.seen = true;
    this.root.hidden = true;
    this.man.setMoving(false);
    document.body.classList.remove('is-touring');
    await this.onFinish(next);
  }

  render() {
    if (this.active) this.#place();
  }
}

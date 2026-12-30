// 画面の組み立てと切り替え。データは window.ez（preload.cjs）から届く。

import { draw, h, setText, svg, toggle } from './dom.js';
import { ConsentDialog, FeeDialog, AntivirusDialog } from './dialogs.js';
import { createHome } from './home.js';
import { createLearn } from './learn.js';
import { statusDetail, statusTitle } from './messages.js';
import { createRecords } from './records.js';
import { createSettings } from './settings.js';
import { createTicker } from './ticker.js';
import { Tour } from './tour.js';

const { ez } = window;
const $ = (id) => document.getElementById(id);

const PAGES = [
  {
    id: 'home',
    label: 'ボード',
    icon: 'M7 3V8M7 15V21M17 3V6M17 13V20M4.5 8H9.5V15H4.5ZM14.5 6H19.5V13H14.5Z',
    create: createHome,
  },
  {
    id: 'learn',
    label: '学ぶ',
    icon: 'M12 6.5C10 4.6 7 4.2 4 5.4V18.4C7 17.2 10 17.6 12 19.5C14 17.6 17 17.2 20 18.4V5.4C17 4.2 14 4.6 12 6.5ZM12 6.5V19.5',
    create: createLearn,
  },
  { id: 'records', label: '記録', icon: 'M4 20H20M6.5 16V11M12 16V5M17.5 16V8', create: createRecords },
  {
    id: 'settings',
    label: '設定',
    icon: 'M4 8H12M18 8H20M4 16H6M12 16H20M12 8A3 3 0 1 0 18 8A3 3 0 1 0 12 8M6 16A3 3 0 1 0 12 16A3 3 0 1 0 6 16',
    create: createSettings,
  },
];
const HELP_ICON = 'M8.6 9.2A3.4 3.4 0 1 1 13.4 12.3C12.4 12.8 12 13.4 12 14.6M12 18V18.1';

let state = null;
let current = null;
const pages = new Map();
const tabs = new Map();

const ui = {
  ez,
  get state() {
    return state;
  },
  go,
  toast,
  showFee: () => feeDialog.open(state),
  showAntivirus: () => antivirusDialog.open(),
  startTour: () => tour.open(state),
  save: async (patch, message = '保存しました') => {
    try {
      await ez.saveSettings(patch);
      if (message) toast(message);
    } catch {
      toast('保存できませんでした。ディスクの空き容量を確かめてください');
    }
  },
};

const consentDialog = new ConsentDialog({
  onAccept: async () => {
    await ez.acceptConsent();
    await start();
  },
});
const feeDialog = new FeeDialog(ui);
const antivirusDialog = new AntivirusDialog();
const tour = new Tour({
  root: $('tour'),
  go,
  onFinish: async (next) => {
    await ez.finishTutorial();
    go(next === 'learn' ? 'learn' : 'home');
  },
});

const icon = (path) => svg('0 0 24 24', 'tab-icon', draw('path', { d: path }));
const renderTicker = createTicker($('ticker'));

function build() {
  for (const { id, label, icon: path, create } of PAGES) {
    const page = create(ui);
    page.el.id = `page-${id}`;
    page.el.classList.add('page');
    page.el.hidden = true;
    pages.set(id, page);
    $('pages').append(page.el);

    const tab = h(
      'button',
      { type: 'button', class: 'tab', 'data-tour': id === 'learn' ? 'learn' : null, onClick: () => go(id) },
      icon(path),
      label,
    );
    tabs.set(id, tab);
    $('tabs').append(tab);
  }
  $('tabs').append(
    h('button', { type: 'button', class: 'tab tab-help', onClick: () => tour.open(state) }, icon(HELP_ICON), '使い方'),
  );
  $('power').addEventListener('click', () => (state.mode === 'stopped' ? start() : ez.stop()));
}

function go(id, options = {}) {
  current = id;
  for (const [key, page] of pages) {
    page.el.hidden = key !== id;
    tabs.get(key).setAttribute('aria-current', key === id ? 'page' : 'false');
  }
  $('pages').scrollTop = 0;
  pages.get(id).render(state);
  pages.get(id).onShow?.(options);
}

/** 「はじめる」。足りないものがあれば、そこへ案内する */
async function start() {
  const { ok, blockers } = await ez.start();
  if (ok) return;
  if (blockers.includes('engine')) {
    go('home', { focus: 'engine' });
    toast('先に、採掘エンジンのダウンロードが必要です');
  } else if (blockers.includes('payout')) {
    go('settings', { focus: 'payout' });
    toast('先に、受け取り先を決めてください');
  } else if (blockers.includes('consent')) {
    consentDialog.open(state);
  }
}

function render(next) {
  state = next;
  const running = state.mode !== 'stopped';
  $('strip').dataset.mode = state.fee.slot?.phase === 'active' && state.mode === 'mining' ? 'dev-turn' : state.mode;
  setText($('status-title'), statusTitle(state));
  setText($('status-detail'), statusDetail(state));
  setText($('power'), running ? 'とめる' : 'はじめる');
  toggle($('power'), 'is-stop', running);
  document.title = running ? `${statusTitle(state)} - EZMiner` : 'EZMiner';
  document.documentElement.dataset.motion = state.settings.display.animation ? 'on' : 'off';
  pages.get('home').record(state);
  if (document.hidden) return; // 見えていないあいだは描かない（PCに余計な仕事をさせない）
  renderTicker(state);
  if (current) pages.get(current).render(state);
  feeDialog.render(state);
  tour.render(state);
}

let toastTimer;
function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.hidden = true;
  }, 3200);
}

async function boot() {
  state = await ez.getState();
  build();
  go('home');
  render(state);
  ez.onState(render);
  document.addEventListener('visibilitychange', () => render(state));
  if (!state.app.tutorial.doneAt) tour.open(state);
}

boot();

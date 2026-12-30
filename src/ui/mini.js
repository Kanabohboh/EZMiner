// メイン画面が見えないあいだや、ほかのアプリを使っているあいだに出る、小さい画面。
// 隠れて動いているように見えないための、目印と「とめる」ボタン。

import { setText } from './dom.js';
import { yen } from './format.js';
import { pose, statusTitle } from './messages.js';
import { Stickman } from './stickman.js';

const { ez } = window;
const $ = (id) => document.getElementById(id);
const man = new Stickman($('mini-man'), { scene: false, x: 86 });

$('mini-stop').addEventListener('click', () => ez.stop());
$('mini-open').addEventListener('click', () => ez.showMain());

function render(state) {
  setText($('mini-title'), `EZMiner ${statusTitle(state)}`);
  const { estimate, fee } = state;
  const detail = fee.slot
    ? 'いまは開発者のぶん'
    : estimate.ready
      ? `1日 ${yen(estimate.netYen, { sign: true })}の見込み`
      : '損益はまだ出せません';
  setText($('mini-detail'), detail);
  document.body.classList.toggle('is-mining', state.mode === 'mining');
  man.setPose(pose(state));
  man.setHelmet(fee.slot ? 'developer' : 'worker');
  man.setMoving(state.settings.display.animation && !matchMedia('(prefers-reduced-motion: reduce)').matches);
}

ez.onState(render);
ez.getState().then(render);

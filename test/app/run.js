// 本物のElectronで画面を開き、はじめてから止めるまでを通しで確かめる。
// 採掘エンジンだけは代役(fake-xmrig.cjs)なので、採掘も外部との通信もしない。
//
//   npm run test:app                      確かめるだけ
//   npm run test:app -- --shots=フォルダ   画面の写真も残す
//   （--scene=profit を足すと、黒字のときの見本の写真だけを撮る）
//
// 代役はシェルから直接実行できる形なので、LinuxとmacOSで動く。

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { app, BrowserWindow, nativeTheme } from 'electron';
import { localDate } from '../../src/core/dates.js';
import { placeFakeXmrig } from './place-fake-xmrig.js';

const shotsDir = process.argv.find((arg) => arg.startsWith('--shots='))?.slice('--shots='.length);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezminer-test-'));
const fakeEngine = placeFakeXmrig(dataDir);
app.setPath('userData', dataDir);
// READMEにのせる「黒字のとき」の写真だけは、値上がり中の見本にする
const scene = process.argv.find((arg) => arg.startsWith('--scene='))?.slice('--scene='.length) ?? null;
const market =
  scene === 'profit'
    ? { price: 206_000, change: 14.2, trend: 0.006, noise: 0.05, online: true }
    : { price: 64000, change: 2.4, trend: 0, noise: 0.022, online: true };

// 手数料の番は2時間20分くらい掘ると来る。待たずに試せるように、もうすぐ来るところから始める
// 毎日の損益のグラフも、作りものの記録で確かめる
const DAY_MS = 24 * 3600_000;
const daily = [24, 23, 21, 20, 17, 16, 15, 12, 11, 9, 8, 5, 4, 3, 1].map((ago, i) => {
  const powerYen = 9 + ((i * 7) % 11);
  return {
    date: localDate(Date.now() - ago * DAY_MS),
    seconds: 14_000 + i * 900,
    powerYen,
    revenueYen: powerYen * (0.55 + ((i * 5) % 9) / 14),
    kwh: powerYen / 31,
  };
});
fs.writeFileSync(
  path.join(dataDir, 'state.json'),
  JSON.stringify({ meter: { owedSeconds: scene ? 25 : 59.87, userSeconds: 8450, devSeconds: 0 }, daily }),
);

const DOGE_ADDRESS = 'DHpRvHZhtr1b7wYciT3Kn7P9cX92WPrmi4';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const power = Object.assign(new EventEmitter(), {
  idle: 9999,
  battery: false,
  getSystemIdleTime: () => power.idle,
  isOnBatteryPower: () => power.battery,
  getCurrentThermalState: () => 'nominal',
});

const heat = { value: 58, source: 'linux', update: async () => {}, stop: () => {} };
setInterval(() => {
  if (heat.value < 80) heat.value = Math.min(71, heat.value + 0.4 + Math.random() * 0.8 - (heat.value > 66 ? 0.7 : 0));
}, 1000);

const installer = {
  installed: false,
  info: () => ({
    name: 'XMRig',
    version: '6.27.0',
    license: 'GPL-3.0',
    homepage: 'https://github.com/xmrig/xmrig',
    supported: true,
    file: 'xmrig-6.27.0-windows-x64.zip',
    size: 2836833,
    sha256: '9511d0a00da3e7474e81bd7fb12ad58a8c95853cbd51fdc198fd2a05b6b74f34',
    url: 'https://github.com/xmrig/xmrig/releases/download/v6.27.0/xmrig-6.27.0-windows-x64.zip',
  }),
  locate: async () => (installer.installed ? fakeEngine : null),
  install: async (onProgress) => {
    for (let i = 1; i <= 4; i += 1) {
      await wait(80);
      onProgress(i / 4);
    }
    installer.installed = true;
  },
  cancel: () => {},
};

/** CoinGeckoのローソク足と同じ形の、作りものの値動き。最後がいまの価格に合う */
function fakeCandles(days) {
  const every = days === 1 ? 30 * 60_000 : 4 * 3600_000;
  const count = (days * DAY_MS) / every;
  const end = Math.floor(Date.now() / every) * every;
  let seed = 20 + days;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const wave = Array.from({ length: count + 1 }, () => random()).reduce(
    (walk, step) => [...walk, (walk.at(-1) ?? 1) * (1 + market.trend + step * market.noise)],
    [],
  );
  const scale = market.price / wave.at(-1);
  return Array.from({ length: count }, (_, i) => {
    const [open, close] = [wave[i] * scale, wave[i + 1] * scale];
    return [
      end - (count - 1 - i) * every,
      open,
      Math.max(open, close) * (1 + Math.abs(random()) * 0.012),
      Math.min(open, close) * (1 - Math.abs(random()) * 0.012),
      close,
    ];
  });
}

async function fakeFetch(url) {
  if (!market.online) throw new Error('offline');
  if (url.includes('/ohlc?')) return Response.json(fakeCandles(Number(new URL(url).searchParams.get('days'))));
  if (url.includes('coingecko')) {
    return Response.json({
      monero: { jpy: market.price, jpy_24h_change: market.change },
      litecoin: { jpy: 11900 },
      dogecoin: { jpy: 15.8 },
      bitcoin: { jpy: 10_900_000 },
    });
  }
  if (url.includes('supportxmr')) return Response.json({ difficulty: 800556397170, value: 600659620000 });
  return new Response('', { status: 404 });
}

const { startApp } = await import('../../src/pc/app.js');
startApp({
  createInstaller: () => installer,
  fetch: fakeFetch,
  powerMonitor: power,
  temperature: heat,
  measureSeconds: 3,
  logicalCores: 16, // どのPCで試しても同じ画面になるように
  developer: {
    feeDestination: { pool: 'unmineable', coin: 'LTC', address: 'DEVELOPER-TEST-ADDRESS' },
    waiveFeeWhileLoss: false,
    repositoryUrl: '',
  },
});

let page;
const run = (code) => page.webContents.executeJavaScript(`(async () => { ${code} })()`, true);
const text = (selector) => run(`return document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`);
const visible = (selector) =>
  run(`const n = document.querySelector(${JSON.stringify(selector)}); return Boolean(n && n.checkVisibility())`);
/** スクロールしなくても、全体が画面に入っているか */
const inView = (selector) =>
  run(`const n = document.querySelector(${JSON.stringify(selector)}); if (!n || !n.checkVisibility()) return false;
       const b = n.getBoundingClientRect(); return b.top >= 0 && b.bottom <= window.innerHeight;`);
const state = () => run('return window.ez.getState()');
/** 見えていて押せるボタンを、文字で探して押す。画面への反映を少し待つ */
async function click(label, scope = 'body') {
  await until(
    () =>
      run(`const b = [...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((n) => n.checkVisibility() && !n.disabled && n.innerText.trim() === ${JSON.stringify(label)});
           if (b) b.click(); return Boolean(b);`),
    `button: ${label}`,
    4000,
  );
}

async function until(check, label, timeout = 15000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error(`timeout: ${label}`);
    await wait(100);
  }
}

async function shot(name) {
  if (!shotsDir) return;
  await wait(350);
  const image = await page.webContents.capturePage();
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.writeFileSync(path.join(shotsDir, `${name}.png`), image.toPNG());
}

const engineProcesses = () => {
  try {
    return fs
      .readdirSync('/proc')
      .filter(
        (pid) =>
          /^\d+$/.test(pid) &&
          readCmd(pid).includes('fake-xmrig.cjs') &&
          readCmd(pid).includes('--config=') &&
          !readCmd(pid).includes('guard.cjs'),
      ).length;
  } catch {
    return null; // /proc がないOS
  }
};
function readCmd(pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
  } catch {
    return '';
  }
}

const steps = [];
const step = (name, body) => steps.push([name, body]);

step('初回はチュートリアルが開き、指定のセリフから始まる', async () => {
  await until(() => visible('.tour-card'), 'tour');
  await wait(1500);
  const first = await text('.tour-bubble');
  assert.match(first, /やあ開発者だよ。お小遣い稼ぎに来たのかな？使い方を教えてあげよう！/);
  assert.match(first, /その前に注意点がある。電気代がかかるから赤字になることがあると思うよ。/);
  assert.match(
    first,
    /あと僕もお小遣い稼ぎしたいから利益が出たら、最初の1ヶ月は0\.7%、その後は1%だけ開発費としてもらうね。最初の1ヶ月は元取るつもりでやってみて。ソフト開発に使わせてもらうよ。/,
  );
  assert.equal(
    await run(
      `return [...document.querySelectorAll('.tour button')].some((b) => b.checkVisibility() && b.innerText === 'とばす')`,
    ),
    false,
    '1回目はとばせない',
  );
  await shot('01-tutorial');
  for (let i = 0; i < 7; i += 1) {
    await click('つぎへ', '.tour');
    const name = { 0: 'start', 1: 'figures', 2: 'chart', 3: 'fee' }[i];
    if (name) await shot(`02-tutorial-${name}`);
  }
  await click('おわる', '.tour');
  await until(async () => !(await visible('.tour-card')), 'tour closed');
  assert.ok((await state()).app.tutorial.doneAt);
});

step('使い方はあとから見直せて、2回目からはとばせる', async () => {
  await click('使い方');
  await until(() => visible('.tour-card'), 'tour again');
  await click('とばす', '.tour');
  await until(async () => !(await visible('.tour-card')), 'tour skipped');
});

step('何もしなければ止まったまま。最初の画面で、開始・利益・電気代・損益・手数料率が一目で見える', async () => {
  assert.equal((await state()).mode, 'stopped');
  assert.equal(await text('#status-title'), '停止中');
  for (const selector of ['#power', '.price-panel', '.figures', '[data-tour=fee]'])
    assert.equal(await inView(selector), true, `${selector} が画面に入っている`);
  assert.match(await text('[data-tour=fee]'), /0\.7%/);
  assert.match(await text('[data-tour=fee]'), /1%/);
  await shot('03-home-setup');
});

step('価格チャートが出て、期間を変えたり、表で見たりできる', async () => {
  const candles = () => run(`return document.querySelectorAll('.candle').length`);
  await until(async () => (await candles()) === 42, '1週間ぶんのローソク足');
  await click('1日', '.price-panel');
  await until(async () => (await candles()) === 48, '1日ぶん');
  await click('1ヶ月', '.price-panel');
  await until(async () => (await candles()) === 60, '1ヶ月ぶん');
  await click('表で見る', '.price-panel');
  await until(async () => (await run(`return document.querySelectorAll('.chart-table tbody tr').length`)) === 60, '表');
  await click('グラフで見る', '.price-panel');
  await click('1週間', '.price-panel');
  await until(async () => (await candles()) === 42, 'もとに戻す');
  assert.match(await text('.ladder-panel'), /速さを測ると/);
});

step('準備が足りないまま「はじめる」を押すと、足りないところへ案内される', async () => {
  await click('はじめる');
  await wait(300);
  assert.equal((await state()).mode, 'stopped');
  await click('ダウンロードする');
  await until(async () => (await state()).engine.installed, 'engine installed');
});

step('速さを測ると、始める前に損益の目安が出る', async () => {
  await click('測る（約1分半）');
  await until(async () => (await state()).mode === 'measuring', 'measuring');
  await shot('04-measuring');
  await until(async () => (await state()).mode === 'stopped', 'measured');
  const s = await state();
  assert.equal(s.firstMinedAt, null);
  assert.equal(s.estimate.ready, true);
  assert.ok(s.estimate.netYen < 0);
  await until(() => visible('.loss-tag'), '赤字の印', 2000);
  assert.match(await text('.advice'), /赤字になりそう/);
  // 損益ラインと「板」が出て、いまの価格と損益ラインの行がある
  assert.match(await text('.price-panel'), /損益ライン/);
  assert.match(await text('.ladder .is-line'), /損益ライン/);
  assert.match(await text('.ladder .is-now'), /いま/);
});

step('秘密鍵や復元用の単語を貼ったら、保存せずに消す', async () => {
  await click('設定する', '.setup');
  const type = (value) =>
    run(
      `const n = document.querySelector('#payout-address'); n.focus(); n.value = ${JSON.stringify(value)}; n.dispatchEvent(new Event('input')); n.dispatchEvent(new Event('change'));`,
    );
  await type('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
  await wait(300);
  assert.match(await text('.settings'), /秘密鍵か、財布を復元する単語/);
  assert.equal((await state()).settings.payout.address, '');
  assert.equal(await run(`return document.querySelector('#payout-address').value`), '');
  for (const name of ['settings.json', 'state.json']) {
    const file = path.join(dataDir, name);
    assert.ok(!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').includes('abandon'), `${name}に残っていない`);
  }

  await type(DOGE_ADDRESS);
  await wait(300);
  assert.match(await text('.settings'), /ドージコインのアドレスのよう/);
  await run(
    `const c = document.querySelector('#payout-coin'); c.value = 'DOGE'; c.dispatchEvent(new Event('change'));`,
  );
  await wait(400);
  await type(DOGE_ADDRESS);
  await until(async () => (await state()).settings.payout.address === DOGE_ADDRESS, 'address saved');
  await shot('05-settings-payout');
});

step('最初に始める前に、4つの確認が出る。全部にチェックするまで始められない', async () => {
  await click('ボード');
  await click('これでOK');
  await click('はじめる');
  await until(() => visible('.consent'), 'consent');
  assert.match(await text('.consent'), /使い始めの1ヶ月が0\.7%、.+からは1%/);
  assert.match(await text('.consent'), /利益は保証されません/);
  assert.equal(await run(`return document.querySelector('.consent .power').disabled`), true);
  await run(`for (const b of document.querySelectorAll('.consent input')) { b.click(); }`);
  await shot('06-consent');
  assert.equal((await state()).mode, 'stopped');
  await click('同意してはじめる');
  await until(async () => (await state()).mode === 'mining', 'mining');
});

step('採掘中は、上の帯と「とめる」でいつでも分かる', async () => {
  await until(async () => (await text('#status-title')) === '採掘中', '上の帯', 2000);
  assert.equal(await text('#power'), 'とめる');
  await until(async () => (await state()).finds >= 3, 'finds', 20000);
  await wait(1500);
  await shot('07-mining-loss');
  await click('学ぶ');
  assert.equal(await visible('#power'), true, 'どのページでも止められる');
  await click('ボード');
});

step('開発者のぶんを掘る番になると、画面にそう出て、終わると記録に残る', async () => {
  await until(async () => (await state()).fee.slot?.phase === 'active', 'fee slot', 30000);
  await until(async () => /いまは開発者のぶん/.test(await text('[data-tour=fee]')), '開発者のぶんの表示', 3000);
  assert.match(await text('#status-detail'), /開発者のぶんを掘っています/, '上の帯にも出る（どのページでも見える）');
  await shot('08-fee-turn');
  await until(async () => (await state()).fee.slot === null, 'fee slot end', 90000);
  const log = await run('return window.ez.feeLog()');
  assert.equal(log[0].result, 'done');
  assert.ok(log[0].seconds >= 58 && log[0].seconds <= 63, `${log[0].seconds}秒`);
  assert.equal(log[0].rate, 0.007);
});

step('価格が上がって黒字になると、赤字の印が消える', async () => {
  market.price = 3_000_000;
  await run('return window.ez.refreshMarket()');
  await until(async () => (await state()).estimate.netYen > 0, 'profit');
  await wait(3500);
  assert.equal(await visible('.loss-tag'), false);
  await shot('09-mining-profit');
  market.price = 64000;
  await run('return window.ez.refreshMarket()');
});

step('価格が取れないときは、古いかもしれないと出る', async () => {
  market.online = false;
  await run('return window.ez.refreshMarket()');
  const s = await state();
  assert.equal(s.market.failed.price, true);
  assert.equal(s.market.priceYen, 64000, '前の値は残る');
  market.online = true;
  await run('return window.ez.refreshMarket()');
});

step('PCを使い始めたら休み、小さい画面だけのときも様子が見える', async () => {
  page.hide();
  await until(async () => BrowserWindow.getAllWindows().length === 2, 'mini window');
  const mini = BrowserWindow.getAllWindows().find((w) => w !== page);
  await until(
    async () =>
      (await mini.webContents.executeJavaScript('document.querySelector("#mini-title")?.innerText')) ===
      'EZMiner 採掘中',
    'mini text',
  );
  if (shotsDir) {
    await wait(900);
    fs.writeFileSync(path.join(shotsDir, '10-mini.png'), (await mini.webContents.capturePage()).toPNG());
  }
  power.idle = 0;
  await until(async () => (await state()).mode === 'paused', 'paused');
  assert.equal((await state()).pause.reason, 'in-use');
  page.show();
  page.focus();
  await until(async () => BrowserWindow.getAllWindows().length === 1, 'mini closed');
  await shot('11-paused');
  power.idle = 9999;
  await until(async () => (await state()).mode === 'mining', 'resumed');
});

step('ほかのウィンドウを使っているあいだも、掘っていることが小さい画面で見える', async () => {
  const other = new BrowserWindow({ width: 400, height: 300 });
  other.focus();
  await until(async () => BrowserWindow.getAllWindows().length === 3, 'mini window while behind');
  assert.equal(page.isVisible(), true);
  other.destroy();
  page.focus();
  await until(async () => BrowserWindow.getAllWindows().length === 1, 'mini closed again');
});

step('「とめる」1回で、その場で止まる', async () => {
  const before = engineProcesses();
  if (before !== null) assert.equal(before, 1);
  const started = Date.now();
  await click('とめる');
  assert.equal((await state()).mode, 'stopped');
  if (before !== null) await until(async () => engineProcesses() === 0, 'engine gone', 1000);
  const took = Date.now() - started;
  assert.ok(took < 1000, `${took}ms`);
  console.log(`   止まるまで ${took}ミリ秒`);
  await shot('12-stopped');
});

step('熱くなったら自動で休み、いつでも止められる', async () => {
  await click('はじめる');
  await until(async () => (await state()).mode === 'mining', 'mining');
  heat.value = 91;
  await until(async () => (await state()).mode === 'paused', 'paused', 12000);
  assert.equal((await state()).pause.reason, 'hot');
  await until(async () => /PCが熱くなったので/.test(await text('#status-detail')), '理由の表示', 3000);
  assert.equal(await visible('.notice .button'), false, '熱の休憩は、ボタンでは飛ばせない');
  await shot('12-hot');
  await click('とめる');
  heat.value = 60;
});

step('学ぶ・記録・設定の各ページが開ける', async () => {
  await click('学ぶ');
  await run(`[...document.querySelectorAll('.topic')][1].click()`);
  await click('くじを引く');
  await until(async () => (await text('.lab')).includes('当たり！'), 'hash lab', 20000);
  await shot('13-learn');
  await click('記録');
  await wait(400);
  assert.match(await text('#page-records'), /これまで、あなたのぶんを/);
  await shot('14-records');
  await click('設定');
  await shot('15-settings');
  await click('ボード');
  await click('どう引かれる？');
  await shot('16-fee-dialog');
  await run(`document.querySelector('.fee .button').click()`);
});

step('明るい見た目に変えられる', async () => {
  assert.equal(nativeTheme.shouldUseDarkColors, true, '最初は暗い見た目');
  await run(`return window.ez.saveSettings({ display: { theme: 'light' } })`);
  await wait(500);
  assert.equal(nativeTheme.shouldUseDarkColors, false);
  await shot('17-light');
});

step('アプリを閉じると、採掘も止まる', async () => {
  await click('はじめる');
  await until(async () => (await state()).mode === 'mining', 'mining again');
  if (engineProcesses() !== null) assert.equal(engineProcesses(), 1);
});

/** READMEにのせる写真。ふつうのデスクトップPCくらいの、見本の数字にする */
async function takeReadmeShots(name) {
  await run(
    `return window.ez.saveSettings(${JSON.stringify({ display: { theme: 'dark' }, load: { percent: 75 }, power: { watts: 110 } })})`,
  );
  if ((await state()).mode === 'stopped') await run('return window.ez.start()');
  await until(async () => (await state()).mode === 'mining' && (await state()).threads === 12, 'threads');
  await wait(24_000); // 速さと温度のグラフがたまるのを待つ
  const calm = '!document.getAnimations().some(({ animationName }) => animationName?.startsWith("flash"))';
  await until(() => run(`return ${calm}`), 'calm'); // 数字が光っていない瞬間に撮る
  await shot(name);
}

/** 「黒字のとき」の写真を撮るための準備を、画面をさわらずにすませる */
async function skipToReady() {
  await run(
    'await window.ez.finishTutorial(); await window.ez.installEngine(); await window.ez.confirmPower(); await window.ez.acceptConsent();',
  );
  await run(`return window.ez.saveSettings(${JSON.stringify({ payout: { coin: 'DOGE', address: DOGE_ADDRESS } })})`);
  page.reload();
  await wait(1500);
}

app.whenReady().then(async () => {
  let failed = false;
  try {
    await until(async () => BrowserWindow.getAllWindows().length > 0, 'window');
    [page] = BrowserWindow.getAllWindows();
    page.webContents.on('console-message', ({ level, message }) => {
      if (level === 'error' || level === 'warning') {
        failed = true;
        console.error(`画面のエラー: ${message}`);
      }
    });
    await until(async () => (await run('return document.querySelectorAll(".page").length')) === 4, 'pages');
    if (scene === 'profit') {
      await skipToReady();
      await takeReadmeShots('readme-profit');
    } else {
      for (const [name, body] of steps) {
        await body();
        console.log(`ok  ${name}`);
      }
      if (shotsDir) await takeReadmeShots('readme-board');
    }
  } catch (error) {
    failed = true;
    console.error(error);
    await shot('99-failed').catch(() => {});
  }
  app.on('quit', () => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    console.log(failed ? '失敗' : 'すべて成功');
    process.exit(failed ? 1 : 0);
  });
  app.quit();
});

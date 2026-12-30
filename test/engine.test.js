// 採掘エンジンの操作と見張り役を、代役のプロセスで確かめる。計算はしない。
// 代役はシェルから直接実行できる形なので、LinuxとmacOSだけで動かす。

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPoolEntries } from '../src/core/pools.js';
import { XmrigEngine } from '../src/pc/engine.js';
import { placeFakeXmrig } from './app/place-fake-xmrig.js';
import { DOGE_ADDRESS } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezminer-fake-'));
const exePath = placeFakeXmrig(fakeDir);
after(() => fs.rmSync(fakeDir, { recursive: true, force: true }));
const guardPath = path.join(here, '..', 'src', 'pc', 'guard.cjs');
const options = { skip: process.platform === 'win32' ? '代役がWindowsで動かないため' : false, timeout: 30_000 };

const mine = buildPoolEntries({ pool: 'unmineable', coin: 'DOGE', address: DOGE_ADDRESS });
const dev = buildPoolEntries({ pool: 'unmineable', coin: 'LTC', address: 'dev-address' });

function createEngine(t) {
  // 日本語と空白の入ったフォルダでも動くこと
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'EZMiner テスト '));
  const engine = new XmrigEngine({ runDir: path.join(dir, 'run'), guardPath, nodePath: process.execPath });
  t.after(() => {
    engine.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return engine;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** 代役がいま持っている設定を、直接聞く */
async function readConfig(engine) {
  const response = await fetch(`http://127.0.0.1:${engine.endpoint.port}/1/config`, {
    headers: { Authorization: `Bearer ${engine.endpoint.token}` },
  });
  return response.json();
}

async function until(check, label) {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test('起動して、休ませて、再開して、すぐ止められる', options, async (t) => {
  const engine = createEngine(t);
  await engine.launch({ exePath, mode: 'mine', threads: 2, pools: mine });
  const { pid } = engine;
  await until(async () => (await engine.poll()).hashrate10s > 0, 'mining');
  assert.equal(engine.activeTag, 'user');
  assert.equal(engine.threads, 2);
  if (process.platform === 'linux') {
    const name = fs.readFileSync(`/proc/${engine.guard.pid}/comm`, 'utf8').trim();
    assert.equal(name, 'xmrig-guard', 'EZMinerを名前でまとめて強制終了しても、見張り役は残る');
  }

  await engine.pause();
  assert.equal((await engine.poll()).paused, true);
  await engine.resume();
  assert.equal((await engine.poll()).paused, false);
  await engine.setThreads(1);
  assert.equal(engine.threads, 1);

  const exits = [];
  engine.on('exit', (info) => exits.push(info));
  engine.kill();
  assert.equal(engine.running, false);
  await until(() => !alive(pid), 'gone');
  assert.deepEqual(exits, [], '自分で止めたときは「突然終わった」扱いにしない');
});

test('誰のぶんを掘っているかは、つなぎ直しが終わってから切り替わる', options, async (t) => {
  const engine = createEngine(t);
  await engine.launch({ exePath, mode: 'mine', threads: 1, pools: mine });
  await until(async () => (await engine.poll()).connected, 'connected');
  await engine.setPools(dev, 'dev');
  await engine.poll();
  assert.equal(engine.activeTag, null, '切り替え中は、どちらのぶんとも言わない');
  await until(async () => (await engine.poll(), engine.activeTag === 'dev'), 'dev');
  await engine.setPools(mine, 'user');
  await until(async () => (await engine.poll(), engine.activeTag === 'user'), 'user');
});

test('つなぎ先と負荷の変更が重なっても、どちらも残る', options, async (t) => {
  const engine = createEngine(t);
  await engine.launch({ exePath, mode: 'mine', threads: 4, pools: dev, tag: 'dev' });
  await until(async () => (await engine.poll()).connected, 'connected');
  await Promise.all([engine.setPools(mine, 'user'), engine.setThreads(2)]);
  const actual = await readConfig(engine);
  assert.equal(actual.pools[0].user, mine[0].user, '負荷を変えたせいで、開発者のぶんに戻ったりしない');
  assert.equal(actual.cpu['*'].threads, 2);
});

test('再開と休憩の指示が重なったら、あとから出したほうになる', options, async (t) => {
  const engine = createEngine(t);
  await engine.launch({ exePath, mode: 'mine', threads: 1, pools: dev, tag: 'dev' });
  await until(async () => (await engine.poll()).connected, 'connected');
  await Promise.all([engine.setPools(mine, 'user'), engine.resume(), engine.pause()]);
  assert.equal((await engine.poll()).paused, true);
});

test('止めた直後に始め直しても、設定ファイルが消えて失敗したりしない', options, async (t) => {
  const engine = createEngine(t);
  for (let i = 0; i < 5; i += 1) {
    await engine.launch({ exePath, mode: 'mine', threads: 1, pools: mine });
    await until(async () => (await engine.poll()).responding, `ready ${i}`);
    engine.kill();
  }
});

test('エンジンが突然終わったら、知らせが来る', options, async (t) => {
  const engine = createEngine(t);
  await engine.launch({ exePath, mode: 'mine', threads: 1, pools: mine });
  const exited = new Promise((resolve) => engine.once('exit', resolve));
  process.kill(engine.pid, 'SIGKILL');
  assert.equal((await exited).expected, false);
  assert.equal(engine.running, false);
});

test('実行ファイルがなければ、理由つきで失敗する', options, async (t) => {
  const engine = createEngine(t);
  await assert.rejects(engine.launch({ exePath: '/nonexistent/xmrig', mode: 'mine', threads: 1, pools: mine }), {
    code: 'ENOENT',
  });
  assert.equal(engine.running, false);
});

test('起動している途中で止めても、あとから動き出さない', options, async (t) => {
  const engine = createEngine(t);
  const launching = engine.launch({ exePath, mode: 'mine', threads: 1, pools: mine });
  engine.kill();
  await assert.rejects(launching);
  assert.equal(engine.running, false);
});

test('EZMinerが強制終了しても、採掘エンジンは残らない', options, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezminer-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // 別プロセスでエンジンを起動させ、そのプロセスを強制終了する
  const script = `
    import { XmrigEngine } from ${JSON.stringify(new URL('../src/pc/engine.js', import.meta.url).href)};
    const engine = new XmrigEngine({ runDir: ${JSON.stringify(dir)}, guardPath: ${JSON.stringify(guardPath)}, nodePath: process.execPath });
    await engine.launch({ exePath: ${JSON.stringify(exePath)}, mode: 'mine', threads: 1, pools: [{ url: 'x:1', user: 'x' }] });
    console.log(engine.pid);
    setInterval(() => {}, 1000);
  `;
  const parent = spawn(process.execPath, ['--input-type=module', '-e', script], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const pid = Number(await new Promise((resolve) => parent.stdout.once('data', (data) => resolve(String(data)))));
  assert.equal(alive(pid), true);
  parent.kill('SIGKILL');
  await until(() => !alive(pid), 'engine gone');
});

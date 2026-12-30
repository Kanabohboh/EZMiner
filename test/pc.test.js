import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildPoolEntries } from '../src/core/pools.js';
import { AT_LOGIN_FLAG, linuxEntry, openedAtLogin } from '../src/pc/autostart.js';
import { detectLaptop } from '../src/pc/sensors.js';
import { Store } from '../src/pc/store.js';
import { parseLibreHardwareMonitor, parseThermalZone, readLinuxTemperature } from '../src/pc/temperature.js';
import { buildXmrigConfig } from '../src/pc/xmrig-config.js';
import { DOGE_ADDRESS, XMR_ADDRESS } from './helpers.js';

const temporary = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezminer-pc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// ---- 採掘エンジンに渡す設定 ----

test('採掘エンジンは、隠れず、このPCの中からしか操作できず、負荷の上限を守る設定で動かす', () => {
  const pools = buildPoolEntries({ pool: 'unmineable', coin: 'DOGE', address: DOGE_ADDRESS, worker: 'ezminer' });
  const config = buildXmrigConfig({ mode: 'mine', threads: 4, pools, port: 12345, token: 'secret' });
  assert.equal(config.background, false);
  assert.deepEqual(config.http, {
    enabled: true,
    host: '127.0.0.1',
    port: 12345,
    'access-token': 'secret',
    restricted: false,
  });
  assert.deepEqual([config.cpu['*'].threads, config.randomx.init, config.cpu.priority], [4, 4, 0]);
  assert.deepEqual(
    [config.randomx.wrmsr, config.randomx.rdmsr, config.opencl, config.cuda],
    [false, false, false, false],
  );
  assert.equal(config.pools[0].user, `DOGE:${DOGE_ADDRESS}.ezminer`);
  assert.equal(config.pools[0].tls, true);
});

test('速さを測るときは、どのプールにもつながない', () => {
  const config = buildXmrigConfig({ mode: 'measure', threads: 4, pools: [{ url: 'x' }], port: 1, token: 't' });
  assert.equal(config.pools, undefined);
  assert.equal(config.benchmark.submit, false);
});

test('プールごとの名乗り方', () => {
  const [kryptex] = buildPoolEntries({ pool: 'kryptex', coin: 'XMR', address: XMR_ADDRESS, worker: 'pc1' });
  assert.equal(kryptex.user, `${XMR_ADDRESS}/pc1`);
  const [custom] = buildPoolEntries({
    pool: 'custom',
    custom: { url: 'pool.example.com:443', user: 'me', pass: '', tls: true },
  });
  assert.deepEqual([custom.url, custom.user, custom.pass, custom.tls], ['pool.example.com:443', 'me', 'x', true]);
  assert.throws(() => buildPoolEntries({ pool: 'kryptex', coin: 'DOGE', address: 'x' }), /unsupported coin/);
});

// ---- 温度 ----

test('Linux: CPUの温度だけを読み、いちばん高い値を使う', (t) => {
  const root = temporary(t);
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  assert.equal(readLinuxTemperature(root), null);
  write('hwmon/hwmon0/name', 'nvme\n');
  write('hwmon/hwmon0/temp1_input', '91000\n');
  assert.equal(readLinuxTemperature(root), null, 'SSDの温度は使わない');
  write('thermal/thermal_zone0/type', 'x86_pkg_temp\n');
  write('thermal/thermal_zone0/temp', '48000\n');
  assert.equal(readLinuxTemperature(root), 48);
  write('hwmon/hwmon1/name', 'coretemp\n');
  write('hwmon/hwmon1/temp1_input', '61000\n');
  write('hwmon/hwmon1/temp2_input', '64500\n');
  write('hwmon/hwmon1/temp3_input', '-40000\n');
  assert.equal(readLinuxTemperature(root), 64.5);
});

test('Windows: LibreHardwareMonitorのデータから、CPUの温度を取り出す', () => {
  const sensor = (Text, Value, extra = {}) => ({ Text, Value, Children: [], ...extra });
  const tree = {
    Text: 'Sensor',
    Children: [
      {
        Text: 'PC',
        Children: [
          {
            Text: 'AMD Ryzen 5 5600X',
            ImageURL: 'images_icon/cpu.png',
            Children: [
              {
                Text: 'Temperatures',
                Children: [
                  sensor('Core (Tctl/Tdie)', '63.4 °C', { Type: 'Temperature' }),
                  sensor('Core Max Distance to TjMax', '95.0 °C'),
                  sensor('CCD1', '58,5 °C'),
                ],
              },
              { Text: 'Load', Children: [sensor('CPU Total', '99.0 %', { Type: 'Load' })] },
            ],
          },
          {
            Text: 'GPU',
            ImageURL: 'images_icon/nvidia.png',
            Children: [sensor('GPU Core', '88.0 °C', { Type: 'Temperature' })],
          },
        ],
      },
    ],
  };
  assert.equal(parseLibreHardwareMonitor(tree), 63.4);
  assert.equal(parseLibreHardwareMonitor({}), null);
});

test('Windows: 標準の温度センサーの値（絶対温度）を℃にする。変な値は使わない', () => {
  assert.equal(Math.round(parseThermalZone('330') * 10) / 10, 56.9);
  for (const strange of ['', '0', '273', 'abc', '9999']) assert.equal(parseThermalZone(strange), null, strange);
});

test('電池があるかどうかで、ノートPCと分かる（Linux）', (t) => {
  const root = temporary(t);
  assert.equal(detectLaptop('linux', root), false);
  fs.mkdirSync(path.join(root, 'BAT0'));
  assert.equal(detectLaptop('linux', root), true);
  assert.equal(detectLaptop('win32', root), false, '分からないときは言い切らない');
});

// ---- 保存 ----

test('設定と記録は、閉じて開き直しても残る', (t) => {
  const dir = temporary(t);
  const store = new Store(dir);
  store.updateSettings({ power: { yenPerKwh: 27.5 } });
  store.state.firstMinedAt = 123;
  store.saveState();
  store.appendFeeLog({ at: 1, seconds: 60 });
  store.appendFeeLog({ at: 2, seconds: 60 });

  const again = new Store(dir);
  assert.equal(again.settings.power.yenPerKwh, 27.5);
  assert.equal(again.state.firstMinedAt, 123);
  assert.deepEqual(
    again.readFeeLog().map(({ at }) => at),
    [2, 1],
  );
  assert.deepEqual(again.recovered, []);
});

test('保存ファイルが壊れていたら、脇によけて初期値で始め、そのことを知らせる', (t) => {
  const dir = temporary(t);
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"power": {');
  fs.writeFileSync(path.join(dir, 'state.json'), '[]');
  const store = new Store(dir);
  assert.deepEqual(store.recovered, ['settings.json', 'state.json']);
  assert.equal(store.settings.power.yenPerKwh, 31);
  assert.equal(fs.existsSync(path.join(dir, 'settings.json.broken')), true);
});

test('手数料の記録は、書きかけの行があっても残りを読める', (t) => {
  const dir = temporary(t);
  const store = new Store(dir);
  assert.deepEqual(store.readFeeLog(), []);
  store.appendFeeLog({ at: 1 });
  fs.appendFileSync(path.join(dir, 'fee-log.jsonl'), '{"at": 2, "sec');
  assert.deepEqual(store.readFeeLog(), [{ at: 1 }]);
});

// ---- 自動起動 ----

test('Linuxの自動起動ファイルは、空白や記号のあるパスでも正しく書ける', () => {
  const entry = linuxEntry({ path: '/home/me/My "Apps"/EZMiner.AppImage', args: [AT_LOGIN_FLAG] });
  assert.match(entry, /^Exec="\/home\/me\/My \\"Apps\\"\/EZMiner\.AppImage" "--at-login"$/m);
});

test('自分で開いたときと、ログイン時に開いたときを区別できる', () => {
  const app = { getLoginItemSettings: () => ({ wasOpenedAtLogin: false }) };
  assert.equal(openedAtLogin(app, ['ezminer']), false);
  assert.equal(openedAtLogin(app, ['ezminer', AT_LOGIN_FLAG]), true);
});

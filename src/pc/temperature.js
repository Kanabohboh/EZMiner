// CPU温度の読み取り。
//
//   Linux    カーネルが公開している値を読む
//   Windows  LibreHardwareMonitor が動いていればその値。なければWindowsの温度センサー（参考値）
//   macOS    温度の数字は管理者権限がないと読めないので、OSの「熱い」合図を使う（sensors.js）
//
// 読めないときは null を返す。推測で数字を作ることはしない。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const LHM_URL = 'http://127.0.0.1:8085/data.json';
const LHM_RETRY_MS = 60_000;

/** 読み取りの窓口。update() を数秒おきに呼び、value を見る */
export class TemperatureReader {
  constructor({ platform = process.platform, sysRoot = '/sys/class', lhmUrl = LHM_URL } = {}) {
    this.platform = platform;
    this.sysRoot = sysRoot;
    this.lhmUrl = lhmUrl;
    this.value = null;
    this.source = null; // 'linux' | 'lhm' | 'windows-zone'
    this.lhmRetryAt = 0;
    this.zone = null;
  }

  async update(now = Date.now()) {
    if (this.platform === 'linux') {
      this.#set(readLinuxTemperature(this.sysRoot), 'linux');
      return;
    }
    if (this.platform !== 'win32') return;

    if (now >= this.lhmRetryAt) {
      const value = await fetchLibreHardwareMonitor(this.lhmUrl);
      if (value !== null) {
        this.#set(value, 'lhm');
        this.#stopZone();
        return;
      }
      this.lhmRetryAt = now + LHM_RETRY_MS;
    }
    this.zone ??= new WindowsThermalZone();
    this.#set(this.zone.value, 'windows-zone');
  }

  /** 採掘していないときは、裏で何も動かさない */
  stop() {
    this.#stopZone();
    this.lhmRetryAt = 0;
    this.#set(null, null);
  }

  #stopZone() {
    this.zone?.stop();
    this.zone = null;
  }

  #set(value, source) {
    this.value = plausible(value) ? Math.round(value * 10) / 10 : null;
    this.source = this.value === null ? null : source;
  }
}

function plausible(value) {
  return Number.isFinite(value) && value > 0 && value < 130;
}

const CPU_CHIPS = ['coretemp', 'k10temp', 'zenpower', 'cpu_thermal', 'cpu-thermal', 'soc_thermal'];
const CPU_ZONES = ['x86_pkg_temp', 'cpu-thermal', 'cpu_thermal', 'soc-thermal'];

/** /sys/class の中から、CPUの温度のいちばん高い値を返す */
export function readLinuxTemperature(sysRoot) {
  const values = [];
  for (const dir of list(path.join(sysRoot, 'hwmon'))) {
    if (!CPU_CHIPS.includes(readText(path.join(dir, 'name')))) continue;
    for (const file of list(dir)) {
      if (/\/temp\d+_input$/.test(file.replaceAll('\\', '/'))) values.push(Number(readText(file)) / 1000);
    }
  }
  if (values.length === 0) {
    for (const dir of list(path.join(sysRoot, 'thermal'))) {
      if (CPU_ZONES.includes(readText(path.join(dir, 'type'))))
        values.push(Number(readText(path.join(dir, 'temp'))) / 1000);
    }
  }
  const usable = values.filter(plausible);
  return usable.length > 0 ? Math.max(...usable) : null;
}

function list(dir) {
  try {
    return fs.readdirSync(dir).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
}

/** LibreHardwareMonitorの data.json から、CPUの温度のいちばん高い値を取り出す */
export function parseLibreHardwareMonitor(json) {
  const values = [];
  const visit = (node, insideCpu) => {
    if (!node || typeof node !== 'object') return;
    const cpu =
      insideCpu || /^\/(amd|intel)?cpu\//.test(node.HardwareId ?? '') || /\/cpu\.png$/.test(node.ImageURL ?? '');
    const isTemperature = node.Type === 'Temperature' || /°C\s*$/.test(node.Value ?? '');
    // 「あと何度で上限か」という項目も温度として並んでいるので除く
    if (cpu && isTemperature && !/distance/i.test(node.Text ?? '')) {
      const raw =
        typeof node.RawValue === 'number' ? node.RawValue : Number.parseFloat(String(node.Value).replace(',', '.'));
      if (plausible(raw)) values.push(raw);
    }
    for (const child of node.Children ?? []) visit(child, cpu);
  };
  visit(json, false);
  return values.length > 0 ? Math.max(...values) : null;
}

function fetchLibreHardwareMonitor(url) {
  return new Promise((resolve) => {
    const request = http.get(url, { agent: false, timeout: 800 }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', () => resolve(null));
      response.on('end', () => {
        try {
          resolve(parseLibreHardwareMonitor(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
        } catch {
          resolve(null);
        }
      });
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(null));
  });
}

// Windowsに標準で入っている問い合わせだけを使う。10秒おきに1回、10分で自分から終わる
// （EZMinerが急に消えても残り続けないように）。
const ZONE_SCRIPT = [
  'for ($i = 0; $i -lt 60; $i++) {',
  '  try {',
  '    $t = (Get-CimInstance -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop |',
  '      Measure-Object -Property Temperature -Maximum).Maximum',
  '    [Console]::WriteLine("T=$t")',
  '  } catch { [Console]::WriteLine("T=") }',
  '  Start-Sleep -Seconds 10',
  '}',
].join('\n');

/** Windowsの温度センサー。機種によっては値が動かなかったり、CPU以外の温度だったりする */
class WindowsThermalZone {
  constructor() {
    this.value = null;
    this.failures = 0;
    this.#launch();
  }

  #launch() {
    const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ZONE_SCRIPT], {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    this.child = child;
    const startedAt = Date.now();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      for (const match of text.matchAll(/T=(\d*)/g)) {
        this.value = parseThermalZone(match[1]);
        this.failures = this.value === null ? this.failures + 1 : 0;
      }
      if (this.failures >= 3) this.stop(); // このPCでは読めない
    });
    child.on('error', () => this.stop());
    child.on('exit', () => {
      if (this.child !== child) return;
      // すぐ終わってしまうPCで、何度も立ち上げ直さない
      if (Date.now() - startedAt > 60_000) this.#launch();
      else this.stop();
    });
  }

  stop() {
    const { child } = this;
    this.child = null;
    this.value = null;
    child?.kill();
  }
}

/** 絶対温度(K)の文字列 → ℃ */
export function parseThermalZone(text) {
  const kelvin = Number(text);
  if (!text || !Number.isFinite(kelvin)) return null;
  const celsius = kelvin - 273.15;
  return plausible(celsius) ? celsius : null;
}

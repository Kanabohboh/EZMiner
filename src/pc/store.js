// 設定と記録の保存。すべてこのPCの中のファイルで、どこにも送らない。
//   settings.json   設定
//   state.json      使い始めた日、これまでの合計、手数料メーターなど
//   fee-log.jsonl   開発者のぶんを掘った記録（1行に1回ぶん）

import fs from 'node:fs';
import path from 'node:path';
import { loadSettings, updateSettings } from '../core/settings.js';

const EMPTY_STATE = {
  tutorial: { doneAt: null, runs: 0 },
  consent: null, // { version, at }
  powerCheckedAt: null, // 電気代の単価を確認した日時
  firstMinedAt: null, // 最初に採掘が始まった日時。手数料の「使い始め」
  interruptedAt: null, // 掘っている途中で終わったときの印
  meter: { owedSeconds: 0, userSeconds: 0, devSeconds: 0 },
  totals: { kwh: 0, powerYen: 0, revenueYen: 0 },
  lastMeasure: null, // { hashrate, threads, at }
  engineInfo: null, // { l3Bytes, cpuName }
  sessions: [],
  daily: [], // 毎日の損益 { date, seconds, revenueYen, powerYen, kwh }
  lastAlertAt: null,
  lastAlert: null,
  seenBattery: false,
};

export class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.recovered = []; // 壊れていて初期値に戻したファイル
    this.settings = loadSettings(this.#read('settings.json'));
    this.state = mergeState(this.#read('state.json'));
  }

  updateSettings(patch) {
    this.settings = updateSettings(this.settings, patch);
    this.#write('settings.json', this.settings);
    return this.settings;
  }

  saveState() {
    this.#write('state.json', this.state);
  }

  appendFeeLog(entry) {
    fs.appendFileSync(path.join(this.dir, 'fee-log.jsonl'), `${JSON.stringify(entry)}\n`);
  }

  /** 新しい順に最大 limit 件 */
  readFeeLog(limit = 200) {
    let text;
    try {
      text = fs.readFileSync(path.join(this.dir, 'fee-log.jsonl'), 'utf8');
    } catch {
      return [];
    }
    const entries = [];
    for (const line of text.trim().split('\n').slice(-limit)) {
      try {
        entries.push(JSON.parse(line));
      } catch {
        // 書きかけで途切れた行は飛ばす
      }
    }
    return entries.reverse();
  }

  #read(name) {
    const file = path.join(this.dir, name);
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      return {};
    }
    try {
      const value = JSON.parse(text);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      // 下で脇によける
    }
    fs.renameSync(file, `${file}.broken`);
    this.recovered.push(name);
    return {};
  }

  /** 書いている途中で電源が落ちても壊れないように、別名で書いてから入れ替える */
  #write(name, value) {
    const file = path.join(this.dir, name);
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, file);
  }
}

function mergeState(saved) {
  const state = structuredClone(EMPTY_STATE);
  for (const key of Object.keys(state)) {
    const value = saved[key];
    if (value === undefined || value === null) continue;
    const initial = state[key];
    if (Array.isArray(initial)) {
      if (Array.isArray(value)) state[key] = value;
    } else if (initial && typeof initial === 'object') {
      if (typeof value === 'object') state[key] = { ...initial, ...value };
    } else {
      state[key] = value;
    }
  }
  return state;
}

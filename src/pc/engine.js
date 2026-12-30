// 採掘エンジン(XMRig)の起動・停止・操作。
// XMRigとのやりとりは、このPCの中だけで開く操作用の窓口(HTTP API)で行う。

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { buildXmrigConfig } from './xmrig-config.js';

const CONTROL = '@ezminer ';
const CONFIG_FILE = 'config.json';
const LOG_LINES = 400;
const REQUEST_TIMEOUT_MS = 1500;

/**
 * イベント:
 *   'exit' ({ expected, code, signal, error })  XMRigが終わった
 *   'log'  (line)                               XMRigの出力
 */
export class XmrigEngine extends EventEmitter {
  /**
   * runDir     設定ファイルを置く作業フォルダ
   * guardPath  見張り役(guard.cjs)のパス
   * nodePath   見張り役を動かす実行ファイル（Electron自身をNodeとして使う）
   */
  constructor({ runDir, guardPath, nodePath, nodeEnv = {} }) {
    super();
    this.runDir = runDir;
    this.guardPath = guardPath;
    this.nodePath = nodePath;
    this.nodeEnv = nodeEnv;
    this.log = [];
    this.generation = 0;
    this.cleanup = Promise.resolve();
    this.#clear();
  }

  #clear() {
    this.guard = null;
    this.pid = null;
    this.config = null;
    this.endpoint = null;
    this.expectedTag = null;
    this.switchedAt = 0;
    this.activeTag = null;
    this.donating = false;
    this.queue = Promise.resolve();
    this.status = emptyStatus();
  }

  get running() {
    return this.guard !== null;
  }

  /**
   * XMRigを起動する。プロセスが立ち上がったら解決する（採掘が始まるのはそのあと）。
   * tag: いまの接続先が誰のぶんか ('user' | 'dev')
   */
  async launch({ exePath, mode, threads, pools, tag = 'user' }) {
    if (this.guard) throw new Error('engine is already running');
    this.generation += 1;
    const { generation } = this;
    await this.cleanup; // 前回の片付けが、これから書く設定ファイルを消してしまわないように
    const port = await freePort();
    const token = randomBytes(24).toString('hex');
    const config = buildXmrigConfig({ mode, threads, pools, port, token });
    await fs.promises.mkdir(this.runDir, { recursive: true });
    await fs.promises.writeFile(path.join(this.runDir, CONFIG_FILE), JSON.stringify(config, null, 2), {
      mode: 0o600,
    });
    // 準備しているあいだに kill() が呼ばれていたら、起動しない
    if (generation !== this.generation) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });

    const guard = spawn(this.nodePath, [this.guardPath, exePath, CONFIG_FILE], {
      cwd: this.runDir,
      env: { ...process.env, ...this.nodeEnv },
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    this.#clear();
    this.guard = guard;
    this.config = config;
    this.endpoint = { port, token };
    this.expectedTag = tag;
    this.switchedAt = performance.now();
    this.expectedExit = false;
    guard.stdin.on('error', () => {});

    return new Promise((resolve, reject) => {
      let settled = false;
      let failure = null;
      let exitInfo = { code: null, signal: null };
      const settle = (action, value) => {
        if (settled) return;
        settled = true;
        action(value);
      };

      lines(guard.stdout, (line) => {
        if (!line.startsWith(CONTROL)) {
          this.#onLog(line);
          return;
        }
        const message = JSON.parse(line.slice(CONTROL.length));
        if (message.type === 'spawn') {
          if (this.guard !== guard) {
            killPid(message.pid); // 立ち上がる前に「とめる」が押されていた
            return;
          }
          this.pid = message.pid;
          settle(resolve);
        } else if (message.type === 'error') {
          failure = message;
        } else if (message.type === 'exit') {
          exitInfo = { code: message.code, signal: message.signal };
        }
      });

      guard.on('error', (error) => {
        failure = { code: error.code, message: error.message };
      });
      guard.on('close', () => {
        const mine = this.guard === guard;
        // 見張り役だけが先に消えた場合に備えて、XMRig本体も確実に止める
        if (mine && this.pid) killPid(this.pid);
        const expected = this.expectedExit || !mine;
        if (mine) this.#clear();
        settle(reject, Object.assign(new Error(failure?.message ?? 'engine exited'), { code: failure?.code }));
        if (mine) this.emit('exit', { expected, ...exitInfo, error: failure });
      });
    });
  }

  /** すぐ止める。片付けを待たずにプロセスを終わらせる */
  kill() {
    this.generation += 1;
    if (!this.guard) return;
    const { guard, pid } = this;
    this.expectedExit = true;
    this.#clear();
    if (pid) killPid(pid);
    guard.stdin.end(); // 見張り役にも伝える（起動直後でpidがまだ分からないときも、これで止まる）
    setTimeout(() => {
      try {
        guard.kill('SIGKILL');
      } catch {
        // すでに終わっている
      }
    }, 1000).unref?.();
    this.cleanup = fs.promises.rm(path.join(this.runDir, CONFIG_FILE), { force: true }).catch(() => {});
  }

  // ここから下の指示は、出した順に1つずつXMRigへ送る。XMRigの設定は丸ごと書き換える形なので、
  // 同時に送ると、負荷を変えたつもりがつなぎ先まで前に戻る、ということが起きる。

  /** 計算だけ止める（すぐ再開できる）。メモリは持ったまま */
  pause() {
    return this.#inOrder(() => this.#rpc('pause'));
  }

  resume() {
    return this.#inOrder(() => this.#rpc('resume'));
  }

  /**
   * 接続先を切り替える。計算の準備データはそのまま使い回されるので、切り替えは数秒で済む。
   * 失敗したときは、XMRigに届いたかどうか分からない。呼んだ側で kill() して立ち上げ直すこと。
   */
  setPools(pools, tag) {
    return this.#inOrder(async () => {
      if (!samePools(pools, this.config.pools)) {
        this.expectedTag = null; // 返事が来るまでは、誰のぶんとも言わない
        this.activeTag = null;
        this.switchedAt = performance.now();
        await this.#putConfig({ ...this.config, pools });
      }
      this.expectedTag = tag; // 行き先が同じなら、つなぎ直しは起きない
    });
  }

  setThreads(threads) {
    return this.#inOrder(() => {
      const cpu = { ...this.config.cpu, '*': { ...this.config.cpu['*'], threads } };
      return this.#putConfig({ ...this.config, cpu });
    });
  }

  /** つなぎ先が、もう pools（tag のぶん）になっているか */
  isOn(pools, tag) {
    return this.expectedTag === tag && samePools(pools, this.config?.pools);
  }

  get threads() {
    return this.config?.cpu['*'].threads ?? 0;
  }

  #inOrder(work) {
    const { guard } = this;
    const result = this.queue.then(() => {
      if (!guard || this.guard !== guard) throw new Error('engine is not running');
      return work();
    });
    this.queue = result.catch(() => {}); // 1つ失敗しても、次の指示は送る
    return result;
  }

  /** いまの様子を聞く。答えがなければ前回の値のまま、responding を false にする */
  async poll() {
    if (!this.guard) return this.status;
    const guard = this.guard;
    try {
      const summary = await this.#request('GET', '/2/summary');
      if (this.guard !== guard) return this.status;
      const uptime = Number(summary.connection?.uptime_ms) || 0;
      const connected = uptime > 0;
      // 切り替えたあとにつながった接続なら、新しい接続先に切り替わったと分かる
      if (!connected) this.activeTag = null;
      else if (performance.now() - uptime >= this.switchedAt) this.activeTag = this.expectedTag;
      this.status = {
        responding: true,
        connected,
        paused: Boolean(summary.paused),
        poolHost: connected ? summary.connection.pool : null,
        tls: summary.connection?.tls ?? null,
        hashrate10s: numberOrNull(summary.hashrate?.total?.[0]),
        hashrate60s: numberOrNull(summary.hashrate?.total?.[1]),
        accepted: Number(summary.connection?.accepted) || 0,
        rejected: Number(summary.connection?.rejected) || 0,
        failures: Number(summary.connection?.failures) || 0,
        algo: summary.algo ?? null,
        version: summary.version ?? null,
        cpuName: summary.cpu?.brand?.trim() || null,
        l3Bytes: numberOrNull(summary.cpu?.l3),
      };
    } catch {
      if (this.guard === guard) this.status = { ...this.status, responding: false };
    }
    return this.status;
  }

  #onLog(raw) {
    const line = raw.replace(/\u001b\[[0-9;]*m/g, '').trimEnd();
    if (!line) return;
    if (line.includes('dev donate started')) this.donating = true;
    if (line.includes('dev donate finished')) this.donating = false;
    this.log.push(line);
    if (this.log.length > LOG_LINES) this.log.shift();
    this.emit('log', line);
  }

  async #putConfig(config) {
    const { guard } = this;
    await this.#request('PUT', '/1/config', config);
    if (this.guard !== guard) throw new Error('engine is not running');
    this.config = config;
  }

  async #rpc(method) {
    await this.#request('POST', '/json_rpc', { jsonrpc: '2.0', id: 1, method });
  }

  #request(method, pathname, body) {
    const { port, token } = this.endpoint;
    const payload = body === undefined ? null : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const request = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: pathname,
          agent: false,
          // XMRig 6.27は /json_rpc に同じ応答を2回続けて返す。Nodeの標準の読み取りは
          // それをエラーにするので、このPC内のやりとりに限ってゆるく読む
          insecureHTTPParser: true,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(payload === null
              ? {}
              : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
          },
        },
        (response) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('error', reject);
          response.on('end', () => {
            if (response.statusCode < 200 || response.statusCode >= 300) {
              reject(new Error(`engine answered ${response.statusCode}`));
              return;
            }
            const text = Buffer.concat(chunks).toString('utf8');
            try {
              resolve(text ? JSON.parse(text) : null);
            } catch (error) {
              reject(error);
            }
          });
        },
      );
      request.setTimeout(REQUEST_TIMEOUT_MS, () => request.destroy(new Error('engine timeout')));
      request.on('error', reject);
      if (payload !== null) request.write(payload);
      request.end();
    });
  }
}

function emptyStatus() {
  return {
    responding: false,
    connected: false,
    paused: false,
    poolHost: null,
    tls: null,
    hashrate10s: null,
    hashrate60s: null,
    accepted: 0,
    rejected: 0,
    failures: 0,
    algo: null,
    version: null,
    cpuName: null,
    l3Bytes: null,
  };
}

function samePools(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function killPid(pid) {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // すでに終わっている
  }
}

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function lines(stream, onLine) {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (text) => {
    const parts = (rest + text).split(/\r?\n/);
    rest = parts.pop();
    for (const part of parts) onLine(part);
  });
  stream.on('end', () => {
    if (rest) onLine(rest);
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

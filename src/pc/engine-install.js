// 採掘エンジン(XMRig)の入手と確認。
// 利用者が「ダウンロードする」を押したときだけ、公式のGitHubから取ってくる。

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { extractFile } from './archive.js';
import { ENGINE, engineAsset } from './engine-release.js';

export class EngineInstaller {
  /**
   * dir    置き場所（この下に版ごとのフォルダを作る）
   * fetch  ダウンロードに使う関数（標準のfetchと同じ形）
   */
  constructor({ dir, fetch, asset = engineAsset() }) {
    this.dir = path.join(dir, ENGINE.version);
    this.fetch = fetch;
    this.asset = asset;
    this.verified = null; // 確認ずみのファイルの更新時刻とサイズ
    this.abort = null;
  }

  /** ダウンロード前に見せる情報 */
  info() {
    return {
      name: ENGINE.name,
      version: ENGINE.version,
      license: ENGINE.license,
      homepage: ENGINE.homepage,
      supported: this.asset !== null,
      file: this.asset?.file ?? null,
      size: this.asset?.size ?? null,
      sha256: this.asset?.sha256 ?? null,
      url: this.asset ? ENGINE.baseUrl + this.asset.file : null,
    };
  }

  get exePath() {
    return this.asset ? path.join(this.dir, this.asset.exe) : null;
  }

  /** 使える状態ならパスを、なければ null を返す。中身がすり替わっていないかも確かめる */
  async locate() {
    if (!this.exePath) return null;
    let stat;
    try {
      stat = await fs.promises.stat(this.exePath);
    } catch {
      this.verified = null;
      return null;
    }
    const mark = `${stat.mtimeMs}:${stat.size}`;
    if (this.verified === mark) return this.exePath;
    const contents = await fs.promises.readFile(this.exePath);
    if (sha256(contents) !== this.asset.exeSha256) return null;
    this.verified = mark;
    return this.exePath;
  }

  get downloading() {
    return this.abort !== null;
  }

  /** onProgress(0〜1) を呼びながらダウンロードして、指紋を照合してから置く */
  async install(onProgress = () => {}) {
    if (!this.asset) throw installError('unsupported');
    if (this.abort) throw installError('busy');
    this.abort = new AbortController();
    const { signal } = this.abort;
    try {
      const archive = await this.#download(signal, onProgress);
      signal.throwIfAborted();
      if (sha256(archive) !== this.asset.sha256) throw installError('hash-mismatch');
      const exe = extractFile(archive, this.asset.file, this.asset.exe);
      if (sha256(exe) !== this.asset.exeSha256) throw installError('hash-mismatch');

      await fs.promises.mkdir(this.dir, { recursive: true });
      const temporary = `${this.exePath}.tmp`;
      await fs.promises.writeFile(temporary, exe, { mode: 0o755 });
      await fs.promises.rename(temporary, this.exePath);
      this.verified = null;
      // ウイルス対策ソフトは、置いた直後にファイルを消すことがある。残っているか確かめる
      if (!(await this.locate())) throw installError('removed');
      return this.exePath;
    } catch (error) {
      if (signal.aborted) throw installError('cancelled');
      if (error.installCode) throw error;
      if (error.code === 'EPERM' || error.code === 'EACCES' || error.code === 'EBUSY')
        throw installError('removed', error);
      throw installError('network', error);
    } finally {
      this.abort = null;
    }
  }

  cancel() {
    this.abort?.abort();
  }

  async #download(signal, onProgress) {
    const response = await this.fetch(ENGINE.baseUrl + this.asset.file, { signal });
    if (!response.ok || !response.body) throw installError('network', new Error(`HTTP ${response.status}`));
    const chunks = [];
    let received = 0;
    for await (const chunk of response.body) {
      signal.throwIfAborted();
      received += chunk.length;
      if (received > this.asset.size) throw installError('hash-mismatch'); // 大きすぎるものは受け取らない
      chunks.push(chunk);
      onProgress(received / this.asset.size);
    }
    return Buffer.concat(chunks);
  }
}

function installError(installCode, cause) {
  return Object.assign(new Error(installCode), { installCode, cause });
}

function sha256(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

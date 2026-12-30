import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { extractFile } from '../src/pc/archive.js';
import { EngineInstaller } from '../src/pc/engine-install.js';
import { ALL_ASSETS, ENGINE } from '../src/pc/engine-release.js';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const EXE = Buffer.from('採掘エンジンのつもりの中身 '.repeat(200));
const DRIVER = Buffer.from('driver');

const temporary = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ezminer-engine-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

function tarGz(files) {
  const blocks = files.flatMap(([name, data]) => {
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    header.write('0', 156);
    return [header, data, Buffer.alloc((512 - (data.length % 512)) % 512)];
  });
  return zlib.gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

function zip(files) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, data, stored] of files) {
    const body = stored ? data : zlib.deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(stored ? 0 : 8, 10);
    entry.writeUInt32LE(zlib.crc32(data), 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, Buffer.from(name), body);
    directory.push(entry, Buffer.from(name));
    offset += 30 + name.length + body.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, list, end]);
}

test('zipとtar.gzから、必要な1ファイルだけを取り出す', () => {
  const zipped = zip([
    ['xmrig-1/WinRing0x64.sys', DRIVER, true],
    ['xmrig-1/xmrig.exe', EXE],
  ]);
  assert.deepEqual(extractFile(zipped, 'a.zip', 'xmrig.exe'), EXE);
  assert.deepEqual(
    extractFile(
      tarGz([
        ['xmrig-1/config.json', DRIVER],
        ['xmrig-1/xmrig', EXE],
      ]),
      'a.tar.gz',
      'xmrig',
    ),
    EXE,
  );
  assert.throws(() => extractFile(zipped, 'a.zip', 'xmrig'), /was not found/);
});

test('壊れた配布ファイルは、取り出さずに例外にする', () => {
  const zipped = zip([['xmrig.exe', EXE, true]]);
  zipped[60] ^= 1;
  assert.throws(() => extractFile(zipped, 'a.zip', 'xmrig.exe'), /broken zip/);
  assert.throws(() => extractFile(Buffer.from('これはzipではない'), 'a.zip', 'xmrig.exe'));
  assert.throws(() => extractFile(Buffer.from('これはtar.gzではない'), 'a.tar.gz', 'xmrig'));
});

/** 小さな偽の配布ファイルで、ダウンロードから配置までを試す */
function createInstaller(
  t,
  { archive = tarGz([['xmrig-1/xmrig', EXE]]), served = archive, status = 200, asset = {} } = {},
) {
  const requests = [];
  const installer = new EngineInstaller({
    dir: temporary(t),
    asset: {
      file: 'xmrig-test.tar.gz',
      exe: 'xmrig',
      size: archive.length,
      sha256: sha256(archive),
      exeSha256: sha256(EXE),
      ...asset,
    },
    fetch: async (url, { signal }) => {
      requests.push(url);
      signal.throwIfAborted();
      return new Response(served, { status });
    },
  });
  return { installer, requests };
}

test('公式のURLから取り、指紋が合ったときだけ置く', async (t) => {
  const { installer, requests } = createInstaller(t);
  assert.equal(await installer.locate(), null);
  const progress = [];
  const exe = await installer.install((value) => progress.push(value));
  assert.equal(requests[0], `${ENGINE.baseUrl}xmrig-test.tar.gz`);
  assert.equal(progress.at(-1), 1);
  assert.deepEqual(fs.readFileSync(exe), EXE);
  assert.equal(await installer.locate(), exe);
  if (process.platform !== 'win32') assert.equal(fs.statSync(exe).mode & 0o111, 0o111);
});

test('置いたあとに中身が変わっていたら、使わない', async (t) => {
  const { installer } = createInstaller(t);
  const exe = await installer.install();
  fs.appendFileSync(exe, 'x');
  assert.equal(await installer.locate(), null);
});

test('失敗したときは、理由を返して何も置かない', async (t) => {
  const good = tarGz([['xmrig-1/xmrig', EXE]]);
  const wrong = Buffer.from(good);
  wrong[20] ^= 1;
  const cases = [
    ['hash-mismatch', { archive: good, served: wrong }],
    ['hash-mismatch', { archive: good, served: Buffer.concat([good, Buffer.alloc(10)]) }],
    ['hash-mismatch', { asset: { exeSha256: '0'.repeat(64) } }],
    ['network', { status: 404 }],
  ];
  for (const [code, options] of cases) {
    const { installer } = createInstaller(t, options);
    await assert.rejects(installer.install(), { installCode: code });
    assert.equal(await installer.locate(), null);
    assert.equal(installer.downloading, false, '失敗のあとも、もう一度試せる');
  }
});

test('途中でやめられる。配布のないPCでは、はじめから使えないと分かる', async (t) => {
  const { installer } = createInstaller(t);
  const running = installer.install();
  installer.cancel();
  await assert.rejects(running, { installCode: 'cancelled' });

  const none = new EngineInstaller({ dir: temporary(t), asset: null, fetch: () => assert.fail('通信しない') });
  assert.equal(none.info().supported, false);
  assert.equal(await none.locate(), null);
  await assert.rejects(none.install(), { installCode: 'unsupported' });
});

test('配布ファイルの一覧は、公式GitHubの同じ版で、指紋がそろっている', () => {
  assert.equal(ENGINE.baseUrl, `https://github.com/xmrig/xmrig/releases/download/v${ENGINE.version}/`);
  for (const [target, asset] of Object.entries(ALL_ASSETS)) {
    assert.ok(asset.file.startsWith(`xmrig-${ENGINE.version}-`), target);
    assert.match(asset.sha256, /^[0-9a-f]{64}$/);
    assert.match(asset.exeSha256, /^[0-9a-f]{64}$/);
  }
});

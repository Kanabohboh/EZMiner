// 配布ファイル(zip / tar.gz)から、必要な1ファイルだけを取り出す。
// Windows版のXMRigにはカーネルドライバ(WinRing0x64.sys)も入っているが、
// EZMinerには必要ないので、取り出しもしない。

import zlib from 'node:zlib';

/** archive（Buffer）の中から、名前が fileName のファイルの中身を返す */
export function extractFile(archive, archiveName, fileName) {
  const contents = archiveName.endsWith('.zip') ? fromZip(archive, fileName) : fromTarGz(archive, fileName);
  if (!contents) throw new Error(`${fileName} was not found in ${archiveName}`);
  return contents;
}

function baseName(path) {
  return path.split('/').pop();
}

function fromTarGz(archive, fileName) {
  const tar = zlib.gunzipSync(archive);
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    const name = cString(header.subarray(0, 100));
    if (!name) break;
    const size = Number.parseInt(cString(header.subarray(124, 136)).trim() || '0', 8);
    const type = String.fromCharCode(header[156]);
    if (!Number.isFinite(size)) throw new Error('broken tar file');
    const start = offset + 512;
    if ((type === '0' || type === '\0') && baseName(name) === fileName) {
      if (start + size > tar.length) throw new Error('broken tar file');
      return Buffer.from(tar.subarray(start, start + size));
    }
    offset = start + Math.ceil(size / 512) * 512;
  }
  return null;
}

function cString(bytes) {
  const end = bytes.indexOf(0);
  return bytes.subarray(0, end === -1 ? bytes.length : end).toString('utf8');
}

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;

function fromZip(archive, fileName) {
  let end = archive.length - 22;
  while (end >= 0 && archive.readUInt32LE(end) !== END_OF_DIRECTORY) end -= 1;
  if (end < 0) throw new Error('broken zip file');

  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  for (let i = 0; i < count; i += 1) {
    if (archive.readUInt32LE(at) !== DIRECTORY_ENTRY) throw new Error('broken zip file');
    const method = archive.readUInt16LE(at + 10);
    const crc = archive.readUInt32LE(at + 16);
    const compressedSize = archive.readUInt32LE(at + 20);
    const size = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28);
    const extraLength = archive.readUInt16LE(at + 30);
    const commentLength = archive.readUInt16LE(at + 32);
    const localOffset = archive.readUInt32LE(at + 42);
    const name = archive.toString('utf8', at + 46, at + 46 + nameLength);

    if (baseName(name) === fileName) {
      if (archive.readUInt32LE(localOffset) !== LOCAL_HEADER) throw new Error('broken zip file');
      const start = localOffset + 30 + archive.readUInt16LE(localOffset + 26) + archive.readUInt16LE(localOffset + 28);
      const data = archive.subarray(start, start + compressedSize);
      let contents;
      if (method === 0) contents = Buffer.from(data);
      else if (method === 8) contents = zlib.inflateRawSync(data);
      else throw new Error('unsupported zip method');
      if (contents.length !== size || zlib.crc32(contents) !== crc) throw new Error('broken zip file');
      return contents;
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

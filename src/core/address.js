// 受け取りアドレスの打ち間違いチェックと、「秘密鍵を入れちゃった」の検出。
// すべてこのPCの中だけで計算する。どこにも送らない。

import { keccak256, sha256 } from './hashes.js';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

const RULES = {
  BTC: { versions: [0x00, 0x05], hrp: 'bc' },
  LTC: { versions: [0x30, 0x32, 0x05], hrp: 'ltc' },
  DOGE: { versions: [0x1e, 0x16], hrp: null },
};

/** WIF形式の秘密鍵のバージョン番号 (BTC, LTC, DOGE) */
const SECRET_VERSIONS = [0x80, 0xb0, 0x9e];

/**
 * 結果の kind:
 *   'ok'       正しい形
 *   'empty'    空
 *   'secret'   秘密鍵やリカバリーフレーズに見える。絶対に保存しない
 *   'other'    別の通貨のアドレスに見える (coin に通貨名)
 *   'invalid'  形式が合わない（打ち間違いか、新しい形式）
 */
export function checkAddress(coin, input) {
  const text = String(input ?? '').trim();
  if (!text) return { kind: 'empty' };
  if (looksLikeSecret(text)) return { kind: 'secret' };
  if (isValidFor(coin, text)) return { kind: 'ok' };
  for (const other of ['XMR', 'BTC', 'LTC', 'DOGE']) {
    if (other !== coin && isValidFor(other, text)) return { kind: 'other', coin: other };
  }
  return { kind: 'invalid' };
}

/** 秘密鍵・リカバリーフレーズ（ウォレットの復元に使う単語の並び）らしいか */
export function looksLikeSecret(input) {
  const text = String(input ?? '').trim();
  if (!text) return false;
  // 12〜25個の単語（英語でも日本語でも）
  const words = text.split(/[\s\u3000]+/);
  if (words.length >= 12 && words.every((word) => /^[\p{L}]+$/u.test(word))) return true;
  // 64桁の16進数
  if (/^(0x)?[0-9a-f]{64}$/i.test(text)) return true;
  // 拡張秘密鍵
  if (/^([xyzt]prv|Ltpv|Mtpv|dgpv)[1-9A-HJ-NP-Za-km-z]{50,}$/.test(text)) return true;
  // WIF形式の秘密鍵
  const decoded = decodeBase58Check(text);
  return Boolean(decoded && SECRET_VERSIONS.includes(decoded[0]) && (decoded.length === 33 || decoded.length === 34));
}

function isValidFor(coin, text) {
  if (coin === 'XMR') return isMoneroAddress(text);
  const rule = RULES[coin];
  if (!rule) return false;
  if (rule.hrp && text.toLowerCase().startsWith(`${rule.hrp}1`)) return isSegwitAddress(text, rule.hrp);
  const decoded = decodeBase58Check(text);
  return Boolean(decoded && decoded.length === 21 && rule.versions.includes(decoded[0]));
}

// --- BTC / LTC / DOGE の昔からある形式 (Base58Check) ---

function decodeBase58Check(text) {
  const bytes = decodeBase58(text);
  if (!bytes || bytes.length < 5) return null;
  const body = bytes.slice(0, -4);
  const checksum = sha256(sha256(body)).slice(0, 4);
  return sameBytes(checksum, bytes.slice(-4)) ? body : null;
}

function decodeBase58(text) {
  if (text.length > 120) return null;
  const bytes = [0];
  for (const char of text) {
    let carry = BASE58.indexOf(char);
    if (carry < 0) return null;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const char of text) {
    if (char !== '1') break;
    bytes.push(0);
  }
  // 先頭の余分な0を取り除いてから、正しい向きに直す
  const result = bytes.reverse();
  let leading = 0;
  for (const char of text) {
    if (char !== '1') break;
    leading += 1;
  }
  let start = 0;
  while (start < result.length && result[start] === 0) start += 1;
  return Uint8Array.from([...new Array(leading).fill(0), ...result.slice(start)]);
}

// --- BTC / LTC の新しい形式 (bech32, bech32m) ---

function isSegwitAddress(text, hrp) {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return false;
  const lower = text.toLowerCase();
  if (lower.length > 90) return false;
  const data = [...lower.slice(hrp.length + 1)].map((char) => BECH32.indexOf(char));
  if (data.length < 8 || data.includes(-1)) return false;
  const version = data[0];
  const expected = version === 0 ? 1 : 0x2bc830a3;
  if (version > 16 || bech32Polymod([...expandHrp(hrp), ...data]) !== expected) return false;
  const program = fiveToEight(data.slice(1, -6));
  if (!program || program.length < 2 || program.length > 40) return false;
  return version !== 0 || program.length === 20 || program.length === 32;
}

function expandHrp(hrp) {
  const codes = [...hrp].map((char) => char.charCodeAt(0));
  return [...codes.map((code) => code >> 5), 0, ...codes.map((code) => code & 31)];
}

function bech32Polymod(values) {
  const generator = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let checksum = 1;
  for (const value of values) {
    const high = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i += 1) {
      if ((high >>> i) & 1) checksum ^= generator[i];
    }
  }
  return checksum >>> 0;
}

function fiveToEight(values) {
  let buffer = 0;
  let bits = 0;
  const out = [];
  for (const value of values) {
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  return bits < 5 && buffer === 0 ? out : null;
}

// --- Monero ---

const MONERO_NETWORK_BYTES = [18, 19, 42]; // ふつう(4…) / 支払いID入り / サブアドレス(8…)
const MONERO_BLOCK_SIZES = [0, 2, 3, 5, 6, 7, 9, 10, 11]; // バイト数 → 文字数

function isMoneroAddress(text) {
  if (text.length !== 95 && text.length !== 106) return false;
  const bytes = decodeMoneroBase58(text);
  if (!bytes || !MONERO_NETWORK_BYTES.includes(bytes[0])) return false;
  const body = bytes.slice(0, -4);
  return sameBytes(keccak256(body).slice(0, 4), bytes.slice(-4));
}

function decodeMoneroBase58(text) {
  const out = [];
  for (let at = 0; at < text.length; at += 11) {
    const chunk = text.slice(at, at + 11);
    const size = MONERO_BLOCK_SIZES.indexOf(chunk.length);
    if (size < 1) return null;
    let number = 0n;
    for (const char of chunk) {
      const digit = BASE58.indexOf(char);
      if (digit < 0) return null;
      number = number * 58n + BigInt(digit);
    }
    if (number >= 1n << BigInt(size * 8)) return null;
    for (let i = size - 1; i >= 0; i -= 1) out.push(Number((number >> BigInt(i * 8)) & 0xffn));
  }
  return Uint8Array.from(out);
}

function sameBytes(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

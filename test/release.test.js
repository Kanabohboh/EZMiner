import assert from 'node:assert/strict';
import test from 'node:test';
import { checkRelease } from '../scripts/check-release.js';
import { DOGE_ADDRESS } from './helpers.js';

const base = {
  developer: {
    feeDestination: { pool: 'unmineable', coin: 'DOGE', address: DOGE_ADDRESS },
    repositoryUrl: 'https://github.com/me/ezminer',
  },
  packageJson: { version: '0.1.0', author: 'me' },
  license: 'Copyright (c) 2026 me',
  today: Date.parse('2027-01-10'),
};
const withAddress = (address, extra = {}) => ({
  ...base,
  ...extra,
  developer: { ...base.developer, feeDestination: { pool: 'unmineable', coin: 'DOGE', address } },
});

test('そろっていれば公開できる', () => {
  const { errors, warnings } = checkRelease({ ...base, tag: 'v0.1.0' });
  assert.deepEqual([errors, warnings], [[], []]);
});

test('受け取り先が空・打ち間違い・秘密鍵なら、公開を止める', () => {
  assert.match(checkRelease(withAddress('')).errors[0], /受け取り先.*空/);
  assert.deepEqual(checkRelease(withAddress('', { noFee: true })).errors, []);
  assert.match(checkRelease(withAddress(DOGE_ADDRESS.slice(0, -1))).errors[0], /形になっていません/);
  assert.match(checkRelease(withAddress('5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ')).errors[0], /秘密鍵/);
});

test('見本の名前のまま、またはタグとバージョンが違うなら、公開を止める', () => {
  assert.match(checkRelease({ ...base, license: 'Copyright (c) 2026 EZMiner developer' }).errors[0], /LICENSE/);
  assert.match(checkRelease({ ...base, tag: 'v0.2.0' }).errors[0], /合っていません/);
});

test('プールの情報が古くなったら、注意を出す', () => {
  assert.match(checkRelease({ ...base, today: Date.parse('2027-06-01') }).warnings[0], /pools\.js/);
});

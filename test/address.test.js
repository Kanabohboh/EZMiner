import assert from 'node:assert/strict';
import test from 'node:test';
import { checkAddress, looksLikeSecret } from '../src/core/address.js';
import { keccak256, sha256 } from '../src/core/hashes.js';
import { DOGE_ADDRESS, XMR_ADDRESS } from './helpers.js';

const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

// 広く知られている公開アドレスと、仕様書に載っている例
const VALID = {
  BTC: [
    '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa',
    '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy',
    'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
    'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
  ],
  LTC: ['LM2WMpR1Rp6j3Sa59cMXMs1SPzj9eXpGc1', 'ltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgmn4n9'],
  DOGE: [DOGE_ADDRESS],
  XMR: [XMR_ADDRESS, '888tNkZrPN6JsEgekjMnABU4TBzc2Dt29EPAvkRxbANsAnjyPbb3iQ1YBRk1UXcdRsiKc9dhwMVgN5S9cQUiyoogDavup3H'],
};

test('ハッシュの計算が、公開されている正解と一致する', () => {
  assert.equal(hex(sha256([])), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(hex(keccak256([])), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
});

test('正しいアドレスは通る', () => {
  for (const [coin, addresses] of Object.entries(VALID)) {
    for (const address of addresses) assert.equal(checkAddress(coin, ` ${address}\n`).kind, 'ok', `${coin} ${address}`);
  }
});

test('1文字でも打ち間違えたら気づく', () => {
  for (const [coin, addresses] of Object.entries(VALID)) {
    for (const address of addresses) {
      const at = Math.floor(address.length / 2);
      const wrong = address.slice(0, at) + (address[at] === 'q' ? 'p' : 'q') + address.slice(at + 1);
      assert.equal(checkAddress(coin, wrong).kind, 'invalid', wrong);
    }
  }
});

test('通貨を取り違えたら、どの通貨のものか教える', () => {
  assert.deepEqual(checkAddress('LTC', DOGE_ADDRESS), { kind: 'other', coin: 'DOGE' });
  assert.deepEqual(checkAddress('DOGE', XMR_ADDRESS), { kind: 'other', coin: 'XMR' });
});

test('秘密鍵や復元用の単語は「秘密」と見なし、アドレスとして扱わない', () => {
  const words = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  const secrets = [
    words,
    Array(25).fill('jigsaw').join('  '),
    'あいこくしん　'.repeat(12).trim(),
    'e9873d79c6d87dc0fb6a5778633389f4453213303da61f20bd67fc233aa33262',
    '5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ',
    'KwdMAjGmerYanjeui5SHS7JkmpZvVipYvB2LJGU1ZxJwYvP98617',
    'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi',
  ];
  for (const secret of secrets) {
    assert.equal(looksLikeSecret(secret), true, secret.slice(0, 12));
    assert.equal(checkAddress('BTC', secret).kind, 'secret', secret.slice(0, 12));
  }
  assert.equal(looksLikeSecret(XMR_ADDRESS), false);
  assert.equal(looksLikeSecret('my worker name'), false);
});

test('空欄は空欄として扱う', () => {
  assert.equal(checkAddress('LTC', '   ').kind, 'empty');
  assert.equal(checkAddress('LTC', undefined).kind, 'empty');
});

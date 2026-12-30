// 公開する前の確認。足りないものがあれば、直し方を出して失敗にする。
//
//   npm run check:release                    ふつうの確認
//   npm run check:release -- --no-fee        手数料を取らずに公開するとき
//   npm run check:release -- --tag=v0.1.0    タグとバージョンが合っているかも見る

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkAddress } from '../src/core/address.js';
import { DEVELOPER } from '../src/core/developer.js';
import { POOLS, POOLS_CHECKED_AT } from '../src/core/pools.js';

const PLACEHOLDER = 'EZMiner developer';
const DAY_MS = 24 * 60 * 60 * 1000;

/** { errors, warnings, ok } を返す。errors が1つでもあれば公開しない */
export function checkRelease({ developer, packageJson, license, tag = null, noFee = false, today = Date.now() }) {
  const errors = [];
  const warnings = [];
  const ok = [];

  const { pool, coin, address } = developer.feeDestination;
  const kind = checkAddress(coin, address).kind;
  if (kind === 'secret') {
    errors.push(
      'developer.js の address に、秘密鍵か復元用の単語らしいものが入っています。すぐに消してください。' +
        'もう誰かに見られた可能性があるなら、新しいウォレットを作って中身を移してください。',
    );
  } else if (!POOLS[pool]?.coins[coin]) {
    errors.push(`developer.js の組み合わせ（${pool} / ${coin}）は使えません。`);
  } else if (kind === 'empty') {
    const message =
      '開発者の受け取り先（src/core/developer.js の address）が空です。このままだと手数料は1円も入りません。';
    if (noFee) warnings.push(message);
    else errors.push(`${message}手数料なしで公開するなら --no-fee を付けてください。`);
  } else if (kind !== 'ok') {
    errors.push(`開発者の受け取り先が、${coin} のアドレスの形になっていません。打ち間違いがないか確かめてください。`);
  } else {
    ok.push(`開発者の受け取り先: ${coin} ${address}`);
  }

  if (license.includes(PLACEHOLDER))
    errors.push(`LICENSE の名前が見本（${PLACEHOLDER}）のままです。あなたの名前かハンドルネームに変えてください。`);
  else ok.push('LICENSE の名前');

  if (tag !== null) {
    if (tag === `v${packageJson.version}`) ok.push(`タグとバージョン: ${tag}`);
    else errors.push(`タグ ${tag} と package.json のバージョン ${packageJson.version} が合っていません。`);
  }

  if (packageJson.author === PLACEHOLDER) warnings.push(`package.json の author が見本（${PLACEHOLDER}）のままです。`);
  if (!developer.repositoryUrl)
    warnings.push('developer.js の repositoryUrl が空なので、画面に「ソースコードを見る」が出ません。');
  const age = Math.floor((today - Date.parse(POOLS_CHECKED_AT)) / DAY_MS);
  if (age > 90)
    warnings.push(
      `プールの手数料と最低支払額を確かめてから${age}日たっています。src/core/pools.js を見直してください。`,
    );

  return { errors, warnings, ok };
}

function main(args) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
  const { errors, warnings, ok } = checkRelease({
    developer: DEVELOPER,
    packageJson: JSON.parse(read('package.json')),
    license: read('LICENSE'),
    tag: args.find((arg) => arg.startsWith('--tag='))?.slice('--tag='.length) ?? null,
    noFee: args.includes('--no-fee'),
  });
  for (const line of ok) console.log(`OK      ${line}`);
  for (const line of warnings) console.log(`注意    ${line}`);
  for (const line of errors) console.log(`要修正  ${line}`);
  console.log(errors.length === 0 ? '\n公開できます。' : `\n公開する前に、${errors.length}つ直してください。`);
  process.exitCode = errors.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));

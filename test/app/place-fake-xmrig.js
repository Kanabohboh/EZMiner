import fs from 'node:fs';
import path from 'node:path';

/**
 * XMRigの代役を dir に置いて、そのパスを返す。
 * 「実行してよい」という印は、Windowsからgitに入れると消えてしまうので、置くたびに付ける。
 */
export function placeFakeXmrig(dir) {
  const file = path.join(dir, 'fake-xmrig.cjs');
  fs.copyFileSync(new URL('./fake-xmrig.cjs', import.meta.url), file);
  fs.chmodSync(file, 0o755);
  return file;
}

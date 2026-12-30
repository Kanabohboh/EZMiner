// 小さい画面を出すかどうかの判断。「気づかないうちに掘っていた」を起こさないための決まり。

const STAYS_AFTER_PAUSE_MS = 15_000;

/**
 * mode       採掘の状態（core/controller.js の mode）
 * pausedFor  休憩に入ってからの時間(ms)
 * hidden     メイン画面が最小化されているか、消えている
 * focused    メイン画面を操作している
 */
export function needsMini({ mode, pausedFor = 0, hidden, focused }) {
  if (mode === 'stopped') return false;
  if (hidden) return true;
  if (focused) return false;
  // メイン画面がほかのウィンドウの下に隠れているかどうかは調べられない。
  // なので、掘っているあいだにメイン画面から離れたら、いつも出す。
  // 休憩中は、使っている人のじゃまになるので引っこめる。ただし「とめる」を押そうとして
  // マウスを動かしただけで（休憩に入って）消えてしまわないように、少し待ってから。
  return mode !== 'paused' || pausedFor < STAYS_AFTER_PAUSE_MS;
}

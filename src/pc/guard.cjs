// 見張り役。
//
// 採掘エンジン(XMRig)は、EZMinerから直接ではなく、この小さなプロセス経由で起動する。
// EZMinerが強制終了やクラッシュで消えると、つないでいるパイプが閉じるので、
// それを合図にXMRigも必ず止める。「画面はないのに裏で掘り続ける」を起こさないための仕組み。
//
// 使い方: node guard.cjs <XMRigのパス> <設定ファイル名>   （作業フォルダは起動側が決める）

const { spawn } = require('node:child_process');

// EZMinerと同じ実行ファイルで動いているので、名前を変えておく。「ezminer」という名前のものが
// まとめて強制終了されても、見張り役は残ってXMRigを止められる。
// （Windowsでは、見張り役が消えたらXMRigもOSが終わらせる。Node.jsがそう登録してくれる）
if (process.platform === 'linux') process.title = 'xmrig-guard';

const CONTROL = '@ezminer ';
const [exe, configFile] = process.argv.slice(2);

function report(message, then) {
  process.stdout.write(`${CONTROL}${JSON.stringify(message)}\n`, then);
}

/** 報告を書き終えてから終わる（書き終わる前に終わると、Windowsでは報告が消えることがある） */
function reportAndExit(message, code) {
  setTimeout(() => process.exit(code), 500); // 親がいなくて書けないときも、必ず終わる
  report(message, () => process.exit(code));
}

const child = spawn(exe, [`--config=${configFile}`, '--no-color'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let closing = false;
function killAndExit() {
  if (closing) return;
  closing = true;
  try {
    child.kill('SIGKILL');
  } catch {
    // すでに終わっている
  }
  setTimeout(() => process.exit(0), 200).unref();
  if (child.exitCode !== null || child.signalCode !== null) process.exit(0);
}

child.on('spawn', () => report({ type: 'spawn', pid: child.pid }));
child.on('error', (error) => {
  reportAndExit({ type: 'error', code: error.code ?? 'UNKNOWN', message: error.message }, 1);
});
child.on('exit', (code, signal) => {
  reportAndExit({ type: 'exit', code, signal }, 0);
});

child.stdout.on('data', (chunk) => process.stdout.write(chunk));
child.stderr.on('data', (chunk) => process.stdout.write(chunk));

// 親（EZMiner）とのパイプが閉じた = 親がいなくなった
process.stdin.on('end', killAndExit);
process.stdin.on('close', killAndExit);
process.stdin.on('error', killAndExit);
process.stdin.resume();
process.stdout.on('error', killAndExit);

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, killAndExit);

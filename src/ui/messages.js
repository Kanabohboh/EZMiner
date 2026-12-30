// 状態を言葉にするところ。
//   status*   画面上部の表示（です・ます）
//   devLine   棒人間の開発者のひとこと（タメ口）

import { duration, percent, yen } from './format.js';

const PAUSE_TEXT = {
  'in-use': 'PCが使われているので、じゃましないように休んでいます',
  hot: 'PCが熱くなったので、冷めるまで休んでいます',
  battery: '電源につながっていないので休んでいます',
  'other-load': 'ほかのアプリがCPUを多く使っているので休んでいます',
  rest: '長く動かしたので、決めた時間だけ休憩しています',
};

const STOP_TEXT = {
  'time-limit': (state) => `決めた時間（${state.settings.safety.stopAfterHours}時間）になったので止めました`,
  'hot-repeat': () => '1時間に3回熱くなったので止めました。今日は休ませてあげてください',
  sleep: () => 'PCがスリープに入ったので止めました。もう一度始めるにはボタンを押してください',
  'payout-changed': () => '受け取り先が空になったので止めました',
  measured: () => '速さを測り終わりました',
  'measure-hot': () => 'PCが熱くなったので、速さの測定を中止しました',
  'measure-battery': () => '電源につながっていないので、速さの測定を中止しました',
  'measure-timeout': () => '速さを測れませんでした。ほかのアプリを閉じてから、もう一度試してください',
  'engine-error': () => '採掘エンジンが動かなくなったので止めました',
  'internal-error': () => 'EZMinerの中でエラーが起きたので、念のため止めました',
};

export function statusTitle({ mode }) {
  return { stopped: '停止中', starting: '準備中', mining: '採掘中', paused: '休憩中', measuring: '測定中' }[mode];
}

export function statusDetail(state) {
  const { mode, session, now } = state;
  if (mode === 'mining') {
    if (state.fee.slot?.phase === 'active')
      return `開発者のぶんを掘っています（あと${Math.max(1, state.fee.slot.remaining)}秒）`;
    return `マイニングしています（開始から${duration((now - session.startedAt) / 1000)}）`;
  }
  if (mode === 'measuring') return '速さを測っています。コインは掘っていません';
  if (mode === 'paused') {
    const text = PAUSE_TEXT[state.pause?.reason] ?? '休んでいます';
    const until = state.pause?.until;
    return until && until > now ? `${text}（あと${duration((until - now) / 1000)}）` : text;
  }
  if (mode === 'starting') {
    if (!state.connection.running) return '採掘エンジンを立ち上げています';
    return state.connection.connected
      ? '計算の準備をしています。PCによっては1分以上かかります'
      : 'プールにつないでいます。長く続くときは、ネットの接続を確かめてください';
  }
  const stopText = STOP_TEXT[state.lastStop?.reason];
  return stopText ? stopText(state) : 'ボタンを押すまで、何も動きません';
}

/** 棒人間の姿勢 */
export function pose(state) {
  const { mode, pause } = state;
  if (mode === 'measuring') return 'measure';
  if (mode === 'paused') return pause?.reason === 'hot' ? 'hot' : 'rest';
  if (mode === 'mining') return state.reduced ? 'tired' : 'dig';
  return 'stand';
}

const LONG_RUN_HOURS = 6;

/** 長く動かしているときの注意（棒人間のセリフだけでなく、画面の文字でも出す） */
export function longRunNotice({ mode, session, now }) {
  const hours = session ? (now - session.startedAt) / 3600_000 : 0;
  if (!['mining', 'paused'].includes(mode) || hours < LONG_RUN_HOURS) return null;
  return `はじめてから${Math.floor(hours)}時間たちました。PCが熱くなっていないか、一度さわって確かめてください。`;
}

export function devLine(state, setupLeft) {
  const { mode, fee, estimate } = state;

  if (mode === 'measuring') return 'いま君のPCの速さを測ってる。コインは掘ってないし、手数料もないよ。';
  if (mode === 'starting') return '計算の準備中。ちょっとだけ待ってね。';
  if (mode === 'paused') {
    return (
      {
        'in-use': 'PC使ってるみたいだから休んでる。さわらなくなったら、また掘るね。',
        hot: 'あっつ…。冷めるまで休ませて。',
        battery: '電源が抜けてるよ。つないだら再開するね。',
        'other-load': 'ほかのアプリががんばってるから、じゃましないように休んでる。',
        rest: 'ちょっと休憩。時間になったら戻るよ。',
      }[state.pause?.reason] ?? 'ちょっと休憩中。'
    );
  }
  if (mode === 'mining') {
    if (fee.slot)
      return `いまは僕のぶんを掘らせてもらってる。あと${Math.max(1, fee.slot.remaining)}秒で君のぶんに戻るよ。`;
    if (state.connection.donating) return 'いまはXMRigの作者さんへの寄付の時間。1分くらいで戻るよ。';
    if (longRunNotice(state)) return 'もう長いこと掘ってるよ。PC、熱くなってない？';
    if (state.reduced) return 'ちょっと熱くなってきたから、半分の力で掘ってるよ。';
    if (!estimate.ready) return '掘ってるよ。価格が取れてないから、いまは利益の目安が出せないんだ。';
    if (estimate.netYen < 0)
      return '掘ってるよ。でも電気代のほうが大きいから、いまは赤字だね。出てくるのも石ころばっかり。';
    return '掘ってるよ！計算がプールに届くと、宝石が出るからね。';
  }

  if (state.lastStop?.reason === 'measured' && estimate.ready) {
    return estimate.netYen < 0
      ? '測れたよ。君のPCだと、いまは電気代のほうが大きいみたい。無理に始めなくていいからね。'
      : '測れたよ。君のPCだと、いまは少しプラスになりそう。相場で変わるから目安だけどね。';
  }
  if (state.lastStop?.reason === 'engine-error') return 'あれ、エンジンが止まっちゃった。下の説明を見てみて。';
  if (state.lastStop?.reason === 'user' && state.lastSession?.userSeconds > 60) {
    return `おつかれさま。今回は${duration(state.lastSession.userSeconds)}掘ったよ。`;
  }
  if (setupLeft > 0) return 'まずは準備からいこう。速さを測るだけなら、財布がなくてもできるよ。';
  return '準備はできてるよ。押すまで何もしないから、好きなときにどうぞ。';
}

/** 赤字になりそうなときの説明。おどかさず、できることを書く */
export function lossAdvice({ estimate }) {
  const parts = [`この調子で1日動かすと、約${yen(Math.abs(estimate.netYen))}の赤字になりそうです。`];
  if (estimate.breakEvenYenPerKwh) {
    parts.push(`電気代が1kWhあたり${estimate.breakEvenYenPerKwh.toFixed(1)}円より安ければ黒字になります。`);
  }
  return parts.join('');
}

export function feeSummary(fee, formatDate) {
  const rate = percent(fee.rate);
  if (fee.phase === 'not-started') return { rate, note: '使い始めの1ヶ月。そのあとは1%' };
  if (fee.phase === 'intro') return { rate, note: `${formatDate(fee.switchAt)}から1%` };
  return { rate, note: '最初の1ヶ月が終わったので1%' };
}

const SWITCH_NOTICE_DAYS = 3;
const SWITCHED_NOTICE_MS = 7 * 24 * 3600_000;

/** 手数料が1%に変わる3日前から変わる日まで、そして変わったあとの7日間に出すお知らせ */
export function feeSwitchNotice({ fee, now }, formatDate) {
  if (!fee.collecting) return null;
  if (fee.phase === 'intro' && fee.daysLeft <= SWITCH_NOTICE_DAYS) {
    return `もうすぐ使い始めて1ヶ月です。${formatDate(fee.switchAt)}から、開発者手数料が0.7%から1%に変わります。`;
  }
  if (fee.phase === 'standard' && now - fee.switchAt < SWITCHED_NOTICE_MS) {
    return `使い始めて1ヶ月がたったので、${formatDate(fee.switchAt)}から開発者手数料が1%になりました。`;
  }
  return null;
}

/** 次に開発者のぶんを掘るまでの進み(0〜1)。掘っている最中は、残りの割合。手数料がかからないときは null */
export function feeMeter({ slot, secondsUntilDue, effectiveRate, rules }) {
  if (slot) return Math.min(1, slot.remaining / rules.slotSeconds);
  if (secondsUntilDue === null || !(effectiveRate > 0)) return null;
  return 1 - Math.min(1, (secondsUntilDue * effectiveRate) / (1 - effectiveRate) / rules.slotSeconds);
}

/** いま誰のぶんを掘っているか */
export function feeNow(state) {
  const { fee, mode, connection } = state;
  if (fee.reason === 'not-configured') return '開発者の受け取り先が未設定なので、実際には引かれません';
  if (fee.reason === 'waived-loss') return 'いまは赤字になりそうなので、手数料は取っていません';
  if (fee.slot?.phase === 'active')
    return `いまは開発者のぶんを掘っています（あと${Math.max(1, fee.slot.remaining)}秒）`;
  if (fee.slot) return '開発者のぶんに切り替えています';
  if (mode === 'mining') {
    if (connection.donating) return 'いまはXMRigの作者への寄付の時間です';
    return `いまはあなたのぶんを掘っています。次の開発者のぶん（1分）まで、あと約${duration(roundUp(fee.secondsUntilDue))}`;
  }
  return `採掘した時間に応じて、あとから1分ずつ。いま始めると約${duration(roundUp(fee.secondsUntilDue))}後が1回目`;
}

/** ボードの1行に収まる、短いほうの言い方 */
export function feeTurn({ fee, mode, connection }) {
  if (fee.reason === 'not-configured') return '受け取り先が未設定なので、引かれません';
  if (fee.reason === 'waived-loss') return '赤字の見込みなので、いまは取りません';
  if (fee.slot?.phase === 'active') return `いまは開発者のぶん（あと${Math.max(1, fee.slot.remaining)}秒）`;
  if (fee.slot) return '開発者のぶんに切り替えています';
  if (mode === 'mining' && connection.donating) return 'いまはXMRigの作者への寄付の時間';
  const wait = duration(roundUp(fee.secondsUntilDue));
  return mode === 'stopped' ? `始めて約${wait}後に、1分だけ` : `次の開発者のぶん（1分）まで約${wait}`;
}

function roundUp(seconds) {
  return seconds > 600 ? Math.ceil(seconds / 60) * 60 : Math.ceil(seconds);
}

export const INSTALL_ERRORS = {
  network: 'ダウンロードできませんでした。ネットの接続を確かめて、もう一度試してください。',
  'hash-mismatch':
    'ダウンロードしたファイルの指紋が公式のものと違ったので、使わずに捨てました。時間をおいて試してください。',
  removed:
    'ダウンロードはできましたが、直後にファイルが消えました。ウイルス対策ソフトが止めた可能性があります。下の「ウイルス対策ソフトの警告について」を見てください。',
  cancelled: 'ダウンロードをやめました。',
  unsupported: 'このPCの種類（OSとCPUの組み合わせ）には、公式のXMRigが配られていないので使えません。',
  busy: 'いまダウンロードしています。',
};

export const FEE_RESULTS = {
  done: '完了',
  stopped: '途中で停止',
  paused: '途中で休憩',
  'cut-short': '途中で打ち切り',
  failed: 'つながらず0秒',
};

export const STOP_LABELS = {
  user: '自分で停止',
  'app-closed': 'EZMinerを終了',
  'time-limit': '決めた時間になった',
  'hot-repeat': '何度も熱くなった',
  sleep: 'スリープ',
  shutdown: 'PCの終了',
  'engine-error': 'エンジンの停止',
  'internal-error': '内部のエラー',
  'payout-changed': '受け取り先の変更',
};

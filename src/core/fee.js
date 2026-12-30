// 開発者手数料のルールと、時間割りの計算。
// 手数料に関わる数字と判断は、すべてこのファイルに集めてある。

export const FEE_RULES = Object.freeze({
  introRate: 0.007, // 使い始め1ヶ月: 0.7%
  standardRate: 0.01, // そのあと: 1%
  introDays: 31, // 「1ヶ月」は一律31日で数える（短い月に始めた人が損をしないように）
  slotSeconds: 60, // 開発者のぶんを1回に掘る長さ
  maxOwedSeconds: 120, // たまっていい上限。これ以上は取り立てない
});

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * いまの手数料の状態。
 * firstMinedAt: 最初に採掘が始まった日時(ms)。まだなら null
 * configured: 開発者の受け取り先が設定されているか
 * waived: 赤字のあいだは取らない設定で、いま赤字か
 *
 * rate は決まりとしての率、effectiveRate は実際にいまかかる率。
 */
export function feeStatus({ firstMinedAt = null, now, configured = true, waived = false }) {
  const collecting = configured && !waived;
  const make = (phase, rate, switchAt, daysLeft) => ({
    phase,
    rate,
    effectiveRate: collecting ? rate : 0,
    collecting,
    reason: !configured ? 'not-configured' : waived ? 'waived-loss' : null,
    switchAt,
    daysLeft,
  });

  if (!firstMinedAt) {
    // いま始めたとしたら、いつ1%になるかを見せる
    return make('not-started', FEE_RULES.introRate, now + FEE_RULES.introDays * DAY_MS, FEE_RULES.introDays);
  }
  const switchAt = firstMinedAt + FEE_RULES.introDays * DAY_MS;
  if (now < switchAt) {
    return make('intro', FEE_RULES.introRate, switchAt, Math.ceil((switchAt - now) / DAY_MS));
  }
  return make('standard', FEE_RULES.standardRate, switchAt, 0);
}

/**
 * 「利用者のぶんを掘った時間」に応じて、開発者のぶんの秒数をためていくメーター。
 * 必ず利用者のぶんが先で、開発者のぶんは後払い。
 */
export class FeeMeter {
  constructor(saved = {}) {
    this.owedSeconds = finite(saved.owedSeconds);
    this.userSeconds = finite(saved.userSeconds);
    this.devSeconds = finite(saved.devSeconds);
  }

  /** 利用者のぶんを seconds 秒掘った */
  addUserTime(seconds, rate) {
    this.userSeconds += seconds;
    if (rate > 0) {
      // 全体の時間に対する割合がちょうど rate になるように、rate / (1 - rate) を掛ける
      this.owedSeconds += seconds * (rate / (1 - rate));
      this.owedSeconds = Math.min(this.owedSeconds, FEE_RULES.maxOwedSeconds);
    }
  }

  /** 開発者のぶんを seconds 秒掘った。取りすぎた端数はマイナスで残り、次回から差し引かれる */
  addDevTime(seconds) {
    this.devSeconds += seconds;
    this.owedSeconds -= seconds;
  }

  /** 開発者のぶんを掘る番が来たか */
  isDue() {
    return this.owedSeconds >= FEE_RULES.slotSeconds;
  }

  /** 次に開発者のぶんが来るまで、利用者のぶんをあと何秒掘るか */
  secondsUntilDue(rate) {
    if (!(rate > 0)) return null;
    const remaining = FEE_RULES.slotSeconds - this.owedSeconds;
    return Math.max(0, remaining / (rate / (1 - rate)));
  }

  /** これまでの実績の割合（開発者のぶん ÷ 全体） */
  actualRate() {
    const total = this.userSeconds + this.devSeconds;
    return total > 0 ? this.devSeconds / total : 0;
  }

  toJSON() {
    return {
      owedSeconds: this.owedSeconds,
      userSeconds: this.userSeconds,
      devSeconds: this.devSeconds,
    };
  }
}

function finite(value) {
  return Number.isFinite(value) ? value : 0;
}

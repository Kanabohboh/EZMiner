// 「今なら利益になるよー」の通知を出すかどうかの判断。
// 通知は利用者がオンにしたときだけ。文面には必ず「目安・保証ではない」を入れる。

const HOUR_MS = 60 * 60 * 1000;
const FRESH_MS = 30 * 60 * 1000; // 30分より古い価格では通知しない

/**
 * 出してよければ { notify: true }、だめなら理由つきで { notify: false, why }。
 * confirmed: 前回の確認でも条件を満たしていたか（一瞬の値動きで鳴らさないため、2回続いたら通知）
 */
export function evaluateAlert({
  now,
  settings,
  change24h,
  netYenPerDay,
  priceAt,
  lastNotifiedAt = null,
  confirmed = false,
  mining = false,
  hour = new Date(now).getHours(),
}) {
  if (!settings.enabled) return no('off');
  if (!Number.isFinite(netYenPerDay)) return no('no-estimate');
  if (!priceAt || now - priceAt > FRESH_MS) return no('stale-price');
  if (settings.minRisePercent > 0 && !(change24h >= settings.minRisePercent)) return no('rise-too-small');
  if (!(netYenPerDay >= settings.minNetYenPerDay)) return no('net-too-small');
  if (mining) return no('already-mining');
  if (isQuietHour(hour, settings.quietStart, settings.quietEnd)) return no('quiet-hours');
  if (lastNotifiedAt && now - lastNotifiedAt < settings.minIntervalHours * HOUR_MS) return no('too-soon');
  if (!confirmed) return { notify: false, why: 'confirming', pending: true };
  return { notify: true };

  function no(why) {
    return { notify: false, why };
  }
}

/** 22時から8時まで、のような日付をまたぐ時間帯にも対応 */
export function isQuietHour(hour, start, end) {
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

export function alertMessage({ change24h, netYenPerDay }) {
  const rise = Number.isFinite(change24h) ? `XMRの価格が24時間で${signed(change24h)}%。` : '';
  return {
    title: '今なら利益になるよー',
    body: `${rise}君のPCだと、電気代を引いて1日 約${Math.round(netYenPerDay)}円のプラスになりそう。価格は変わるから目安だよ。保証じゃないからね。`,
  };
}

export function testMessage() {
  return {
    title: '通知のテストだよー',
    body: 'こんな感じで知らせるね。本番も「目安」であって、利益の保証じゃないよ。',
  };
}

function signed(value) {
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}`;
}

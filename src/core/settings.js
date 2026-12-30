// 設定の初期値と、値の検査。
// 初期値は控えめに。自動で動くものは、すべて「オフ」から始める。

export const DEFAULT_SETTINGS = Object.freeze({
  payout: {
    pool: 'unmineable',
    coin: 'LTC',
    address: '',
    worker: 'ezminer',
    custom: { url: '', user: '', pass: 'x', tls: true, feePercent: 1 },
  },
  power: {
    yenPerKwh: 31, // 家庭の電気代の目安としてよく使われる単価
    watts: null, // 自分で測った値。null なら推定する
    extraOnly: false, // どうせつけているPCなら、増えたぶんだけを数える
    device: 'auto', // 'auto' | 'laptop' | 'desktop' 消費電力の推定に使う
  },
  load: {
    percent: 25, // CPUの何%まで使っていいか
  },
  safety: {
    maxTempC: 80,
    pauseWhenInUse: true,
    resumeIdleSeconds: 180,
    otherLoadPercent: 40, // 他のアプリがCPUをこれ以上使っていたら休む。0ならオフ
    pauseOnBattery: true,
    restEveryMinutes: 120, // 0ならオフ
    restMinutes: 15,
    stopAfterHours: 8, // 0ならオフ
  },
  alerts: {
    enabled: false,
    minRisePercent: 10, // 0なら上昇率は見ない
    minNetYenPerDay: 1,
    minIntervalHours: 24,
    quietStart: 22,
    quietEnd: 8,
  },
  startup: {
    openAtLogin: false, // PCにログインしたときEZMinerを開く
    resumeAfterRestart: false, // 再起動の前に掘っていたら続きから再開する
    keepInTray: false, // ×で閉じても終了しない
    preventSleep: false, // 掘っているあいだPCをスリープさせない
  },
  display: {
    unit: 'day', // 損益ボードの単位 'hour' | 'day' | 'month'
    chart: 'week', // 価格チャートの期間 'day' | 'week' | 'month'
    theme: 'dark', // 'dark' | 'light' | 'auto'
    animation: true,
  },
});

const RULES = {
  payout: {
    pool: oneOf('unmineable', 'kryptex', 'custom'),
    coin: oneOf('LTC', 'DOGE', 'BTC', 'XMR'),
    address: text(200),
    worker: (value) => (/^[A-Za-z0-9_-]{1,30}$/.test(value) ? value : undefined),
    custom: {
      url: (value) => (value === '' || isPoolUrl(value) ? value : undefined),
      user: text(300),
      pass: text(100),
      tls: bool,
      feePercent: number(0, 50),
    },
  },
  power: {
    yenPerKwh: number(0, 200),
    watts: (value) => (value === null ? null : number(1, 3000)(value)),
    extraOnly: bool,
    device: oneOf('auto', 'laptop', 'desktop'),
  },
  load: { percent: integer(5, 100) },
  safety: {
    maxTempC: integer(55, 95),
    pauseWhenInUse: bool,
    resumeIdleSeconds: integer(30, 3600),
    otherLoadPercent: integer(0, 95),
    pauseOnBattery: bool,
    restEveryMinutes: integer(0, 720),
    restMinutes: integer(1, 240),
    stopAfterHours: integer(0, 24),
  },
  alerts: {
    enabled: bool,
    minRisePercent: number(0, 200),
    minNetYenPerDay: number(0.1, 100000),
    minIntervalHours: integer(1, 168),
    quietStart: integer(0, 23),
    quietEnd: integer(0, 23),
  },
  startup: { openAtLogin: bool, resumeAfterRestart: bool, keepInTray: bool, preventSleep: bool },
  display: {
    unit: oneOf('hour', 'day', 'month'),
    chart: oneOf('day', 'week', 'month'),
    theme: oneOf('dark', 'light', 'auto'),
    animation: bool,
  },
};

/** 保存されていた設定を読み込む。壊れた値や知らない項目は捨てて、初期値で補う */
export function loadSettings(saved) {
  return merge(DEFAULT_SETTINGS, saved, RULES);
}

/** 画面から送られてきた変更を反映する。範囲外の値は無視する */
export function updateSettings(current, patch) {
  const next = merge(current, patch, RULES);
  // ログイン時に開かないのに「再起動後に再開」だけ残ると分かりにくいので、いっしょに切る
  if (!next.startup.openAtLogin) next.startup.resumeAfterRestart = false;
  // プールが扱っていない通貨の組み合わせを直す
  if (next.payout.pool === 'kryptex') next.payout.coin = 'XMR';
  // 通貨が変わったら、前の通貨のアドレスは使えない。間違った送り先のまま掘らないように空へ戻す
  if (next.payout.coin !== current.payout.coin && next.payout.address === current.payout.address)
    next.payout.address = '';
  return next;
}

function merge(base, patch, rules) {
  const result = {};
  for (const [key, rule] of Object.entries(rules)) {
    const incoming = patch?.[key];
    if (typeof rule === 'object') {
      result[key] = merge(base[key], incoming, rule);
    } else {
      const checked = incoming === undefined ? undefined : rule(incoming);
      result[key] = checked === undefined ? base[key] : checked;
    }
  }
  return result;
}

/** 「ホスト名:ポート」の形か */
export function isPoolUrl(value) {
  const match = /^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?):(\d{1,5})$/i.exec(String(value));
  return Boolean(match && Number(match[2]) >= 1 && Number(match[2]) <= 65535);
}

function bool(value) {
  return typeof value === 'boolean' ? value : undefined;
}

function text(max) {
  return (value) => (typeof value === 'string' && value.length <= max ? value.trim() : undefined);
}

function number(min, max) {
  return (value) => (typeof value === 'number' && value >= min && value <= max ? value : undefined);
}

function integer(min, max) {
  return (value) => (Number.isInteger(value) && value >= min && value <= max ? value : undefined);
}

function oneOf(...values) {
  return (value) => (values.includes(value) ? value : undefined);
}

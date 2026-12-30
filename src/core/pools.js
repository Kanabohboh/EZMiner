// プール（みんなで計算力を持ち寄って採掘するグループ）の一覧と、接続のしかた。
// 手数料と最低支払額は 2026-12-30 に各公式ページで確認した値。変わることがあるので、
// 画面には「確認した日」も出す。

export const POOLS_CHECKED_AT = '2026-12-30';

export const POOLS = Object.freeze({
  unmineable: {
    id: 'unmineable',
    name: 'unMineable',
    summary: 'Moneroを掘って、LTCやDOGEなどで受け取る。日本の取引所で売りやすい。',
    feeRate: 0.01,
    payoutTiming: '1日1回、自動で届き',
    coins: {
      LTC: { minPayout: 0.00075 },
      DOGE: { minPayout: 30 },
      BTC: { minPayout: 0.00075 },
      XMR: { minPayout: 0.03 },
    },
    page: (coin) => `https://www.unmineable.com/coins/${coin}`,
    login: ({ coin, address, worker }) => `${coin}:${address}.${worker}`,
    // 1つ目がつながらないときだけ2つ目を使う
    servers: [
      { url: 'rx.unmineable.com:443', tls: true },
      { url: 'rx.unmineable.com:3333', tls: false },
    ],
  },
  kryptex: {
    id: 'kryptex',
    name: 'Kryptex Pool',
    summary: 'MoneroをXMRのまま受け取る。国内の取引所では売れないので、仕組みに慣れた人向け。',
    feeRate: 0.01,
    payoutTiming: '1時間ごとに、自動で届き',
    coins: {
      XMR: { minPayout: 0.01 },
    },
    page: () => 'https://pool.kryptex.com/xmr',
    login: ({ address, worker }) => `${address}/${worker}`,
    servers: [{ url: 'xmr.kryptex.network:7029', tls: true }],
  },
  custom: {
    id: 'custom',
    name: '自分で指定する',
    summary: 'Monero（RandomX）のプールを自分で決める。上級者向け。',
    feeRate: null, // プールごとに違うので、設定で入力してもらう
    payoutTiming: null,
    coins: {},
    page: () => null,
    login: null,
    servers: [],
  },
});

export const COINS = Object.freeze({
  LTC: { name: 'ライトコイン', priceId: 'litecoin' },
  DOGE: { name: 'ドージコイン', priceId: 'dogecoin' },
  BTC: { name: 'ビットコイン', priceId: 'bitcoin' },
  XMR: { name: 'モネロ', priceId: 'monero' },
});

export const WORKER_NAME = 'ezminer';

/** 設定から、いま使うプールの手数料率を返す */
export function poolFeeRate(payout) {
  if (payout.pool === 'custom') {
    const percent = Number(payout.custom?.feePercent);
    return Number.isFinite(percent) && percent >= 0 && percent < 100 ? percent / 100 : 0;
  }
  return POOLS[payout.pool]?.feeRate ?? 0;
}

/** 採掘エンジン(XMRig)に渡す接続先を組み立てる */
export function buildPoolEntries(payout) {
  if (payout.pool === 'custom') {
    const custom = payout.custom ?? {};
    return [poolEntry({ url: custom.url, user: custom.user, pass: custom.pass || 'x', tls: Boolean(custom.tls) })];
  }
  const pool = POOLS[payout.pool];
  if (!pool) throw new Error(`unknown pool: ${payout.pool}`);
  if (!pool.coins[payout.coin]) throw new Error(`unsupported coin: ${payout.coin}`);
  const user = pool.login({
    coin: payout.coin,
    address: payout.address,
    worker: payout.worker || WORKER_NAME,
  });
  return pool.servers.map((server) => poolEntry({ ...server, user, pass: 'x' }));
}

function poolEntry({ url, user, pass, tls }) {
  return {
    url,
    user,
    pass,
    tls,
    sni: tls,
    keepalive: true,
    enabled: true,
    // algo を決め打ちせず coin で指定しておくと、Moneroの計算方式が
    // 新しくなったとき(RandomX v2)もXMRigが自動で切り替えてくれる
    algo: null,
    coin: 'monero',
  };
}

/** 画面に出すための、接続先の短い名前 */
export function poolLabel(payout) {
  if (payout.pool === 'custom') return payout.custom?.url || '未設定';
  return POOLS[payout.pool]?.name ?? '未設定';
}

/** 受け取り先の設定が埋まっているか */
export function isPayoutReady(payout) {
  if (payout.pool === 'custom') {
    return Boolean(payout.custom?.url && payout.custom?.user);
  }
  return Boolean(POOLS[payout.pool]?.coins[payout.coin] && payout.address);
}

// 利益・電気代・損益の「目安」の計算。
// 目安であって保証ではない。数字がそろわないときは 0 ではなく null を返し、画面には「まだ出せない」と出す。

export const ENGINE_FEE_RATE = 0.01; // XMRigの作者への寄付。公式配布版では1%より下げられない

const DAY_SECONDS = 86400;

/**
 * hashrate     1秒あたりの計算回数 (H/s)
 * network      { difficulty, reward } 採掘難易度と、1ブロックの報酬(XMR)
 * priceYen     1 XMR の円価格
 * watts        採掘中の消費電力 (W)
 * yenPerKwh    電気料金の単価 (円/kWh)
 * devFeeRate   EZMinerの手数料
 * poolFeeRate  プールの手数料
 */
export function estimatePerDay({
  hashrate,
  network,
  priceYen,
  watts,
  yenPerKwh,
  devFeeRate = 0,
  poolFeeRate = 0,
  engineFeeRate = ENGINE_FEE_RATE,
}) {
  const missing = [];
  if (!positive(hashrate)) missing.push('hashrate');
  if (!network || !positive(network.difficulty) || !positive(network.reward)) missing.push('network');
  if (!positive(priceYen)) missing.push('price');

  const kwh = positive(watts) ? (watts * 24) / 1000 : null;
  const powerYen = kwh !== null && Number.isFinite(yenPerKwh) ? kwh * yenPerKwh : null;

  if (missing.length > 0) {
    return {
      ready: false,
      missing,
      coin: null,
      grossYen: null,
      fees: null,
      revenueYen: null,
      powerYen,
      kwh,
      netYen: null,
      breakEvenYenPerKwh: null,
      breakEvenPriceYen: null,
    };
  }

  const grossCoin = (hashrate * DAY_SECONDS * network.reward) / network.difficulty;
  // 引かれる順番: 時間割りの手数料（EZMiner → XMRig）→ プールの手数料
  const afterDev = grossCoin * (1 - devFeeRate);
  const afterEngine = afterDev * (1 - engineFeeRate);
  const coin = afterEngine * (1 - poolFeeRate);

  const grossYen = grossCoin * priceYen;
  const revenueYen = coin * priceYen;
  const fees = {
    dev: (grossCoin - afterDev) * priceYen,
    engine: (afterDev - afterEngine) * priceYen,
    pool: (afterEngine - coin) * priceYen,
    totalRate: 1 - coin / grossCoin,
  };

  return {
    ready: true,
    missing,
    coin,
    grossYen,
    fees,
    revenueYen,
    powerYen,
    kwh,
    netYen: powerYen === null ? null : revenueYen - powerYen,
    breakEvenYenPerKwh: kwh ? revenueYen / kwh : null,
    breakEvenPriceYen: powerYen === null ? null : powerYen / coin,
  };
}

/** 合計で何%引かれるか */
export function totalFeeRate({ devFeeRate = 0, poolFeeRate = 0, engineFeeRate = ENGINE_FEE_RATE }) {
  return 1 - (1 - devFeeRate) * (1 - engineFeeRate) * (1 - poolFeeRate);
}

/** 最低支払額に届くまでの日数（1日24時間動かした場合） */
export function daysToPayout({ minPayout, payoutPriceYen, revenueYenPerDay }) {
  if (!positive(minPayout) || !positive(payoutPriceYen) || !positive(revenueYenPerDay)) return null;
  return (minPayout * payoutPriceYen) / revenueYenPerDay;
}

/**
 * 消費電力の推定。
 * 正確な値はコンセント側で測らないと分からないので、少し多めに見積もる。
 * extraOnly: どうせつけているPCなら、増えたぶんだけを数える
 */
export function estimateWatts({ threads, isLaptop, extraOnly = false, override = null }) {
  if (positive(override)) return { watts: override, source: 'user' };
  const n = Math.max(1, threads || 1);
  const base = isLaptop ? 12 : 45;
  const cpu = isLaptop ? Math.min(n * 2.5, 45) : Math.min(n * 6.5, 200);
  return { watts: Math.round((extraOnly ? 0 : base) + cpu), source: 'estimate' };
}

function positive(value) {
  return Number.isFinite(value) && value > 0;
}

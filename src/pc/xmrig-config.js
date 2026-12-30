// 採掘エンジン(XMRig)に渡す設定を作る。
// 項目の意味: https://xmrig.com/docs/miner/config

/**
 * mode: 'mine'    プールにつないで採掘する
 *       'measure' 速さを測るだけ。どこにもつながず、コインも掘らない（手数料もなし）
 */
export function buildXmrigConfig({ mode, threads, pools = [], port, token }) {
  const config = {
    autosave: false,
    background: false, // 裏に隠れるモードは使わない
    colors: false,
    title: false,
    watch: false,
    syslog: false,
    dmi: false,
    'log-file': null,
    'print-time': 60,
    // 操作用の窓口。このPCの中(127.0.0.1)からしか入れず、毎回変わる合言葉が必要
    http: { enabled: true, host: '127.0.0.1', port, 'access-token': token, restricted: false },
    randomx: {
      init: threads, // 準備の計算でも、決めた負荷の上限を守る
      'init-avx2': -1,
      mode: 'auto',
      '1gb-pages': false,
      // CPUの内部設定(MSR)は書き換えない。少し遅くなるが、管理者権限もドライバもいらない
      rdmsr: false,
      wrmsr: false,
      cache_qos: false,
      numa: true,
    },
    cpu: {
      enabled: true,
      'huge-pages': true,
      priority: 0, // いちばん低い優先度。他のアプリの邪魔をしにくい
      yield: true,
      // max-threads-hint はApple SiliconなどARMのCPUでは無視されるので、本数を直接指定する
      '*': { intensity: 1, threads, affinity: -1 },
    },
    opencl: false,
    cuda: false,
    'donate-level': 1, // 公式配布版のXMRigの最低値
    retries: 3,
    'retry-pause': 5,
  };

  if (mode === 'measure') {
    config.benchmark = { size: '10M', algo: 'rx/0', submit: false };
  } else {
    config.pools = pools;
  }
  return config;
}

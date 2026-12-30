// ★ 公開する前に、開発者が書き換えるのはこのファイルだけ ★

export const DEVELOPER = {
  // 手数料（開発者のぶんを掘る時間）の送り先。
  // address が空のあいだは手数料は発生しない。画面にも「受け取り先が未設定」と出る。
  // 書いていいのは「受け取り用アドレス」だけ。秘密鍵やリカバリーフレーズは絶対に書かないこと。
  //
  //   pool: 'unmineable' のとき coin は 'LTC' 'DOGE' 'BTC' 'XMR' のどれか
  //   pool: 'kryptex'    のとき coin は 'XMR'
  feeDestination: {
    pool: 'unmineable',
    coin: 'LTC',
    address: '',
  },

  // true にすると、損益の目安が赤字のあいだは手数料の時間を取らない。
  // false のときは、電気代を引く前の報酬に対して手数料がかかる（赤字の日も発生する）。
  // 変えたら画面の説明文も自動で切り替わる。
  waiveFeeWhileLoss: false,

  // 公開先のURL（例: 'https://github.com/あなたの名前/ezminer'）。空なら画面にリンクを出さない。
  repositoryUrl: '',
};

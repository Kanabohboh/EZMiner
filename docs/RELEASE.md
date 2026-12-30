# 公開の手順

EZMinerをGitHubで公開する人のための手順です。

## 1. 書き換えるところ

| ファイル | 書き換えるもの |
|---|---|
| [`src/core/developer.js`](../src/core/developer.js) | `address`に、手数料を受け取る**受け取り用アドレス**。公開先のURLが決まったら`repositoryUrl`も |
| [`LICENSE`](../LICENSE) | `EZMiner developer`を、あなたの名前かハンドルネームに |
| [`package.json`](../package.json) | `author`と、`build.linux.maintainer` |

**秘密鍵や、ウォレットを復元する単語は絶対に書かないでください。** このリポジトリに書いたものは、世界中の人に見えます。

`address`が空のままだと、手数料は1円も入りません。画面にも「受け取り先が未設定なので、引かれません」と出ます。

書き換えたら、次で確かめます。足りないものがあると、直し方が出ます。

```sh
npm ci
npm run check:release
npm test
```

## 2. 実機で確かめる

開発した場所では、Linuxでの画面の動きと自動テストまでしか確かめられていません。公開する前に、自分のPCで次を確かめてください。

### どのPCでも

- [ ] `npm start`で開き、チュートリアルが出る
- [ ] 採掘エンジンをダウンロードできる。ウイルス対策ソフトに消されたときは、画面に理由が出る
- [ ] 「測る」で速さが出る。[XMRigの一覧](https://xmrig.com/benchmark)にある同じCPUの値と、だいたい合う（使用上限が25%なら、4分の1より少し多いくらい）
- [ ] 自分のアドレスを入れて「はじめる」と、1〜2分で「採掘中」になる
- [ ] 「とめる」を押すと、タスクマネージャー（Macはアクティビティモニタ）から`xmrig`がすぐ消える
- [ ] EZMinerをタスクマネージャーで強制終了しても、`xmrig`が残らない
- [ ] 2時間半ほど掘ると、開発者のぶんの番が来る。「記録」に残り、プールのページに**開発者のアドレス**のぶんが増える
- [ ] 数時間掘ると、プールのページに**自分のアドレス**のぶんが増える
- [ ] 最低支払額に届いたら、ウォレットに届く
- [ ] マウスを動かすと休み、しばらく触らないと再開する
- [ ] 掘っているあいだにほかのアプリを手前にすると、画面のすみに小さい画面が出る。そこの「とめる」で止まる
- [ ] PCを再起動しても、EZMinerは開かず、採掘も始まらない
- [ ] 設定の「通知を試す」で通知が出る（Windowsで`npm start`のときは出ないことがあります。そのときは、インストーラーで入れたもので確かめてください）
- [ ] ワットチェッカーがあれば、消費電力の推定が大きくずれていない

### Windows

- [ ] 温度が出る。LibreHardwareMonitorのRemote Web Serverをオンにすると、CPUの温度に変わる
- [ ] スリープに入ると止まり、起きても再開しない
- [ ] 「ログインしたら画面を開く」がオン・オフのとおりに働く
- [ ] インストーラーで入れたもので、上の一覧がもう一度通る

### Mac

- [ ] Appleシリコンで、配布ファイル（dmg）から開ける
- [ ] 通知が出る（署名がないと出ないことがあります）
- [ ] スリープに入ると止まる

## 3. GitHubに入れる

GitHubで空のリポジトリを作ってから、このフォルダで実行します。

```sh
git init -b main
git add .
git commit -m "EZMinerの最初の版"
git remote add origin https://github.com/あなたの名前/ezminer.git
git push -u origin main
```

pushすると、`.github/workflows/ci.yml`が3つのOSで自動テストを走らせます。ここでは代役の採掘エンジンを使うので、採掘はしません。**GitHub Actionsで本物の採掘を動かさないでください。** [GitHubの決まり](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features)で禁止されています。

このワークフローは文法だけを確かめてあり、GitHubの上ではまだ一度も動かしていません。最初のpushのあとに、Actionsの画面で結果を見てください。

## 4. 配布ファイルを作る

`package.json`の`version`を決めて、同じ番号のタグを付けます。

```sh
git tag v0.1.0
git push origin v0.1.0
```

`.github/workflows/release.yml`が、公開前の確認 → 3つのOS向けの配布ファイル → 指紋の一覧 → **下書き**のリリースまで作ります。GitHubのReleasesで下書きを確かめて「Publish release」を押すと、初めて公開されます。

手元で作るときは、そのOSの上で`npm run dist:win`、`npm run dist:mac`、`npm run dist:linux`を実行します。できたものは`dist/`に入ります。Linuxのdebは公開先のURLが必要なので、「3. GitHubに入れる」の`git remote add`を先に済ませてください。

### 署名について

いまの設定では、WindowsもMacも、発行元を証明する有料の署名が付きません。使う人には「発行元を確認できない」という警告が出ます。信頼を上げたいなら、いちばん効くのは署名です。

- **Mac**: Apple Developer Programに入って証明書を取り、`package.json`の`build.mac`から`identity`と`hardenedRuntime`の2行を消します。[electron-builderの説明](https://www.electron.build/code-signing)のとおりに、証明書と公証の情報をGitHubのSecretsに入れます
- **Windows**: コード署名の証明書を取り、同じ説明のとおりに設定します

証明書やパスワードは、ファイルに書かずにSecretsへ入れてください。

Mac App Storeでは配れません。[App Storeの決まり](https://developer.apple.com/app-store/review/guidelines/)が、その機器の中で採掘するアプリを禁止しているためです。

## 5. 公開したあと

### XMRigの版を上げる

Moneroの大型更新（2027年3月ごろの見込み）の前には、必ず版を上げてください。古い版のままだと、掘れなくなる可能性があります。

1. [XMRigのリリースページ](https://github.com/xmrig/xmrig/releases)から、5種類の配布ファイルと`SHA256SUMS`、`SHA256SUMS.sig`をダウンロードします
2. 署名を確かめます。XMRigの公開鍵の指紋は`9AC4 CEA8 E66E 35A5 C7CD DC1B 446A 5363 8BE9 4409`です

   ```sh
   gpg --verify SHA256SUMS.sig SHA256SUMS
   sha256sum --check --ignore-missing SHA256SUMS
   ```

3. [`src/pc/engine-release.js`](../src/pc/engine-release.js)の版、サイズ、指紋を書き換えます。`exeSha256`は、取り出した`xmrig`（`xmrig.exe`）そのものの指紋です
4. `npm test`を実行し、実機で「測る」と「はじめる」を確かめます

### Electronなどの版を上げる

Electron（画面を動かす土台）には、安全のための直しが数週間おきに出ます。月に1回くらい、次で確かめてください。

```sh
npm outdated
npm install --save-dev electron@latest
npm test
npm run test:app
```

配布ファイルを作る道具のelectron-builderは、部品に弱点の報告があります（2026年12月30日の時点）。アプリの中には入りませんが、直った版が正式に出たら上げてください。

### プールの数字を見直す

プールの手数料と最低支払額は変わることがあります。[`src/core/pools.js`](../src/core/pools.js)の値を公式ページと見比べ、`POOLS_CHECKED_AT`の日付も新しくします。90日たつと、`npm run check:release`が知らせます。

### 手数料を変える

率や期間を変えるときは、次をすべて直してください。

1. `src/core/fee.js`の`FEE_RULES`
2. `src/core/controller.js`の`CONSENT_VERSION`を1つ上げる（次に始める前に、もう一度確認が出ます）
3. チュートリアル、「学ぶ」、`dialogs.js`、READMEの文章

### ウイルス対策ソフトに警告されたら

採掘ソフトは、正規のものでも警告されがちです。各社に「誤検知の報告」の窓口があります。利用者に、ウイルス対策ソフトを切るようには案内しないでください。

### 法律と税金

手数料で得た収入は、税金の計算に入ることがあります。採掘ソフトを配ることに関わる決まりもふくめて、心配な点は専門家に確かめてください。この文書は法律の助言ではありません。

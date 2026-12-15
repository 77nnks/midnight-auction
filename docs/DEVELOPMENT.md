# 開発者向けメモ

遊ぶ人向けの説明はトップの [README](../README.md) にあります。ここは作る側の情報です。

## 概要

身内で遊ぶためのPC向けパーティゲーム。2〜4人が秘密の注文書を持ち、毎ラウンド3品から1品を選んで金貨を伏せ、同時に入札する。前作 [kaito-masquerade](https://github.com/77nnks/kaito-masquerade) の中継・版管理・CI・Gate・自動プレイの仕組みを複製して作った。

- クライアント: Tauri 2 + TypeScript(Vite、フレームワークなし)。3Dの舞台は Three.js(`client/src/stage.ts`)。操作はすべて DOM
- 通信: Cloudflare Workers + Durable Objects(部屋ごとに1つのDOがWebSocketを中継)
- 注文書と公開前の入札額はDOだけが持ち、注文書は本人にだけ送る
- 配布: Windows向けインストーラ(自動更新つき)とzip(GitHub Actionsでビルド)

## 構成

```
shared/src/protocol.ts   通信メッセージの型(クライアントとサーバーで共有)
server/                  Cloudflare Worker と Durable Object
  src/index.ts           部屋コード発行(POST /rooms)と WebSocket(/rooms/:code/ws)
  src/game/game.ts       1部屋分の進行(待合室→開幕→競り×8(入札→公開)→結末)、落札の決め方、入札の確認
  src/game/orders.ts     注文書の一覧、出品の山、結末の得点計算
  src/game/cpu.ts        1人モードのCPUの古物商(見習い・古物商・目利き)の入札の決め方
  src/game/solo.ts       1人モード: 人間1人とCPUで Game を手元で動かす(クライアントから使う)
  test/                  vitest のテスト
  scripts/smoke.mjs      動いているサーバーで2〜4人のボットが通しプレイする確認用
  scripts/check-worker.mjs  公開先の /health と Wrangler のデプロイ結果を照合
client/                  Tauri アプリ
  src/main.ts            画面の切り替えと各画面(DOM)
  src/stage.ts           3Dの舞台(競り場・台座・照明。画質「低」で影・透過・塵を切る)
  src/stage-items.ts     出品物の3Dモデル(素材ファイルなし、コードで組み立てる)
  src/stage-avatars.ts   プレイヤーと番頭のアバター(奥のひな壇に固定。封・落札・優勝を身ぶりと頭上の印で見せる)
  public/models/         glTF 素材(出典とライセンスは docs/CREDITS.md)
  src/prefs.ts           設定(画質)。localStorage の ma.settings
  src/net.ts             中継サーバーとの通信と再接続
  src-tauri/             Rust 側(ウィンドウを開くだけ)
e2e/                     Playwright のブラウザ自動プレイ(タイトル、1人モード、2人で8ラウンド)
```

## 開発

必要なもの: Node.js 22 以上、Rust(Tauriでアプリとして起動するときだけ)

```sh
npm install
npm run dev:server        # 中継サーバーを http://localhost:8787 で起動
npm run dev:client        # 画面を http://localhost:1420 で起動(ブラウザで確認できる)
```

同じPCでブラウザのウィンドウを2つ開けば、2人プレイを確認できます(シークレットウィンドウでも可)。

テスト:

```sh
npm test                                          # ゲームロジック・版の照合・公開確認のテスト
npm run typecheck
node server/scripts/smoke.mjs http://localhost:8787 3   # 起動中のサーバーで3人の通しプレイ
node e2e/run.mjs                                  # ブラウザ自動プレイ(画面は e2e/out/)
```

時間・金貨・ラウンド数などの数字は `server/src/game/game.ts` の `DEFAULT_RULES`、注文書は `server/src/game/orders.ts` の `ORDER_POOL`、毎ラウンドの趣向は `server/src/game/twists.ts`(説明文は `shared/src/protocol.ts` の `TWIST_INFO`)にまとめてあり、試作で調整する前提の仮の値です。

## 配布の仕組み

前作と同じです(`.github/workflows/release.yml`)。main に入ると差分を見て、server/・shared/ の変更なら中継サーバーを Cloudflare にデプロイ、client/・shared/・docs/ の変更なら Windows 版を Releases に載せます。

用意したもの(2026-12-15):

- リポジトリの Secrets: `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`TAURI_SIGNING_PRIVATE_KEY`(パスワードなし)
- 自動更新の署名鍵: 前作とは別の鍵。公開鍵は `client/src-tauri/tauri.conf.json` の `plugins.updater.pubkey`。秘密鍵の控えはのんさんのPCにある。鍵をなくすと、入れたアプリはもう自動更新できない(全員インストールし直し)
- ラベル「要確認」「Claude対応」「要望」「不具合」

まだのもの:

- 自動更新と配布リンクは Releases の公開URLを使うため、友達に配る前にリポジトリを公開にする(非公開のままだとダウンロードできない)
- アイコン(`client/src-tauri/icons/`)は前作のものを仮に置いている

中継サーバーの公開先は `https://midnight-auction.wanco-online.workers.dev` を想定(`client/src/net.ts`)。

## 次にやること

- 公開の演出(札がめくれる、槌、金貨)

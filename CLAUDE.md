# 開発メモ(AI向け)

- 返答・コメント・ドキュメントは日本語。
- 通信メッセージを変えるときは `shared/src/protocol.ts` を先に変え、サーバーとクライアントの両方を合わせる。
- 通信の形(`protocol.ts` のメッセージ・型)を変えたら `PROTOCOL_VERSION` を1つ上げる。上げると、古いアプリは部屋に入れず最新版の案内が出る(CIが上げ忘れを止める)。
- 隠す必要がある情報(各自の注文書、公開前の入札額)は本人以外に送らない。注文書は `orders` で本人にだけ送り、`room` には入れない。入札額は `reveal` の段階になるまで `room` に出さない(出すのは「封をしたか」だけ)。
- ゲームロジックは `server/src/game/` に置き、Durable Object(`server/src/index.ts`)は通信だけにする。ロジックは `GameIO` 経由でテストできる形を保つ。
- 遊びは「全員が伏せて同時に出す → サーバーが一斉に公開して解決する」形を守る。先に送った人が有利になるルール、わずかな差の早い者勝ち、位置や動きの常時同期は作らない(中継通信の遅れで不公平になるため)。
- 3D(Three.js、`client/src/stage.ts`)は見せるだけにする。操作(入札・封・次へ・設定)は必ず DOM の UI に置く(ブラウザ自動プレイで押せるように)。WebGL が使えないときも UI だけで最後まで遊べる状態を保つ。
- 3D は内蔵GPUのノートPCでも動く重さに抑える。重い表現を足すときは設定の「画質: 低」で切れるようにする。
- 変更後は `npm run typecheck` と `npm test` を通す。通しの確認は `npm run dev:server` を起動して `node server/scripts/smoke.mjs http://localhost:8787 3` と `node e2e/run.mjs`。

## 作業の流れ

- main に直接プッシュしない。`claude/<内容>` のブランチを切り、PRを出す。PRの本文は `.github/pull_request_template.md` に沿って書き、対応する Issue があれば `Closes #番号` を入れる。
- PRを出したら自動マージ(squash)を有効にする。CI(`.github/workflows/ci.yml` の型チェック・テスト・ビルド・smoke・ブラウザ自動プレイ)と Gate が通ると自動でマージされる。
- ルール・得点・金貨・時間など遊び心地が変わる変更、データを消す変更は、PRに「要確認」ラベルを付ける。Gate が止めるので、のんさんが確認してラベルを外すまでマージされない。
- 「要確認」を付けたPRは、Claude がのんさんとのスレッドに変更点と「マージしてよいか」の確認を出す。のんさんが承認したら Claude がラベルを外し、自動マージに任せる(のんさんが GitHub を開かなくて済むように)。承認なしにラベルを外さない。
- main に入ると `release.yml` が動き、server/・shared/ の変更なら中継サーバーを自動デプロイ、client/・shared/・docs/ の変更なら Windows 版を Releases に載せる。
- CIが落ちたら、テストを飛ばしたり消したりせずに原因を直す。

## Issue の扱い

- 要望・不具合は Issue で受ける(テンプレート: 要望/不具合)。
- Claude が着手してよいのは「Claude対応」ラベルが付いた Issue だけ。このラベルはのんさんが付ける。
- 自動プレイやテストで見つけた課題は、Claude が Issue に起票してよい(「Claude対応」ラベルは付けない)。
- 着手したら Issue にPRのリンクをコメントし、判断に迷う点は Issue で質問して止める。

## ブラウザ自動プレイ

- `npm run dev:server` と `npm run dev:client` を起動してから `node e2e/run.mjs`(個別に `node e2e/run.mjs multiplayer` なども可)。画面は `e2e/out/` に保存される。
- 画面の操作手順を変えたら `e2e/` の手順も合わせる。
- 実行中にクライアントのファイルを編集すると vite が再読込して止まるので、編集してから実行する。

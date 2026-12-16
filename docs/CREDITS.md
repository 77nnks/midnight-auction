# 素材の出典とライセンス

ゲームに同梱している外部の素材の一覧。新しく素材を足すときは、ここに出典・ライセンス・置き場所を追記する。
使ってよいのは CC0(パブリックドメイン)の素材だけ(表記は不要だが、出典はここに残す)。

## プレイヤーのアバター

| ファイル(`client/public/models/characters/`) | 使いどころ |
|---|---|
| `mini_male_d.glb` | 1人目(部屋に入った順) |
| `mini_female_d.glb` | 2人目 |
| `mini_male_a.glb` | 3人目 |
| `mini_female_b.glb` | 4人目 |
| `mini_male_b.glb` | 番頭(2人のときのNPC) |

- 原作: Kenney「Mini Characters 1.0」 https://kenney.nl/assets/mini-characters
- ライセンス: CC0 1.0(Creative Commons Zero) https://creativecommons.org/publicdomain/zero/1.0/
- 入手経路: kenney.nl はこの開発環境から自動取得できなかったため、出典とライセンスを明記した CC0 素材の再配布パッケージ
  npm `@netforge/asset-library-files@0.2.0`(`library/lowpoly/`、meshopt 圧縮・テクスチャ縮小済み)から取り出した。
  同パッケージの NOTICE に「Kenney Mini Characters 1.0, CC0 1.0」と記載がある。
- 読み込みには meshopt の復号器(Three.js 同梱の `meshopt_decoder.module.js`)を使う。
- 動き(idle / interact-right / emote-yes / emote-no / jump / sit)はモデルに入っているものをそのまま使う。

## 出品物・舞台

- 懐中時計・孔雀の仮面・銀の燭台・宝石箱・肖像画・香水瓶・覆いの品、台座・幕・床は、外部素材を使わず
  `client/src/stage-items.ts` と `client/src/stage.ts` のコードで作っている(文字盤・肖像・羽の模様も canvas に描いている)。

## 画面のアイコンと遊び方の絵

| ファイル | 使いどころ |
|---|---|
| `client/public/icons/{watch,mask,candle,jewelbox,portrait,perfume}.png` | 品物のアイコン(入札・公開・持ち物・注文書) |
| `client/public/icons/ui-{coin,seal,loupe,scroll}.png` | 金貨・封・鑑定・注文書の記号 |
| `client/public/art/step-{orders,bid,reveal}.jpg` | 開幕と「遊び方」の3コマ |
| `client/public/art/twist-{quiet,centerpiece,veiled,patron,grand}.jpg` | 今夜の趣向の絵札 |
| `client/public/art/{real,fake,sold,passed}.png` | 真作・贋作の札、公開の「落札」「流れた」の印 |
| `client/public/art/title.jpg` | タイトル画面の絵 |
| `client/public/art/cpu-{novice,dealer,expert}.png`, `client/public/art/online.png` | タイトル画面のライバルの顔と「みんなで遊ぶ」の絵 |
| `client/public/art/commission.jpg` | 遊び方の「依頼書」の絵 |

- のんさんの依頼で、ChatGPT(OpenAI)の画像生成で作った絵(2026-12-15)。生成した画像はスプライトシートで受け取り、切り分けて縮小した。
- 作り直すときは、同じ並び(3列×2行・背景透明 など)で生成し、同じファイル名で置き換える。

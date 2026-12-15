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

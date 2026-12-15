// 接続してきたアプリの通信の版を照合する
import { PROTOCOL_VERSION, RELEASES_URL } from "../../../shared/src/protocol";

/** 版が合えば null。合わなければ、画面に出す理由と、どちらを更新すべきかを返す */
export function checkProtocol(clientVersion: unknown): { message: string; update: "app" | "server" } | null {
  // 版を送らないアプリは、この照合を入れる前の古い版
  const v = typeof clientVersion === "number" && Number.isInteger(clientVersion) ? clientVersion : 0;
  if (v === PROTOCOL_VERSION) return null;
  if (v < PROTOCOL_VERSION)
    return {
      update: "app",
      message: `アプリの版が古いため、部屋に入れません。最新版をダウンロードして入れ替えてください(1人モードの進み具合や実績は消えません): ${RELEASES_URL}`,
    };
  return {
    update: "server",
    message: "中継サーバーの更新がまだ終わっていません。数分待ってから、もう一度試してください。",
  };
}

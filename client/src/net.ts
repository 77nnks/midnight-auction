// 中継サーバーとの通信
import { PROTOCOL_VERSION, type ClientMsg, type ServerMsg } from "../../shared/src/protocol";

/** 配布版のビルド番号(Releases の build-N と同じ)。手元で動かしているときは「開発版」 */
export const APP_BUILD = (import.meta.env.VITE_APP_BUILD as string | undefined) || "開発版";

const SERVER_KEY = "ma.serverUrl";
// 開発中は手元の wrangler dev、配布版は公開済みの中継サーバーにつなぐ
const PUBLIC_SERVER = "https://midnight-auction.wanco-online.workers.dev";
const DEFAULT_SERVER =
  (import.meta.env.VITE_SERVER_URL as string | undefined) || (import.meta.env.DEV ? "http://localhost:8787" : PUBLIC_SERVER);

export function getServerUrl(): string {
  return localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER;
}

export function setServerUrl(url: string) {
  localStorage.setItem(SERVER_KEY, url.trim().replace(/\/+$/, ""));
}

export async function createRoom(): Promise<string> {
  const res = await fetch(`${getServerUrl()}/rooms`, { method: "POST" });
  const body = (await res.json()) as { code?: string; error?: string };
  if (!res.ok || !body.code) throw new Error(body.error ?? `部屋を作れませんでした(${res.status})`);
  return body.code;
}

const LAST_ROOM_KEY = "ma.lastRoom";

/** 最後に入っていた部屋(3時間以内)。タイトルの「ゲームに戻る」に使う */
export function lastRoom(): { code: string; playerId: string } | null {
  try {
    const r = JSON.parse(localStorage.getItem(LAST_ROOM_KEY) ?? "null");
    if (r && Date.now() - r.at < 3 * 3600_000) return { code: r.code, playerId: r.playerId };
  } catch {
    /* 壊れていたら無視 */
  }
  return null;
}

export function forgetLastRoom() {
  localStorage.removeItem(LAST_ROOM_KEY);
}

/** 「ゲームに戻る」用に、次の接続で使うプレイヤーIDを入れておく */
export function prepareRejoin(code: string, playerId: string) {
  sessionStorage.setItem(`ma.player.${code}`, playerId);
}

export class Connection {
  private ws: WebSocket | null = null;
  private closedByUser = false;
  private retry = 0;

  constructor(
    private code: string,
    private name: string,
    private onMessage: (msg: ServerMsg) => void,
    private onStatus: (status: "connecting" | "open" | "closed" | "lost") => void,
  ) {}

  connect() {
    const base = getServerUrl().replace(/^http/, "ws");
    this.onStatus("connecting");
    const ws = new WebSocket(`${base}/rooms/${this.code}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.onStatus("open");
      const playerId = sessionStorage.getItem(`ma.player.${this.code}`) ?? undefined;
      this.send({ t: "hello", name: this.name, playerId, protocol: PROTOCOL_VERSION });
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string) as ServerMsg;
      if (msg.t === "welcome") {
        this.welcomed = true;
        sessionStorage.setItem(`ma.player.${this.code}`, msg.playerId);
        // アプリを閉じてしまっても、タイトルの「ゲームに戻る」から同じ席に戻れるように覚えておく
        localStorage.setItem(LAST_ROOM_KEY, JSON.stringify({ code: this.code, playerId: msg.playerId, at: Date.now() }));
      }
      if (msg.t === "error") this.closedByUser = true; // 参加を断られた(版違いを含む)ら再接続しない
      this.onMessage(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      if (this.closedByUser) return this.onStatus("closed");
      // 一度も入れないまま切れた(部屋がない・サーバーにつながらない)ときは、待たせずにタイトルへ戻す
      if (!this.welcomed && ++this.failedBeforeWelcome >= 2) {
        this.closedByUser = true;
        this.onStatus("closed");
        this.onMessage({ t: "error", message: `部屋 ${this.code} に入れませんでした。部屋コードが正しいか、部屋がまだあるかを確かめてください(サーバー設定も確認してください)。` });
        return;
      }
      if (this.retry < 10) {
        // 回線が一瞬切れても同じプレイヤーとして戻れるよう、少し待って再接続する(最大でおよそ40秒)
        this.onStatus("closed");
        this.retry++;
        setTimeout(() => this.connect(), Math.min(5000, 1000 * this.retry));
      } else this.onStatus("lost");
    };
  }

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private welcomed = false;
  private failedBeforeWelcome = 0;

  close() {
    this.closedByUser = true;
    this.ws?.close();
  }
}

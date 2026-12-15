// クライアントとサーバー(Durable Object)で共有する型。
// 各自の注文書と、公開前の入札額はサーバーだけが持つ。注文書は本人にだけ送る。

/**
 * 通信の版。古いアプリが新しい中継サーバーにつながると、知らない項目を受けて止まるため、
 * 接続時(hello)にこの番号を照合し、違えば部屋に入れずに更新を促す。
 * このファイルのメッセージの形を変えたら1つ上げる
 * (CI が、このファイルを変えたのに番号が同じままだと止める)。
 */
export const PROTOCOL_VERSION = 1;

/** 最新版のアプリを置いている場所(版が古いときに案内する) */
export const RELEASES_URL = "https://github.com/77nnks/midnight-auction/releases/latest";

/** 出品物の種類。各5点ずつ、計30点の山から出る */
export type ItemKind = "watch" | "mask" | "candle" | "jewelbox" | "portrait" | "perfume";
export const ITEM_KINDS: readonly ItemKind[] = ["watch", "mask", "candle", "jewelbox", "portrait", "perfume"];

export const ITEM_LABEL: Record<ItemKind, string> = {
  watch: "懐中時計",
  mask: "孔雀の仮面",
  candle: "銀の燭台",
  jewelbox: "宝石箱",
  portrait: "肖像画",
  perfume: "香水瓶",
};

/** 注文書。必要な品をすべて持っていれば、結末で points 点になる */
export interface Order {
  id: string;
  name: string;
  needs: Partial<Record<ItemKind, number>>;
  points: number;
}

/** 2人で遊ぶときに入札に加わる NPC の ID */
export const BANTO_ID = "banto";

export interface PlayerInfo {
  id: string;
  name: string;
  connected: boolean;
  isHost: boolean;
  coins: number; // 持っている金貨(公開情報)
  items: ItemKind[]; // 落札した品(公開情報)
}

/** 1ラウンドの公開結果 */
export interface RevealResult {
  /** 入札した人(番頭を含む)ごとの、3品への入札額 */
  bids: Record<string, number[]>;
  /** 品ごとの落札者。null は流れた(同額、または全員0枚) */
  winners: (string | null)[];
  /** 品ごとに、最高額が同額で流れたかどうか */
  tied: boolean[];
}

export type Phase =
  | { kind: "lobby" }
  | { kind: "intro"; endsAt: number }
  | { kind: "bidding"; round: number; totalRounds: number; lots: ItemKind[]; endsAt: number }
  | { kind: "reveal"; round: number; totalRounds: number; lots: ItemKind[]; result: RevealResult; endsAt: number }
  | { kind: "finale" };

export interface FinalScore {
  playerId: string;
  name: string;
  orders: Order[];
  completed: string[]; // 仕上がった注文書の id
  orderPoints: number;
  leftoverItems: number; // 注文書に使わなかった品の数(1つ1点)
  coins: number; // 残った金貨(3枚で1点)
  score: number;
}

export interface FinaleResult {
  scores: FinalScore[]; // 順位順
}

export type ServerMsg =
  | { t: "welcome"; playerId: string; roomCode: string }
  | {
      t: "room";
      players: PlayerInfo[];
      phase: Phase;
      sealedIds: string[]; // 今のラウンドで封をした人
      readyIds: string[]; // 開幕・公開の画面で「次へ」を押した人
      deckLeft: Record<ItemKind, number>; // 山に残っている品の数(公開情報)
      serverTime: number;
    }
  | { t: "orders"; orders: Order[] } // 自分の注文書(本人だけ)
  | { t: "bidResult"; ok: boolean; message?: string }
  | { t: "finale"; result: FinaleResult }
  | { t: "error"; message: string; update?: "app" | "server" }; // update: 版が合わない(app=アプリが古い、server=中継サーバーが古い)

export type ClientMsg =
  | { t: "hello"; name: string; playerId?: string; protocol?: number }
  | { t: "start" } // 部屋主が始める(待合室のみ)
  | { t: "bid"; round: number; amounts: number[] } // 3品への入札額。送ったら封(変更できない)
  | { t: "ready" } // 開幕・公開の画面で「次へ進んでよい」
  | { t: "rematch" }; // 結末から待合室に戻る(部屋主のみ)

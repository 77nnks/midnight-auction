// クライアントとサーバー(Durable Object)で共有する型。
// 各自の注文書と、公開前の入札額はサーバーだけが持つ。注文書は本人にだけ送る。

/**
 * 通信の版。古いアプリが新しい中継サーバーにつながると、知らない項目を受けて止まるため、
 * 接続時(hello)にこの番号を照合し、違えば部屋に入れずに更新を促す。
 * このファイルのメッセージの形を変えたら1つ上げる
 * (CI が、このファイルを変えたのに番号が同じままだと止める)。
 */
export const PROTOCOL_VERSION = 3;

/** 最新版のアプリを置いている場所(版が古いときに案内する) */
export const RELEASES_URL = "https://github.com/77nnks/midnight-auction/releases/latest";

/** 出品物の種類。各5点ずつ、計30点の山から出る(各種類1点ずつ贋作が混ざる) */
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

/**
 * 毎ラウンドの「趣向」(その夜だけの特別なきまり)。入札の前に全員に公開される。
 * 第1ラウンドは必ず quiet、第2ラウンド以降は山から1枚ずつめくる。
 */
export type TwistKind = "quiet" | "centerpiece" | "secondPrice" | "allPay" | "reserve" | "veiled" | "patron";
export const TWIST_KINDS: readonly TwistKind[] = ["quiet", "centerpiece", "secondPrice", "allPay", "reserve", "veiled", "patron"];

/** 最低値の札の夜に、数える入札の最低額 */
export const RESERVE_MIN = 3;
/** 後援者の祝儀の夜に、何も落札しなかった人がもらう金貨 */
export const PATRON_GIFT = 3;

export const TWIST_INFO: Record<TwistKind, { name: string; text: string }> = {
  quiet: { name: "静かな夜", text: "特別なきまりはありません。" },
  centerpiece: { name: "目玉の一品", text: "1品目を落札した人は、同じ品をもう1点もらえます(山に残っていれば)。" },
  secondPrice: { name: "次点払い", text: "落札した人は、自分の額ではなく2番目に高い入札額を払います(最低1枚)。" },
  allPay: { name: "全員払い", text: "3品目は、落札できなかった人も入札した額を払います(同額で流れても払います)。" },
  reserve: { name: "最低値の札", text: `${RESERVE_MIN}枚未満の入札は数えません(払いもしません)。` },
  veiled: { name: "覆いの品", text: "3品目は覆いがかかっていて、公開まで何の品かわかりません。" },
  patron: { name: "後援者の祝儀", text: `このラウンドで何も落札しなかった人は、金貨+${PATRON_GIFT}枚。` },
};

/** 1試合で使える鑑定の回数 */
export const APPRAISALS_PER_GAME = 3;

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
  /** プレイヤーごとの、このラウンドに払った金貨の合計(番頭は含まない) */
  paid: Record<string, number>;
  /** プレイヤーごとの、このラウンドに手に入れた品(目玉の一品のおまけを含む) */
  gained: Record<string, ItemKind[]>;
  /** プレイヤーごとの、趣向でもらった金貨(後援者の祝儀)。毎ラウンドの収入は含まない */
  bonus: Record<string, number>;
  /** プレイヤーごとの、このラウンドに鑑定した品の位置(結果の真贋は本人にしか送らない) */
  appraisedBy: Record<string, number[]>;
}

export type Phase =
  | { kind: "lobby" }
  | { kind: "intro"; endsAt: number }
  /** lots の null は覆いの品(公開まで中身を送らない) */
  | { kind: "bidding"; round: number; totalRounds: number; twist: TwistKind; lots: (ItemKind | null)[]; endsAt: number }
  | { kind: "reveal"; round: number; totalRounds: number; twist: TwistKind; lots: ItemKind[]; result: RevealResult; endsAt: number }
  | { kind: "finale" };

export interface FinalScore {
  playerId: string;
  name: string;
  orders: Order[];
  completed: string[]; // 仕上がった注文書の id
  fakes: ItemKind[]; // 持っていた贋作(結末で全員に公開。得点にならない)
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
      deckLeft: Record<ItemKind, number>; // 山に残っている品の数(公開情報。覆いの品は公開まで山に数える)
      serverTime: number;
    }
  | { t: "orders"; orders: Order[] } // 自分の注文書(本人だけ)
  | {
      // 自分だけの真贋の情報(本人だけ)
      t: "secret";
      appraisalsLeft: number;
      appraised: { lot: number; fake: boolean }[]; // 今のラウンドで鑑定した品と結果
      fakeItems: boolean[]; // 自分の落札品(PlayerInfo.items と同じ並び)が贋作かどうか
    }
  | { t: "bidResult"; ok: boolean; message?: string }
  | { t: "finale"; result: FinaleResult }
  | { t: "error"; message: string; update?: "app" | "server" }; // update: 版が合わない(app=アプリが古い、server=中継サーバーが古い)

export type ClientMsg =
  | { t: "hello"; name: string; playerId?: string; protocol?: number }
  | { t: "start" } // 部屋主が始める(待合室のみ)
  | { t: "bid"; round: number; amounts: number[] } // 3品への入札額。送ったら封(変更できない)
  | { t: "appraise"; round: number; lot: number } // 入札中に品を1つ鑑定する(1試合3回まで。封をする前だけ)
  | { t: "ready" } // 開幕・公開の画面で「次へ進んでよい」
  | { t: "rematch" }; // 結末から待合室に戻る(部屋主のみ)

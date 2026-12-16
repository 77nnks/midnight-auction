// クライアントとサーバー(Durable Object)で共有する型。
// 各自の注文書と、公開前の入札額はサーバーだけが持つ。注文書は本人にだけ送る。

/**
 * 通信の版。古いアプリが新しい中継サーバーにつながると、知らない項目を受けて止まるため、
 * 接続時(hello)にこの番号を照合し、違えば部屋に入れずに更新を促す。
 * このファイルのメッセージの形を変えたら1つ上げる
 * (CI が、このファイルを変えたのに番号が同じままだと止める)。
 */
export const PROTOCOL_VERSION = 10;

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
 * みんなの依頼書。試合の始めに全員へ公開される。書かれた種類の品を最初にそろえた人
 * (同じラウンドにそろった人が複数いれば全員)が結末で points 点をもらう。
 * 依頼主は見た目しか見ないので贋作でも種類がそろえばよく、品は手元に残る(注文書にも使える)。
 */
export interface Commission {
  id: string;
  name: string;
  needs: Partial<Record<ItemKind, number>>;
  points: number;
  winners: string[]; // 達成した人(まだなら空)
  round: number | null; // 達成したラウンド
}

/**
 * 毎ラウンドの「趣向」(その夜だけの特別なきまり)。入札の前に全員に公開される。
 * 第1ラウンドは必ず quiet、第2ラウンド以降は山から1枚ずつめくる。最終ラウンドは必ず grand(大競り)。
 */
export type TwistKind = "quiet" | "centerpiece" | "veiled" | "patron" | "grand";
export const TWIST_KINDS: readonly TwistKind[] = ["quiet", "centerpiece", "veiled", "patron", "grand"];

/** 最終ラウンドの「大競り」: 出品は1品だけで、落札した人は品に加えて結末でこの点をもらう */
export const GRAND_BONUS = 5;

/** 後援者の祝儀の夜に、何も落札しなかった人がもらう金貨 */
export const PATRON_GIFT = 3;

export const TWIST_INFO: Record<TwistKind, { name: string; text: string }> = {
  quiet: { name: "静かな夜", text: "特別なきまりはありません。" },
  centerpiece: { name: "目玉の一品", text: "1品目を落札した人は、同じ品をもう1点もらえます(山に残っていれば)。" },
  veiled: { name: "覆いの品", text: "3品目は覆いがかかっていて、公開まで何の品かわかりません。" },
  patron: { name: "後援者の祝儀", text: `このラウンドで何も落札しなかった人は、金貨+${PATRON_GIFT}枚。` },
  grand: { name: "最後の大競り", text: `最終ラウンドは1品だけ。落札した人は品に加えて、結末で+${GRAND_BONUS}点。` },
};

/** 古物商ごとの特技。開幕で1人に1つずつ(重ならずに)配り、全員に公開する */
export type AbilityKind = "appraiser" | "wealthy" | "collector" | "haggler";
export const ABILITY_KINDS: readonly AbilityKind[] = ["appraiser", "wealthy", "collector", "haggler"];
export const ABILITY_INFO: Record<AbilityKind, { name: string; text: string; icon: string }> = {
  appraiser: { name: "鑑定士", text: "鑑定が2回多い(1試合5回)。", icon: "🔍" },
  wealthy: { name: "資産家", text: "金貨4枚多く始める。", icon: "💰" },
  collector: { name: "収集家", text: "余った品が1つ2点になる。", icon: "🧺" },
  haggler: { name: "値切り上手", text: "落札するたびに金貨1枚が戻る(2枚以上払ったとき)。", icon: "🤝" },
};
export const APPRAISER_EXTRA = 2;
export const WEALTHY_EXTRA = 4;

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
  /** 注文書の手がかり: 本人の注文書に書かれた品の種類のうち1つを、開幕で全員に公開する(待合室では null) */
  hint: ItemKind | null;
  /** 特技(全員に公開。待合室では null) */
  ability: AbilityKind | null;
}

/** 1ラウンドの公開結果 */
export interface RevealResult {
  /**
   * 入札した人(番頭を含む)ごとの、品ごとの入札額。1人が札を出せるのは1品だけなので、
   * 0 でないのは多くても1つ(全部0は見送り)
   */
  bids: Record<string, number[]>;
  /** 品ごとの落札者。null は流れた(同額、または全員0枚) */
  winners: (string | null)[];
  /** 品ごとに、最高額が同額で流れたかどうか */
  tied: boolean[];
  /** プレイヤーごとの、このラウンドに払った金貨の合計(番頭は含まない) */
  paid: Record<string, number>;
  /** プレイヤーごとの、このラウンドに手に入れた品(目玉の一品のおまけを含む) */
  gained: Record<string, ItemKind[]>;
  /**
   * プレイヤーごとの、競り負けた品の分け前。落札者が払った金貨は、その品で競り負けた人(番頭を除く)で等分する
   * (割り切れない分と、競り負けた人がいないときは市場に入る)
   */
  shares: Record<string, number>;
  /** プレイヤーごとの、値切り上手で戻った金貨 */
  refunds: Record<string, number>;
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
  commissionPoints: number; // みんなの依頼書のボーナス
  grandPoints: number; // 最後の大競りのボーナス
  abilityPoints: number; // 特技による得点(収集家の余った品の上乗せ)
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
      commissions: Commission[]; // みんなの依頼書(公開情報。待合室では空)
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
  /** 3品から1品(lot)を選び、金貨 amount 枚(1枚以上)の札を伏せる。lot が null なら見送り。送ったら封(変更できない) */
  | { t: "bid"; round: number; lot: number | null; amount: number }
  | { t: "appraise"; round: number; lot: number } // 入札中に品を1つ鑑定する(1試合3回まで。封をする前だけ)
  | { t: "ready" } // 開幕・公開の画面で「次へ進んでよい」
  | { t: "rematch" }; // 結末から待合室に戻る(部屋主のみ)

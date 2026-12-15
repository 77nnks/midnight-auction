// 1人モードの CPU の古物商。
// 自分の注文書・持ち物・金貨と、公開情報(出品・山の残り・ほかの人の持ち物)だけを見て入札する。
// 入札の決め方(decideBid)は乱数を渡せば結果が決まる形にして、テストできるようにしている。
import {
  ITEM_KINDS,
  RESERVE_MIN,
  type ClientMsg,
  type ItemKind,
  type Order,
  type PlayerInfo,
  type ServerMsg,
  type TwistKind,
} from "../../../shared/src/protocol";
import { countItems } from "./orders";
import type { Rng } from "./rng";
import { ALLPAY_LOT, CENTERPIECE_LOT } from "./twists";

export type CpuLevel = "novice" | "dealer" | "expert";

export const CPU_LEVEL_LABEL: Record<CpuLevel, string> = {
  novice: "見習い",
  dealer: "古物商",
  expert: "目利き",
};

export interface BidView {
  orders: Order[];
  me: PlayerInfo;
  others: PlayerInfo[];
  lots: (ItemKind | null)[]; // null は覆いの品
  twist: TwistKind;
  deckLeft: Record<ItemKind, number>;
  round: number;
  totalRounds: number;
}

/** 注文書を仕上げるのに、あといくつ足りないか(種類ごと) */
function missing(order: Order, have: Record<ItemKind, number>): Record<ItemKind, number> {
  const m = countItems([]);
  for (const [k, n] of Object.entries(order.needs) as [ItemKind, number][]) m[k] = Math.max(0, n - have[k]);
  return m;
}

/**
 * 品ごとの「自分にとっての値打ち」(点)。
 * まだ仕上げられる注文書に要る品は、その注文書の点を足りない数で割った分。どの品も余れば1点。
 */
export function itemValues(v: BidView): number[] {
  const have = countItems(v.me.items);
  const known = v.lots.filter((k): k is ItemKind => k !== null);
  const onTable = countItems(known);
  const valueOf = (k: ItemKind) => {
    let value = 1;
    for (const o of v.orders) {
      const m = missing(o, have);
      const total = ITEM_KINDS.reduce((s, x) => s + m[x], 0);
      if (total === 0 || m[k] === 0) continue;
      // 山と今回の出品を合わせても足りない注文書は諦める
      if (ITEM_KINDS.some((x) => m[x] > v.deckLeft[x] + onTable[x])) continue;
      value += o.points / total;
    }
    return value;
  };
  return v.lots.map((k) => {
    if (k !== null) return valueOf(k);
    // 覆いの品: 山に残っている品の割合で見込む
    const total = ITEM_KINDS.reduce((s, x) => s + v.deckLeft[x], 0);
    if (total === 0) return 1;
    return ITEM_KINDS.reduce((s, x) => s + (valueOf(x) * v.deckLeft[x]) / total, 0);
  });
}

/** ほかの人が集めていそうな品(2つ以上持っている種類)。目利きはここに競りかける */
function rivalsCollect(others: PlayerInfo[]): Set<ItemKind | null> {
  const s = new Set<ItemKind | null>();
  for (const p of others) {
    const c = countItems(p.items);
    for (const k of ITEM_KINDS) if (c[k] >= 2 && p.coins > 0) s.add(k);
  }
  return s;
}

/** 3品への入札額を決める。合計は必ず持っている金貨以内 */
export function decideBid(v: BidView, level: CpuLevel, rng: Rng): number[] {
  const values = itemValues(v);
  const roundsLeft = v.totalRounds - v.round + 1;
  const rivals = rivalsCollect(v.others);
  let bids = values.map((val, i) => {
    let b: number;
    if (level === "novice") {
      // 注文書に要る品だけ。額はおおまかで、ばらつきが大きい。趣向はあまり気にしない
      if (val <= 1) return 0;
      b = val * (0.5 + rng());
    } else {
      // 目玉の一品は2点もらえる見込みで高めに見る
      if (v.twist === "centerpiece" && i === CENTERPIECE_LOT) val *= 1.6;
      b = val * (0.9 + rng() * 0.3);
      if (val <= 1) b = rng() < 0.3 ? 1 : 0; // 余り物は安く拾うことがある
      if (level === "expert" && rivals.has(v.lots[i])) b += val > 1 ? 2 : 1 + rng() * 2; // 相手の本命に競りかける
      // 次点払いは自分の額を払わないので強気に。全員払いの品は負けても払うので控えめに
      if (v.twist === "secondPrice") b *= 1.3;
      if (v.twist === "allPay" && i === ALLPAY_LOT) b *= val > 1 ? 0.6 : 0;
    }
    b = Math.max(0, Math.round(b));
    // 最低値の札: 数えられない額は出さない(本当に欲しければ最低額まで上げる)
    if (v.twist === "reserve" && b > 0 && b < RESERVE_MIN) b = level !== "novice" && val >= RESERVE_MIN ? RESERVE_MIN : 0;
    return b;
  });
  // 使ってよい額: 残りラウンドに配分する(最後のほうほど使い切る)。見習いは配分を考えない
  const budget = level === "novice" ? v.me.coins : Math.min(v.me.coins, Math.ceil((v.me.coins * 2) / Math.max(1, roundsLeft)) + 2);
  const sum = bids.reduce((s, b) => s + b, 0);
  if (sum > budget) bids = bids.map((b) => Math.floor((b * budget) / sum));
  if (v.twist === "reserve") bids = fitReserve(bids, values, budget);
  return bids;
}

/**
 * 最低値の札の夜: 予算で縮めて最低額を割った入札は数えられないので、
 * 値打ちの高い品から順に最低額まで戻し、予算に収まらない品はあきらめて0枚にする
 */
function fitReserve(bids: number[], values: number[], budget: number): number[] {
  const out = [...bids];
  const order = out.map((_, i) => i).sort((a, b) => values[b] - values[a]);
  let spent = out.reduce((s, b) => s + (b >= RESERVE_MIN ? b : 0), 0);
  for (const i of order) {
    if (out[i] === 0 || out[i] >= RESERVE_MIN) continue;
    if (spent + RESERVE_MIN <= budget) {
      out[i] = RESERVE_MIN;
      spent += RESERVE_MIN;
    } else out[i] = 0;
  }
  return out;
}

/** CPU 1人分。Game から届くメッセージを受けて、少し間を置いて入札・「次へ」を送る */
export class CpuAgent {
  private orders: Order[] = [];
  private phaseKey = "";

  constructor(
    readonly id: string,
    private level: CpuLevel,
    private act: (msg: ClientMsg) => void,
    private schedule: (ms: number, fn: () => void) => void,
    private rng: Rng,
  ) {}

  onMessage(msg: ServerMsg) {
    if (msg.t === "orders") this.orders = msg.orders;
    if (msg.t !== "room") return;
    const ph = msg.phase;
    const key = `${ph.kind}:${"round" in ph ? ph.round : ""}`;
    if (key === this.phaseKey) return; // 準備状態などの再通知では動かない
    this.phaseKey = key;
    if (ph.kind === "intro" || ph.kind === "reveal") this.schedule(800 + this.rng() * 1200, () => this.act({ t: "ready" }));
    if (ph.kind === "bidding") {
      const me = msg.players.find((p) => p.id === this.id);
      if (!me) return;
      const view: BidView = {
        orders: this.orders,
        me,
        others: msg.players.filter((p) => p.id !== this.id),
        lots: ph.lots,
        twist: ph.twist,
        deckLeft: msg.deckLeft,
        round: ph.round,
        totalRounds: ph.totalRounds,
      };
      const amounts = decideBid(view, this.level, this.rng);
      // 考えているふりの間(締切より十分短く)
      this.schedule(2000 + this.rng() * 5000, () => this.act({ t: "bid", round: ph.round, amounts }));
    }
  }
}

// 1人モードの CPU の古物商。
// 自分の注文書・持ち物・金貨と、公開情報(出品・山の残り・ほかの人の持ち物)だけを見て入札する。
// 入札の決め方(decideBid)は乱数を渡せば結果が決まる形にして、テストできるようにしている。
import {
  GRAND_BONUS,
  ITEM_KINDS,
  type ClientMsg,
  type Commission,
  type ItemKind,
  type Order,
  type PlayerInfo,
  type ServerMsg,
  type TwistKind,
} from "../../../shared/src/protocol";
import { countItems } from "./orders";
import type { Rng } from "./rng";
import { CENTERPIECE_LOT } from "./twists";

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
  /** 自分の落札品(me.items と同じ並び)が贋作かどうか。省くと全部真作とみなす */
  fakeItems?: boolean[];
  /** 今のラウンドで鑑定した品と結果 */
  appraised?: { lot: number; fake: boolean }[];
  deckLeft: Record<ItemKind, number>;
  /** みんなの依頼書(省くと無いものとみなす) */
  commissions?: Commission[];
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
  // 贋作とわかっている手持ちは数えない
  const have = countItems(v.me.items.filter((_, i) => !v.fakeItems?.[i]));
  const known = v.lots.filter((k): k is ItemKind => k !== null);
  const onTable = countItems(known);
  // まだ誰も達成していないみんなの依頼書に要る品(贋作も種類として数える)
  const shape = countItems(v.me.items);
  const commissionValue = (k: ItemKind) => {
    let value = 0;
    for (const c of v.commissions ?? []) {
      if (c.winners.length) continue;
      const m = missing({ id: c.id, name: c.name, needs: c.needs, points: c.points }, shape);
      const total = ITEM_KINDS.reduce((s, x) => s + m[x], 0);
      if (total === 0 || m[k] === 0) continue;
      value += c.points / total;
    }
    return value;
  };
  const valueOf = (k: ItemKind) => {
    let value = v.me.ability === "collector" ? 2 : 1;
    for (const o of v.orders) {
      const m = missing(o, have);
      const total = ITEM_KINDS.reduce((s, x) => s + m[x], 0);
      if (total === 0 || m[k] === 0) continue;
      // 山と今回の出品を合わせても足りない注文書は諦める
      if (ITEM_KINDS.some((x) => m[x] > v.deckLeft[x] + onTable[x])) continue;
      value += o.points / total;
    }
    return value + commissionValue(k);
  };
  return v.lots.map((k, i) => {
    const check = v.appraised?.find((a) => a.lot === i);
    // 鑑定で贋作とわかった品は注文書にも余り物にもならないが、依頼書は種類だけで達成できる
    if (check?.fake && k !== null) return commissionValue(k);
    if (k !== null) return valueOf(k);
    // 覆いの品: 山に残っている品の割合で見込む
    const total = ITEM_KINDS.reduce((s, x) => s + v.deckLeft[x], 0);
    if (total === 0) return 1;
    return ITEM_KINDS.reduce((s, x) => s + (valueOf(x) * v.deckLeft[x]) / total, 0);
  });
}

/** ほかの人が集めていそうな品(2つ以上持っている種類と、公開された注文書の手がかり)。目利きはここに競りかける */
export function rivalsCollect(others: PlayerInfo[]): Set<ItemKind | null> {
  const s = new Set<ItemKind | null>();
  for (const p of others) {
    if (p.hint && p.coins > 0) s.add(p.hint);
    const c = countItems(p.items);
    for (const k of ITEM_KINDS) if (c[k] >= 2 && p.coins > 0) s.add(k);
  }
  return s;
}

/** CPU の札: 1品(lot)に amount 枚。lot が null なら見送り */
export interface CpuBid {
  lot: number | null;
  amount: number;
}

/**
 * 3品から1品を選んで札を決める。金額は必ず持っている金貨以内。
 * 見習いは注文書に要る品へ素直に(要る品が無ければ見送り)、古物商は値打ちと出費の釣り合いで、
 * 目利きはさらに「相手とかぶりそうな品」を読んで上乗せしたり、かぶらない品に回ったりする。
 */
export function decideBid(v: BidView, level: CpuLevel, rng: Rng): CpuBid {
  // 鑑定していない品は贋作かもしれない(山の1/5ほど)ので、見習い以外は少し割り引く(余り物の1点はそのまま)
  const base = v.me.ability === "collector" ? 2 : 1; // 余り物としての値打ち
  const values = itemValues(v).map((val, i) => {
    if (level !== "novice" && val > base && !v.appraised?.some((a) => a.lot === i)) val = Math.max(base, val * 0.85);
    if (level !== "novice" && v.twist === "centerpiece" && i === CENTERPIECE_LOT && val > 0) val *= 1.6; // 2点もらえる
    if (v.twist === "grand") val += GRAND_BONUS; // 最後の大競りは品が贋作でも落札で点がもらえる
    return val;
  });
  const roundsLeft = v.totalRounds - v.round + 1;
  // 使ってよい額: 残りラウンドに配分する(最後のほうほど使い切る)。見習いは配分を考えない
  const budget = level === "novice" ? v.me.coins : Math.min(v.me.coins, Math.ceil((v.me.coins * 2) / Math.max(1, roundsLeft)) + 2);
  if (budget <= 0) return { lot: null, amount: 0 };
  const rivals = rivalsCollect(v.others);

  // 品ごとに「出す額」と「この品を選ぶ良さ」を見積もる
  const plans = values.map((val, i) => {
    if (val <= 0) return { i, amount: 0, score: -Infinity };
    let amount: number;
    if (level === "novice") amount = val > base ? val * (0.5 + rng()) : 1;
    else amount = val > base ? val * (0.6 + rng() * 0.3) : 1;
    const contested = rivals.has(v.lots[i]);
    if (level === "expert" && contested) amount += 1 + Math.floor(rng() * 2); // 相手の本命に競りかける
    amount = Math.max(1, Math.min(budget, Math.round(amount)));
    // 良さ = 値打ち − 払う額。目利きは、かぶりそうな品で負ける見込みを割り引く
    let score = val - amount * (level === "novice" ? 0.2 : 0.5) + rng() * 0.8;
    if (level === "expert" && contested) score -= 1.5;
    return { i, amount, score };
  });
  const best = plans.reduce((a, b) => (b.score > a.score ? b : a));
  // 注文書に要らない品しかないときは、ときどき安く拾うだけ。それ以外は見送る
  if (best.score === -Infinity || (values[best.i] <= base && (level === "novice" || rng() > 0.4))) return { lot: null, amount: 0 };
  return { lot: best.i, amount: best.amount };
}

/**
 * 鑑定する品を選ぶ。見習いは鑑定しない。値打ちの高い見えている品で、使い切らないよう残りラウンドに配分する。
 * 鑑定しないときは null
 */
export function chooseAppraisal(v: BidView, level: CpuLevel, appraisalsLeft: number, rng: Rng): number | null {
  if (level === "novice" || appraisalsLeft <= 0) return null;
  const values = itemValues({ ...v, appraised: [] });
  let best = -1;
  v.lots.forEach((k, i) => {
    if (k !== null && (best < 0 || values[i] > values[best])) best = i;
  });
  if (best < 0 || values[best] < 3) return null; // 本命でない品に鑑定は使わない
  const roundsLeft = v.totalRounds - v.round + 1;
  return rng() < Math.min(1, (appraisalsLeft / roundsLeft) * (level === "expert" ? 2 : 1.4)) ? best : null;
}

/** CPU 1人分。Game から届くメッセージを受けて、少し間を置いて入札・「次へ」を送る */
export class CpuAgent {
  private orders: Order[] = [];
  private phaseKey = "";
  private secret: Extract<ServerMsg, { t: "secret" }> = { t: "secret", appraisalsLeft: 0, appraised: [], fakeItems: [] };
  private lastRoom: Extract<ServerMsg, { t: "room" }> | null = null;

  constructor(
    readonly id: string,
    private level: CpuLevel,
    private act: (msg: ClientMsg) => void,
    private schedule: (ms: number, fn: () => void) => void,
    private rng: Rng,
  ) {}

  onMessage(msg: ServerMsg) {
    if (msg.t === "orders") this.orders = msg.orders;
    if (msg.t === "secret") this.secret = msg;
    if (msg.t !== "room") return;
    this.lastRoom = msg;
    const ph = msg.phase;
    const key = `${ph.kind}:${"round" in ph ? ph.round : ""}`;
    if (key === this.phaseKey) return; // 準備状態などの再通知では動かない
    this.phaseKey = key;
    if (ph.kind === "intro" || ph.kind === "reveal") this.schedule(800 + this.rng() * 1200, () => this.act({ t: "ready" }));
    if (ph.kind === "bidding") {
      const view = this.view();
      if (!view) return;
      const lot = chooseAppraisal(view, this.level, this.secret.appraisalsLeft, this.rng);
      if (lot !== null) this.schedule(800 + this.rng() * 1200, () => this.act({ t: "appraise", round: ph.round, lot }));
      // 考えているふりの間(締切より十分短く)。鑑定の結果が届いてから決める
      this.schedule(2500 + this.rng() * 4500, () => {
        const v = this.view();
        if (v && v.round === ph.round) this.act({ t: "bid", round: ph.round, ...decideBid(v, this.level, this.rng) });
      });
    }
  }

  /** 最後に届いた状態と自分の秘密から、入札に使う見え方を作る */
  private view(): BidView | null {
    const msg = this.lastRoom;
    const ph = msg?.phase;
    if (!msg || ph?.kind !== "bidding") return null;
    const me = msg.players.find((p) => p.id === this.id);
    if (!me) return null;
    return {
      orders: this.orders,
      me,
      others: msg.players.filter((p) => p.id !== this.id),
      lots: ph.lots,
      twist: ph.twist,
      fakeItems: this.secret.fakeItems,
      appraised: this.secret.appraised,
      deckLeft: msg.deckLeft,
      commissions: msg.commissions,
      round: ph.round,
      totalRounds: ph.totalRounds,
    };
  }
}
